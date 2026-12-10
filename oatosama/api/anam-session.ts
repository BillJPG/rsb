// POST /api/anam-session → { enabled: true, sessionToken } | { enabled: false } (200 when simply not configured)
// Exchanges the server-side ANAM_API_KEY for a short-lived session token the browser can use with the
// Anam JS SDK. The key itself never leaves the server.
//
// TODO(owner): verify against Anam docs (https://docs.anam.ai) — the URL, request body and response
// field below are isolated here on purpose and were NOT checked against the current API.

import { guard } from './_guard.js'

/** Each token is a paid session: allow a couple per minute per IP. */
const LIMIT = { burst: 3, perMinute: 2 }

/** TODO verify against Anam docs: session-token endpoint. */
const ANAM_SESSION_TOKEN_URL = 'https://api.anam.ai/v1/auth/session-token'

/** TODO verify against Anam docs: request body shape (persona id vs. full persona config). */
function anamSessionBody(personaId: string | undefined): Record<string, unknown> {
  return personaId ? { personaConfig: { personaId } } : {}
}

/** TODO verify against Anam docs: name of the token field in the response. */
const ANAM_TOKEN_FIELD = 'sessionToken'

export async function POST(req: Request): Promise<Response> {
  const key = process.env.ANAM_API_KEY
  if (!key) return Response.json({ enabled: false, reason: 'ANAM_API_KEY not set' }, { status: 200 })
  const refused = guard('anam-session', req, LIMIT)
  if (refused) return refused

  let upstream: Response
  try {
    upstream = await fetch(ANAM_SESSION_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(anamSessionBody(process.env.ANAM_PERSONA_ID)),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    return Response.json({ enabled: false, error: 'anam unreachable' }, { status: 502 })
  }
  if (!upstream.ok) return Response.json({ enabled: false, error: `anam error ${upstream.status}` }, { status: 502 })
  try {
    const data = (await upstream.json()) as Record<string, unknown>
    const token = data[ANAM_TOKEN_FIELD]
    if (typeof token !== 'string') return Response.json({ enabled: false, error: 'anam returned no token' }, { status: 502 })
    return Response.json({ enabled: true, sessionToken: token, personaId: process.env.ANAM_PERSONA_ID ?? null })
  } catch {
    return Response.json({ enabled: false, error: 'anam returned invalid JSON' }, { status: 502 })
  }
}
