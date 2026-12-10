// The Oato-sensei agent loop (runs in the browser; tools execute locally against the store + KB).
//
//   learner message (a short follow-up such as "Why?" is searched together with the previous question)
//     → automatic retrieval (retrieveForTutor) → Sources block [S1..Sk] in the V3 system prompt
//     → POST /api/chat with OpenAI-style `tools`
//     → model returns tool_calls? execute them locally, append tool results, call again (max 4 tool rounds)
//     → final answer → citation check (unknown [S#] removed) → trace for "How I answered"
//
// When the server reports offline (no API key) or in the static preview build, the deterministic
// offline planner (offlinePlanner.ts) runs the same tools and composes a grounded "[offline demo]" answer.
import type { KbIndex } from './kb'
import { runOfflinePlanner, type OfflineTurn } from './offlinePlanner'
import { PROMPT_V3_FINAL, type PromptBuildInput } from './prompts'
import { SourceRegistry, enforceCitations, followUpQuery, retrievalQuery, retrieveForTutor } from './sources'
import { executeTool, toolSchemas, type ToolContext } from './tools'
import type { AgentChatResponse, AgentMessage, LabeledHit, ToolSchema, TraceStep } from './types'

export const MAX_TOOL_ROUNDS = 4
/** Tool calls executed per round; extra calls get a "skipped" result. */
export const MAX_CALLS_PER_ROUND = 3
/** Stay under the server caps (40 messages, 24k characters). */
const BUDGET = { messages: 40, chars: 23000 }

export type CallModel = (messages: AgentMessage[], tools?: ToolSchema[]) => Promise<AgentChatResponse>

export interface RunAgentOptions {
  userText: string
  /** Earlier visible turns (oldest first). */
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  promptInput: PromptBuildInput
  ctx: ToolContext
  index: KbIndex
  callModel: CallModel
  maxRounds?: number
  previous?: OfflineTurn['previous']
}

export interface AgentResult {
  reply: string
  trace: TraceStep[]
  sources: LabeledHit[]
  /** Every source retrieved this turn (auto-retrieval + search tool), cited or not: what the model was shown. */
  retrieved: LabeledHit[]
  model: string
  offline: boolean
  toolRounds: number
}

const sizeOf = (m: AgentMessage) => (m.content ?? '').length + ('tool_calls' in m && m.tool_calls ? m.tool_calls.reduce((t, c) => t + c.function.arguments.length, 0) : 0)

/** Drop the oldest history turns (never the system prompt, current message or tool exchange) to fit the server caps. */
export function fitBudget(system: AgentMessage, history: AgentMessage[], tail: AgentMessage[]): AgentMessage[] {
  const h = [...history]
  const total = () => [system, ...h, ...tail].reduce((t, m) => t + sizeOf(m), 0)
  while (h.length && (1 + h.length + tail.length > BUDGET.messages || total() > BUDGET.chars)) h.shift()
  // A history that now starts with an assistant turn is fine for the API, but trim it for clarity.
  while (h.length && h[0].role === 'assistant') h.shift()
  // Still too big (many tool rounds): shorten the oldest tool results first.
  const t = tail.map((m) => ({ ...m })) as AgentMessage[]
  for (let i = 0; i < t.length && [system, ...h, ...t].reduce((n, m) => n + sizeOf(m), 0) > BUDGET.chars; i++) {
    const m = t[i]
    if (m.role === 'tool' && m.content.length > 300) t[i] = { ...m, content: m.content.slice(0, 300) + '… (shortened)' }
  }
  return [system, ...h, ...t]
}

export async function runAgent(o: RunAgentOptions): Promise<AgentResult> {
  const maxRounds = o.maxRounds ?? MAX_TOOL_ROUNDS
  const stage = o.userText.trim().startsWith('(Stage direction:')
  const reg = new SourceRegistry()
  const trace: TraceStep[] = []

  // 1. automatic retrieval on the learner's message. A short follow-up ("Why?", "another example")
  //    is searched together with the previous learner question; if that still finds nothing, the
  //    sources cited in the previous answer are carried over.
  const prevQuestion = [...o.history].reverse().find((m) => m.role === 'user' && !m.content.trim().startsWith('(Stage direction:'))?.content ?? o.previous?.question
  const { query: searchText, followUp } = followUpQuery(o.userText, prevQuestion)
  const q = retrievalQuery(searchText)
  if (q) {
    let hits = retrieveForTutor(o.index, searchText, o.ctx.course, 4, o.ctx.course === 'ja' ? o.promptInput.jlptLevel : undefined)
    let carried = false
    if (!hits.length && followUp && o.previous?.sources?.length) {
      hits = o.previous.sources.filter((h) => !h.aiWritten).slice(0, 4)
      carried = hits.length > 0
    }
    const labelled = reg.add(hits)
    trace.push({
      type: 'retrieval',
      query: q,
      auto: true,
      ...(carried ? { followUp: 'sources' as const } : followUp ? { followUp: 'question' as const } : {}),
      hits: labelled.map(({ label, title, kind, source, score }) => ({ label, title, kind, source, score })),
    })
  }
  const toolsEnabled = !stage
  const system: AgentMessage = { role: 'system', content: PROMPT_V3_FINAL({ ...o.promptInput, sources: reg.list(), toolsEnabled }) }
  const history: AgentMessage[] = o.history.map((m) => ({ role: m.role, content: m.content }))
  const tail: AgentMessage[] = [{ role: 'user', content: o.userText }]
  const tools = toolsEnabled ? toolSchemas() : undefined

  let rounds = 0
  let model = ''
  for (;;) {
    const offerTools = tools && rounds < maxRounds ? tools : undefined
    const res = await o.callModel(fitBudget(system, history, tail), offerTools)
    model = res.model

    if (res.offline) {
      // No LLM available: the deterministic planner runs the same tools and cites only real hits.
      const raw = stage ? res.reply : runOfflinePlanner({ text: o.userText, query: followUp ? searchText : undefined, ctx: o.ctx, reg, trace, previous: o.previous })
      return finish(raw, true)
    }

    // Re-key call ids: they only need to match between our assistant turn and our tool results, and
    // provider ids may not pass the server's id check.
    const calls = (res.toolCalls ?? []).map((c, i) => ({ ...c, id: `call_${rounds + 1}_${i + 1}`, arguments: c.arguments || '{}' }))
    if (!calls.length || !offerTools) {
      const reply = res.reply.trim() || (calls.length ? "I ran out of steps for this one — could you ask again in a simpler way?" : "Sorry, I didn't get an answer. Could you say that again?")
      return finish(reply, false)
    }

    rounds += 1
    tail.push({ role: 'assistant', content: res.reply || null, tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) })
    calls.forEach((c, i) => {
      if (i >= MAX_CALLS_PER_ROUND) {
        tail.push({ role: 'tool', tool_call_id: c.id, content: 'Skipped: too many tool calls in one step.' })
        trace.push({ type: 'tool', name: c.name, args: c.arguments, ok: false, resultSummary: 'skipped (too many calls in one step)' })
        return
      }
      const r = executeTool(c.name, c.arguments, o.ctx, reg)
      tail.push({ role: 'tool', tool_call_id: c.id, content: r.content })
      trace.push({ type: 'tool', name: c.name, args: r.args, ok: r.ok, resultSummary: r.summary })
    })
  }

  function finish(raw: string, offline: boolean): AgentResult {
    const { text, kept, removed } = enforceCitations(raw, reg)
    trace.push({ type: 'answer', model, offline, citations: kept, removedCitations: removed, promptVersion: 'v3' })
    const cited = new Set(kept)
    return { reply: text, trace, sources: reg.list().filter((h) => cited.has(h.label)), retrieved: reg.list(), model, offline, toolRounds: rounds }
  }
}
