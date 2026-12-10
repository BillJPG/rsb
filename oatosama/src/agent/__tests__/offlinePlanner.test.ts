import { describe, expect, it } from 'vitest'
import { planOffline, runOfflinePlanner } from '../offlinePlanner'
import { SourceRegistry, citationsIn } from '../sources'
import { memoryCtx, SAMPLE_JA_STATS } from '../testCtx'
import type { TraceStep } from '../types'

describe('offline planner', () => {
  it.each([
    ['quiz me on my weak cards', 'practice', 'make_practice_round'],
    ['save this as a note', 'save_note', 'save_note_to_map'],
    ['what am I bad at?', 'profile', 'get_learner_profile'],
    ['put these in my focus deck for the next run', 'focus_deck', 'add_to_focus_deck'],
    ["What's the difference between そうだ and らしい?", 'search', 'search_knowledge_base'],
    ['苦手なカードは？', 'profile', 'get_learner_profile'],
  ])('%s → %s', (text, intent, tool) => {
    const p = planOffline(text)
    expect(p.intent).toBe(intent)
    expect(p.tools).toContain(tool)
  })

  it.each(["What's the difference between そうだ and らしい?", 'what is dropout', 'how do I play?', 'who won the world cup in 2022?', 'わけにはいかない'])(
    'only cites retrieved hits: %s',
    (text) => {
      const course = /[ぁ-ん]/.test(text) ? 'ja' : 'ai'
      const ctx = memoryCtx(course)
      const reg = new SourceRegistry()
      const trace: TraceStep[] = []
      const answer = runOfflinePlanner({ text, ctx, reg, trace })
      expect(answer.startsWith('[offline demo]')).toBe(true)
      const labels = new Set(reg.list().map((h) => h.label))
      for (const c of citationsIn(answer)) expect(labels.has(c)).toBe(true)
      if (!reg.list().length) expect(answer).toMatch(/not in my notes/)
      else expect(citationsIn(answer).length).toBeGreaterThan(0)
    },
  )

  it('runs real tools: weak-card quiz starts Rapid Fire on the weakest cards', () => {
    const ctx = memoryCtx('ja', { stats: SAMPLE_JA_STATS })
    const trace: TraceStep[] = []
    const a = runOfflinePlanner({ text: 'quiz me on my weak cards', ctx, reg: new SourceRegistry(), trace })
    expect(trace.map((t) => (t.type === 'tool' ? t.name : t.type))).toEqual(['get_learner_profile', 'make_practice_round'])
    expect(ctx.practiced[0][0].id).toBe('ja-n3-rashii')
    expect(a).toContain('〜らしい')
  })
})
