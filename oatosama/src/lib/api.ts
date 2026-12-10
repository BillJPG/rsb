import type { ChatMessage, ChatResponse } from '../types'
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
