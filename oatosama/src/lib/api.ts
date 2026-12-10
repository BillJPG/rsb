import type { ChatMessage, ChatResponse } from '../types'
import type { AgentChatResponse, AgentMessage, ToolSchema } from '../agent/types'
import { offlineReply } from './offline'

/** True in the static preview build (no server): AI replies come from the offline demo logic. */
export const STATIC_PREVIEW = import.meta.env.VITE_STATIC === '1'

/** POST /api/chat → { reply, model, offline } . offline=true means no OPENROUTER_API_KEY on the server and the reply is a canned demo line. */
export async function chat(messages: ChatMessage[], opts: { json?: boolean } = {}): Promise<ChatResponse> {
  if (STATIC_PREVIEW) {
    await new Promise((r) => setTimeout(r, 450))
    return { reply: offlineReply(messages, !!opts.json), model: 'offline-demo', offline: true } as ChatResponse
  }
  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages, json: !!opts.json }),
  })
  if (!r.ok) throw new Error(`chat failed: ${r.status} ${await r.text()}`)
  return (await r.json()) as ChatResponse
}

/**
 * Agent call: POST /api/chat with OpenAI-style `tools` and tool messages in the history.
 * → { reply, toolCalls?, model, offline }. offline=true: no key on the server (or static preview); the
 * agent loop then hands over to the deterministic offline planner.
 */
export async function chatWithTools(messages: AgentMessage[], tools?: ToolSchema[]): Promise<AgentChatResponse> {
  if (STATIC_PREVIEW) {
    await new Promise((r) => setTimeout(r, 450))
    return { reply: offlineReply(plainMessages(messages), false), model: 'offline-demo', offline: true }
  }
  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(tools?.length ? { messages, tools } : { messages }),
  })
  if (!r.ok) throw new Error(`chat failed: ${r.status} ${await r.text()}`)
  return (await r.json()) as AgentChatResponse
}

/** Only system/user/assistant text turns (for the canned offline replies). */
export function plainMessages(messages: AgentMessage[]): ChatMessage[] {
  return messages.flatMap((m) => (m.role === 'tool' || (m.role === 'assistant' && !m.content) ? [] : [{ role: m.role, content: m.content ?? '' }]))
}
