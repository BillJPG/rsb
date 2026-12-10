// In-memory ToolContext for tests and the evaluation runner (no browser, no persisted store).
import type { Card, CardStat, CourseId, KnowledgeNode, RunSummary } from '../types'
import { buildLearnerProfile } from './profile'
import type { ToolContext } from './tools'
import { tutorIndex } from './tutorIndex'

export interface MemoryCtx extends ToolContext {
  practiced: Card[][]
  notes: KnowledgeNode[]
  deck: string[]
}

export function memoryCtx(course: CourseId, opts: { stats?: Record<string, CardStat>; runs?: RunSummary[]; playerName?: string } = {}): MemoryCtx {
  const ctx: MemoryCtx = {
    course,
    index: tutorIndex({}),
    practiced: [],
    notes: [],
    deck: [],
    profile: () => buildLearnerProfile({ course, jlptLevel: 'N3', playerName: opts.playerName ?? 'Learner', stats: opts.stats ?? {}, runs: opts.runs ?? [], focusIds: [], focusDeck: ctx.deck }),
    startPractice: (cards) => void ctx.practiced.push(cards),
    getFocusDeck: () => ctx.deck,
    setFocusDeck: (ids) => void (ctx.deck = ids),
    saveNote: ({ title, body }) => {
      const id = `n${ctx.notes.length + 1}`
      ctx.notes.push({ id, title, body, kind: 'note', course, links: [], createdAt: 0, updatedAt: 0 })
      return id
    },
  }
  return ctx
}

/** Sample stats: the learner keeps missing らしい and そうだ (hearsay) and のに. */
export const SAMPLE_JA_STATS: Record<string, CardStat> = {
  'ja-n3-rashii': { cardId: 'ja-n3-rashii', seen: 5, correct: 1, wrong: 4, lastSeen: 1 },
  'ja-n3-sou-da-hearsay': { cardId: 'ja-n3-sou-da-hearsay', seen: 4, correct: 2, wrong: 2, lastSeen: 1 },
  'ja-n3-noni': { cardId: 'ja-n3-noni', seen: 3, correct: 2, wrong: 1, lastSeen: 1 },
  'ja-n3-beki-da': { cardId: 'ja-n3-beki-da', seen: 6, correct: 6, wrong: 0, lastSeen: 1 },
}
