// Shared abuse guard for the API routes (files starting with "_" are not mounted as routes,
// neither by server/dev.mjs nor by Vercel).
//
// 1. Origin check: browsers always send Origin on a cross-site POST, so another website cannot spend
//    the owner's OpenRouter / Anam credit through a visitor's browser. Allowed: APP_URL's host, extra
//    hosts in ALLOWED_ORIGINS (comma separated), localhost, and the host the request was sent to.
//    This does not stop curl (any header can be forged); the rate limit and size caps are for that.
// 2. Per-IP token bucket, in memory. Under server/dev.mjs (local + tunnel) this is a real limit.
//    On Vercel each warm instance keeps its own bucket, so it is best effort: also add a Vercel Firewall
//    rate-limit rule for /api/* and set a spending limit on the OpenRouter key.

export interface Limit {
  /** bucket size: requests allowed in a burst */
  burst: number
  /** refill: requests per minute */
  perMinute: number
}

type Bucket = { tokens: number; at: number }
// Kept on globalThis so the buckets survive server/dev.mjs re-importing the route module on each request.
const g = globalThis as typeof globalThis & { __oatoBuckets?: Map<string, Bucket> }
const buckets: Map<string, Bucket> = (g.__oatoBuckets ??= new Map())

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null
  }
}

function allowedHosts(req: Request): Set<string> {
  const hosts = new Set<string>()
  const app = hostOf(process.env.APP_URL)
  if (app) hosts.add(app)
  for (const o of (process.env.ALLOWED_ORIGINS ?? '').split(',')) {
    const h = hostOf(o.trim()) ?? (o.trim() ? o.trim().toLowerCase() : null)
    if (h) hosts.add(h)
  }
  // same-origin: the page and the API live on the same host (Vercel previews, a tunnel URL)
  const self = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim().toLowerCase()
  if (self) hosts.add(self)
  return hosts
}

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)

export function originAllowed(req: Request): boolean {
  const origin = req.headers.get('origin')
  const host = origin && origin !== 'null' ? hostOf(origin) : hostOf(req.headers.get('referer'))
  if (!host) return false
  return isLocal(host) || allowedHosts(req).has(host)
}

export function clientIp(req: Request): string {
  const h = req.headers
  // x-vercel-forwarded-for is set by Vercel's edge; x-oato-client-ip by server/dev.mjs (client copies are stripped there).
  const v = h.get('x-vercel-forwarded-for') ?? h.get('x-oato-client-ip') ?? h.get('x-forwarded-for') ?? 'unknown'
  return v.split(',')[0].trim() || 'unknown'
}

/** Take one token for (route, ip). Returns seconds to wait when empty, or 0 when allowed. */
export function rateLimit(route: string, req: Request, limit: Limit, now = Date.now()): number {
  const key = `${route}|${clientIp(req)}`
  const b = buckets.get(key) ?? { tokens: limit.burst, at: now }
  b.tokens = Math.min(limit.burst, b.tokens + ((now - b.at) / 60_000) * limit.perMinute)
  b.at = now
  if (b.tokens < 1) {
    buckets.set(key, b)
    return Math.ceil(((1 - b.tokens) / limit.perMinute) * 60)
  }
  b.tokens -= 1
  buckets.set(key, b)
  if (buckets.size > 5000) {
    // drop the oldest entries so memory stays bounded
    for (const k of [...buckets.keys()].slice(0, 1000)) buckets.delete(k)
  }
  return 0
}

/** Origin + rate-limit gate. Returns a Response to send back when the request must be refused. */
export function guard(route: string, req: Request, limit: Limit): Response | null {
  if (!originAllowed(req)) return Response.json({ error: 'origin not allowed' }, { status: 403 })
  const wait = rateLimit(route, req, limit)
  if (wait > 0) return Response.json({ error: 'too many requests, slow down' }, { status: 429, headers: { 'Retry-After': String(wait) } })
  return null
}

/** Test hook. */
export function _resetBuckets() {
  buckets.clear()
}
