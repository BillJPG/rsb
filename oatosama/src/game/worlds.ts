import type { CourseId } from '../types'

/** Each course's world, as shown on Home and on the play screen (one source so the names never drift apart). */
export const WORLDS: Record<CourseId, { title: string; subtitle: string; place: string }> = {
  ja: { title: 'Lantern Night Market', subtitle: '日本語 · 夜市の言霊', place: 'the night market' },
  ai: { title: 'Gradient Depths', subtitle: 'Foundations of AI · neon dungeon', place: 'the dungeon' },
}
