// POST /api/chat  { messages, json?, tools? } → { reply, toolCalls?, model, offline }
// Server-only: reads OPENROUTER_API_KEY from process.env. Works on Vercel and under server/dev.mjs.
// Guarded by api/_guard.ts (origin check + per-IP rate limit) and size caps.
//
// Tool use (the Oato-sensei agent, src/agent/loop.ts): the browser may send OpenAI-style `tools`
// (validated: ≤8 tools, names ^[a-z_]{1,40}$, schema size cap) and a history that contains assistant
// `tool_calls` and `tool` result messages. Tools are executed in the browser, never here: this route
// only relays the model's tool calls back.
import { guard } from './_guard.js'
import { offlineReply } from '../src/lib/offline.js'

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const DEFAULT_MODEL = 'openai/gpt-4o-mini'
const MAX_MESSAGES = 40
const MAX_CONTENT = 8000
/** Cap on the whole conversation, so one request cannot carry 40 × 8000 characters. */
const MAX_TOTAL = 24000
const ROLES = new Set(['system', 'user', 'assistant', 'tool'])
/** Per-IP limit: a lively class sends a few turns a minute (an agent turn can take up to 5 calls). */
const LIMIT = { burst: 12, perMinute: 12 }
export const TOOL_LIMITS = { maxTools: 8, maxSchemaChars: 2000, maxTotalSchemaChars: 10000, maxCallsPerMessage: 8, maxArgChars: 4000 }
const TOOL_NAME = /^[a-z_]{1,40}$/
const CALL_ID = /^[A-Za-z0-9_\-.:]{1,80}$/

type WireCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
type Msg =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }
interface Tool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

const bad = (error: string) => Response.json({ error }, { status: 400 })

function validateTools(raw: unknown): Tool[] | string {
  if (!Array.isArray(raw)) return 'tools must be an array'
  if (raw.length > TOOL_LIMITS.maxTools) return `at most ${TOOL_LIMITS.maxTools} tools`
  const out: Tool[] = []
  let total = 0
  for (const t of raw) {
    if (!t || typeof t !== 'object') return 'each tool must be an object'
    const { type, function: fn } = t as { type?: unknown; function?: unknown }
    if (type !== 'function' || !fn || typeof fn !== 'object') return 'tool type must be "function"'
    const { name, description, parameters } = fn as { name?: unknown; description?: unknown; parameters?: unknown }
    if (typeof name !== 'string' || !TOOL_NAME.test(name)) return 'tool name must match ^[a-z_]{1,40}$'
    if (out.some((o) => o.function.name === name)) return 'duplicate tool name'
    if (description !== undefined && typeof description !== 'string') return 'tool description must be a string'
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) || (parameters as { type?: unknown }).type !== 'object') return 'tool parameters must be a JSON schema object'
    const size = JSON.stringify(parameters).length + String(description ?? '').length
    if (size > TOOL_LIMITS.maxSchemaChars) return 'tool schema too large'
    total += size
    out.push({ type: 'function', function: { name, description: String(description ?? ''), parameters: parameters as Record<string, unknown> } })
  }
  if (total > TOOL_LIMITS.maxTotalSchemaChars) return 'tool schemas too large'
  return out
}

/** Validates the request body. Exported for tests. */
export function validate(body: unknown): { messages: Msg[]; json: boolean; tools?: Tool[] } | string {
  if (!body || typeof body !== 'object') return 'body must be a JSON object'
  const b = body as { messages?: unknown; json?: unknown; tools?: unknown }
  if (!Array.isArray(b.messages)) return 'messages must be an array'
  if (b.messages.length === 0) return 'messages must not be empty'
  if (b.messages.length > MAX_MESSAGES) return `at most ${MAX_MESSAGES} messages`
  const messages: Msg[] = []
  const pending = new Set<string>() // tool_call ids announced by an assistant turn and not answered yet
  let total = 0
  for (const m of b.messages) {
    if (!m || typeof m !== 'object') return 'each message must be an object'
    const { role, content, tool_calls, tool_call_id } = m as { role?: unknown; content?: unknown; tool_calls?: unknown; tool_call_id?: unknown }
    if (typeof role !== 'string' || !ROLES.has(role)) return 'role must be system | user | assistant | tool'
    if (role === 'assistant' && tool_calls !== undefined) {
      if (!Array.isArray(tool_calls) || tool_calls.length === 0 || tool_calls.length > TOOL_LIMITS.maxCallsPerMessage) return `tool_calls must be an array of 1-${TOOL_LIMITS.maxCallsPerMessage} calls`
      if (content !== null && content !== undefined && typeof content !== 'string') return 'content must be a string'
      const calls: WireCall[] = []
      for (const c of tool_calls) {
        const { id, type, function: fn } = (c ?? {}) as { id?: unknown; type?: unknown; function?: { name?: unknown; arguments?: unknown } }
        if (typeof id !== 'string' || !CALL_ID.test(id)) return 'tool call id is invalid'
        if (type !== 'function' || !fn || typeof fn.name !== 'string' || !TOOL_NAME.test(fn.name)) return 'tool call name is invalid'
        if (typeof fn.arguments !== 'string' || fn.arguments.length > TOOL_LIMITS.maxArgChars) return 'tool call arguments must be a short string'
        total += fn.arguments.length
        pending.add(id)
        calls.push({ id, type: 'function', function: { name: fn.name, arguments: fn.arguments } })
      }
      const text = typeof content === 'string' ? content : null
      if (text && text.length > MAX_CONTENT) return `content must be at most ${MAX_CONTENT} characters`
      total += text?.length ?? 0
      messages.push({ role: 'assistant', content: text, tool_calls: calls })
      continue
    }
    if (typeof content !== 'string') return 'content must be a string'
    if (content.length > MAX_CONTENT) return `content must be at most ${MAX_CONTENT} characters`
    total += content.length
    if (role === 'tool') {
      if (typeof tool_call_id !== 'string' || !pending.has(tool_call_id)) return 'tool message must answer an earlier tool call'
      pending.delete(tool_call_id)
      messages.push({ role: 'tool', tool_call_id, content })
    } else messages.push({ role: role as 'system' | 'user' | 'assistant', content })
  }
  if (total > MAX_TOTAL) return 'conversation too long'
  if (b.json !== undefined && typeof b.json !== 'boolean') return 'json must be a boolean'
  let tools: Tool[] | undefined
  if (b.tools !== undefined) {
    const t = validateTools(b.tools)
    if (typeof t === 'string') return t
    if (t.length) tools = t
  }
  if (tools && b.json === true) return 'json and tools cannot be combined'
  return { messages, json: b.json === true, ...(tools ? { tools } : {}) }
}

/** Plain text turns only (for the canned offline replies). */
const plain = (ms: Msg[]) => ms.flatMap((m) => (m.role === 'tool' || m.content == null ? [] : [{ role: m.role, content: m.content }]))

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
    // The client agent sees offline=true and runs its deterministic offline planner instead.
    return Response.json({ reply: offlineReply(plain(v.messages), v.json), model: 'offline-demo', offline: true })
  }

  const payload: Record<string, unknown> = { model, messages: v.messages, temperature: v.tools ? 0.4 : 0.7, max_tokens: 700 }
  if (v.json) payload.response_format = { type: 'json_object' }
  if (v.tools) {
    payload.tools = v.tools
    payload.tool_choice = 'auto'
  }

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
    const data = (await upstream.json()) as {
      model?: string
      choices?: { message?: { content?: string | null; tool_calls?: { id?: unknown; function?: { name?: unknown; arguments?: unknown } }[] } }[]
    }
    const msg = data.choices?.[0]?.message
    const toolCalls = (msg?.tool_calls ?? [])
      .filter((c) => typeof c?.id === 'string' && typeof c.function?.name === 'string')
      .slice(0, TOOL_LIMITS.maxCallsPerMessage)
      .map((c) => ({ id: String(c.id).slice(0, 80), name: String(c.function!.name).slice(0, 40), arguments: typeof c.function!.arguments === 'string' ? c.function!.arguments.slice(0, TOOL_LIMITS.maxArgChars) : '{}' }))
    const reply = typeof msg?.content === 'string' ? msg.content : ''
    if (!reply && !toolCalls.length) return Response.json({ error: 'upstream returned no message' }, { status: 502 })
    return Response.json({ reply, ...(toolCalls.length ? { toolCalls } : {}), model: data.model ?? model, offline: false })
  } catch {
    return Response.json({ error: 'upstream returned invalid JSON' }, { status: 502 })
  }
}
