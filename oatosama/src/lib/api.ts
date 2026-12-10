import type { ChatMessage } from '../types'

/** POST /api/chat → { reply, model, offline } . offline=true means no OPENROUTER_API_KEY on the server and the reply is a canned demo line. */
export async function chat(messages: ChatMessage[], opts: { json?: boolean } = {}) {
  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages, json: !!opts.json }),
  })
  if (!r.ok) throw new Error(`chat failed: ${r.status} ${await r.text()}`)
  return (await r.json()) as { reply: string; model: string; offline: boolean }
}
