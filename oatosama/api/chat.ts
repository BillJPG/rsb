// POST /api/chat  { messages: ChatMessage[], json?: boolean } → { reply, model, offline }
// Server-only: reads OPENROUTER_API_KEY from process.env. Works on Vercel and under server/dev.mjs.
// Guarded by api/_guard.ts (origin check + per-IP rate limit) and a total-size cap.
import { guard } from './_guard'
import { offlineReply } from '../src/lib/offline'

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const DEFAULT_MODEL = 'openai/gpt-4o-mini'
const MAX_MESSAGES = 40
const MAX_CONTENT = 8000
/** Cap on the whole conversation, so one request cannot carry 40 × 8000 characters. */
const MAX_TOTAL = 24000
const ROLES = new Set(['system', 'user', 'assistant'])
/** Per-IP limit: a lively class sends a few turns a minute. */
const LIMIT = { burst: 12, perMinute: 12 }

interface Msg {
  role: 'system' | 'user' | 'assistant'
  content: string
}

const bad = (error: string) => Response.json({ error }, { status: 400 })

function validate(body: unknown): { messages: Msg[]; json: boolean } | string {
  if (!body || typeof body !== 'object') return 'body must be a JSON object'
  const b = body as { messages?: unknown; json?: unknown }
  if (!Array.isArray(b.messages)) return 'messages must be an array'
  if (b.messages.length === 0) return 'messages must not be empty'
  if (b.messages.length > MAX_MESSAGES) return `at most ${MAX_MESSAGES} messages`
  for (const m of b.messages) {
    if (!m || typeof m !== 'object') return 'each message must be an object'
    const { role, content } = m as { role?: unknown; content?: unknown }
    if (typeof role !== 'string' || !ROLES.has(role)) return 'role must be system | user | assistant'
    if (typeof content !== 'string') return 'content must be a string'
    if (content.length > MAX_CONTENT) return `content must be at most ${MAX_CONTENT} characters`
  }
  const total = (b.messages as { content: string }[]).reduce((t, m) => t + m.content.length, 0)
  if (total > MAX_TOTAL) return 'conversation too long'
  if (b.json !== undefined && typeof b.json !== 'boolean') return 'json must be a boolean'
  const messages = (b.messages as Msg[]).map((m) => ({ role: m.role, content: m.content }))
  return { messages, json: b.json === true }
}

export async function POST(req: Request): Promise<Response> {
  const refused = guard('chat', req, LIMIT)
  if (refused) return refused
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return bad('invalid JSON body')
  }
  const v = validate(body)
  if (typeof v === 'string') return bad(v)

  const key = process.env.OPENROUTER_API_KEY
  const model = process.env.OPENROUTER_MODEL || DEFAULT_MODEL
  if (!key) {
    return Response.json({ reply: offlineReply(v.messages, v.json), model: 'offline-demo', offline: true })
  }

  const payload: Record<string, unknown> = { model, messages: v.messages, temperature: 0.7, max_tokens: 700 }
  if (v.json) payload.response_format = { type: 'json_object' }

  let upstream: Response
  try {
    upstream = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_URL || 'https://oatosama.vercel.app',
        'X-Title': 'Oatosama',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000),
    })
  } catch (e) {
    const msg = e instanceof Error && e.name === 'TimeoutError' ? 'upstream timeout' : 'upstream unreachable'
    return Response.json({ error: msg }, { status: 502 })
  }
  if (!upstream.ok) {
    // Do not echo upstream body verbatim (could contain request details); status is enough.
    return Response.json({ error: `upstream error ${upstream.status}` }, { status: 502 })
  }
  try {
    const data = (await upstream.json()) as { model?: string; choices?: { message?: { content?: string } }[] }
    const reply = data.choices?.[0]?.message?.content
    if (typeof reply !== 'string') return Response.json({ error: 'upstream returned no message' }, { status: 502 })
    return Response.json({ reply, model: data.model ?? model, offline: false })
  } catch {
    return Response.json({ error: 'upstream returned invalid JSON' }, { status: 502 })
  }
}
