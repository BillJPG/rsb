// Learner profile shared with the model by get_learner_profile. Privacy: only learning data, and the
// player's name only if they typed one themselves (the default 'Learner' is never sent).
import { cardById } from '../content'
import type { CardStat, CourseId, JlptLevel, RunSummary } from '../types'
import type { LearnerProfile } from './types'

export const DEFAULT_PLAYER_NAME = 'Learner'

/** The name the learner chose, or undefined when they never set one. */
export function sharedName(playerName: string | undefined): string | undefined {
  const n = (playerName ?? '').trim()
  return n && n !== DEFAULT_PLAYER_NAME ? n.slice(0, 40) : undefined
}

export interface ProfileInput {
  course: CourseId
  jlptLevel: JlptLevel
  playerName?: string
  stats: Record<string, CardStat>
  runs: RunSummary[]
  focusIds: string[]
  focusDeck: string[]
}

export function buildLearnerProfile(p: ProfileInput): LearnerProfile {
  const weak = Object.values(p.stats)
    .filter((st) => st.cardId.startsWith(p.course + '-') && st.wrong > 0 && st.seen > 0)
    .sort((x, y) => x.correct / x.seen - y.correct / y.seen || y.seen - x.seen)
    .slice(0, 6)
    .flatMap((st) => {
      const c = cardById(st.cardId)
      return c ? [{ id: c.id, name: c.name, meaning: c.meaning, accuracy: Math.round((st.correct / st.seen) * 100) / 100, seen: st.seen }] : []
    })
  const name = sharedName(p.playerName)
  return {
    course: p.course,
    ...(p.course === 'ja' ? { level: p.jlptLevel } : {}),
    ...(name ? { name } : {}),
    weakCards: weak,
    lastRuns: p.runs
      .filter((r) => r.course === p.course)
      .slice(-3)
      .map((r) => ({ won: r.won, floor: r.floor, struggledWith: r.weakCards.map((id) => cardById(id)?.name ?? id).slice(0, 4) })),
    focus: p.focusIds.map((id) => cardById(id)?.name).filter((n): n is string => !!n),
    focusDeck: p.focusDeck.map((id) => cardById(id)?.name).filter((n): n is string => !!n),
  }
}
