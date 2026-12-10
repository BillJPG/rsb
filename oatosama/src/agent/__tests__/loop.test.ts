import { describe, expect, it, vi } from 'vitest'
import { MAX_TOOL_ROUNDS, runAgent, type CallModel } from '../loop'
import { memoryCtx, SAMPLE_JA_STATS } from '../testCtx'
import type { AgentChatResponse, AgentMessage } from '../types'

const base = { course: 'ja' as const, jlptLevel: 'N3' as const, weak: [], runs: [] }
const reply = (r: Partial<AgentChatResponse>): AgentChatResponse => ({ reply: '', model: 'test-model', offline: false, ...r })

describe('runAgent', () => {
  it('injects retrieved sources, executes tool_calls, feeds results back and returns a cited answer', async () => {
    const ctx = memoryCtx('ja', { stats: SAMPLE_JA_STATS })
    const seen: AgentMessage[][] = []
    const callModel: CallModel = vi.fn<CallModel>(async (messages, tools) => {
      seen.push(messages)
      if (seen.length === 1) {
        expect(tools?.map((t) => t.function.name)).toContain('make_practice_round')
        return reply({ toolCalls: [{ id: 'weird id!', name: 'get_learner_profile', arguments: '' }, { id: 'x', name: 'make_practice_round', arguments: '{"card_ids":["ja-n3-rashii"]}' }] })
      }
      return reply({ reply: 'らしい reports hearsay [S1]. Also see [S9]. Quiz started!' })
    })
    const res = await runAgent({ userText: 'quiz me on らしい', history: [], promptInput: base, ctx, index: ctx.index, callModel })
    expect(callModel).toHaveBeenCalledTimes(2)
    // system prompt carries the Sources block with [S1]
    expect(seen[0][0].role).toBe('system')
    expect(seen[0][0].content).toMatch(/\[S1\] 〜らしい/)
    // second call: assistant tool_calls + one tool message per call, ids re-keyed consistently
    const second = seen[1]
    const asst = second.find((m) => m.role === 'assistant' && 'tool_calls' in m && m.tool_calls) as Extract<AgentMessage, { role: 'assistant' }>
    expect(asst.tool_calls!.map((c) => c.id)).toEqual(['call_1_1', 'call_1_2'])
    const toolMsgs = second.filter((m) => m.role === 'tool') as Extract<AgentMessage, { role: 'tool' }>[]
    expect(toolMsgs.map((m) => m.tool_call_id)).toEqual(['call_1_1', 'call_1_2'])
    expect(toolMsgs[0].content).toContain('〜らしい')
    expect(ctx.practiced[0].map((c) => c.id)).toEqual(['ja-n3-rashii'])
    // unknown citation [S9] removed, [S1] kept
    expect(res.reply).toContain('[S1]')
    expect(res.reply).not.toContain('[S9]')
    const answer = res.trace.at(-1)
    expect(answer).toMatchObject({ type: 'answer', citations: ['S1'], removedCitations: ['S9'] })
    expect(res.trace.map((t) => t.type)).toEqual(['retrieval', 'tool', 'tool', 'answer'])
    expect(res.sources.map((s) => s.label)).toEqual(['S1'])
  })

  it(`stops after ${MAX_TOOL_ROUNDS} tool rounds and forces a final answer without tools`, async () => {
    const ctx = memoryCtx('ai')
    const offered: boolean[] = []
    const callModel: CallModel = vi.fn<CallModel>(async (_m, tools) => {
      offered.push(!!tools)
      return reply({ toolCalls: [{ id: 'a', name: 'search_knowledge_base', arguments: '{"query":"dropout"}' }] })
    })
    const res = await runAgent({ userText: 'tell me about dropout', history: [], promptInput: { ...base, course: 'ai' }, ctx, index: ctx.index, callModel })
    expect(callModel).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS + 1)
    expect(offered).toEqual([true, true, true, true, false])
    expect(res.toolRounds).toBe(MAX_TOOL_ROUNDS)
    expect(res.trace.filter((t) => t.type === 'tool')).toHaveLength(MAX_TOOL_ROUNDS)
    expect(res.reply).toMatch(/ran out of steps/)
  })

  it('caps tool calls per round and reports invalid tool calls back to the model', async () => {
    const ctx = memoryCtx('ai')
    let second: AgentMessage[] = []
    let n = 0
    const callModel: CallModel = vi.fn<CallModel>(async (m) => {
      if (++n === 1)
        return reply({ toolCalls: [{ id: '1', name: 'nope', arguments: '{}' }, { id: '2', name: 'search_knowledge_base', arguments: '{"query": 5}' }, { id: '3', name: 'get_learner_profile', arguments: '{}' }, { id: '4', name: 'get_learner_profile', arguments: '{}' }] })
      second = m
      return reply({ reply: 'ok' })
    })
    await runAgent({ userText: 'hi', history: [], promptInput: { ...base, course: 'ai' }, ctx, index: ctx.index, callModel })
    const tools = second.filter((x) => x.role === 'tool').map((x) => x.content)
    expect(tools[0]).toMatch(/Unknown tool/)
    expect(tools[1]).toMatch(/Invalid arguments: args.query must be a string/)
    expect(tools[3]).toMatch(/Skipped/)
  })

  it('hands over to the offline planner when the server is offline', async () => {
    const ctx = memoryCtx('ja')
    const callModel: CallModel = async () => ({ reply: 'canned', model: 'offline-demo', offline: true })
    const res = await runAgent({ userText: "What's the difference between そうだ and らしい?", history: [], promptInput: base, ctx, index: ctx.index, callModel })
    expect(res.offline).toBe(true)
    expect(res.reply.startsWith('[offline demo]')).toBe(true)
    expect(res.trace.map((t) => t.type)).toEqual(['retrieval', 'tool', 'answer'])
    expect(res.sources.length).toBeGreaterThan(1)
  })

  it('stage directions skip retrieval and tools, and use the canned offline line', async () => {
    const ctx = memoryCtx('ja')
    const callModel: CallModel = vi.fn<CallModel>(async (_m, tools) => {
      expect(tools).toBeUndefined()
      return { reply: '[offline demo] hello', model: 'offline-demo', offline: true }
    })
    const res = await runAgent({ userText: '(Stage direction: The learner just joined the video class.)', history: [], promptInput: base, ctx, index: ctx.index, callModel })
    expect(res.reply).toBe('[offline demo] hello')
    expect(res.trace.map((t) => t.type)).toEqual(['answer'])
  })
})

describe('fitBudget', () => {
  it('drops old history first, then shortens old tool results, to stay under the server caps', async () => {
    const { fitBudget } = await import('../loop')
    const sys: AgentMessage = { role: 'system', content: 's'.repeat(6000) }
    const hist: AgentMessage[] = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'h'.repeat(500) }) as AgentMessage)
    const tail: AgentMessage[] = [{ role: 'user', content: 'q' }]
    for (let r = 0; r < 4; r++) {
      tail.push({ role: 'assistant', content: null, tool_calls: [1, 2, 3].map((i) => ({ id: `c${r}${i}`, type: 'function' as const, function: { name: 'search_knowledge_base', arguments: '{}' } })) })
      for (const i of [1, 2, 3]) tail.push({ role: 'tool', tool_call_id: `c${r}${i}`, content: 't'.repeat(1800) })
    }
    const out = fitBudget(sys, hist, tail)
    expect(out.length).toBeLessThanOrEqual(40)
    expect(out.reduce((n, m) => n + (m.content ?? '').length, 0)).toBeLessThanOrEqual(23000)
    expect(out[0]).toBe(sys)
    expect(out.at(-1)).toMatchObject({ role: 'tool', content: 't'.repeat(1800) })
  })
})
