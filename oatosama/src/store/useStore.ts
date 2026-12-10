import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { cardById } from '../content'
import type { CardStat, CourseId, KnowledgeNode, RunSummary, JlptLevel } from '../types'

const COURSE_HUB: Record<CourseId, string> = { ja: '日本語 Japanese', ai: 'Foundations of AI' }

const uid = () => Math.random().toString(36).slice(2, 10)

/** First-visit coach tips that have been seen (or dismissed), by page. */
export type TipKey = 'tutor' | 'graph'

/** Sound settings (see src/audio). Volumes are 0..1. */
export interface SoundSettings {
  muted: boolean
  sfxVolume: number
  musicVolume: number
}
/** SFX on at a moderate level, music on but low. */
export const DEFAULT_SOUND: SoundSettings = { muted: false, sfxVolume: 0.6, musicVolume: 0.3 }

const vol = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d)
/** A valid SoundSettings from anything (a partial / corrupted persisted copy). */
export function sanitizeSound(v: unknown): SoundSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof SoundSettings, unknown>>
  return {
    muted: typeof o.muted === 'boolean' ? o.muted : DEFAULT_SOUND.muted,
    sfxVolume: vol(o.sfxVolume, DEFAULT_SOUND.sfxVolume),
    musicVolume: vol(o.musicVolume, DEFAULT_SOUND.musicVolume),
  }
}

/** Persisted store version. v1 added tutorialDone + tipsSeen; v2 added sound settings. */
export const STORE_VERSION = 2

/**
 * Upgrade a persisted state from an older version without touching the learner's data.
 * v0 -> v1: adds `tutorialDone` (true for a course the learner has already played a run in, so returning
 * players are not nagged) and `tipsSeen` (all false).
 * v1 -> v2: adds `sound` (defaults; a partial copy is completed).
 */
export function migrateState(persisted: unknown, version: number): Record<string, unknown> {
  const s: Record<string, unknown> = persisted && typeof persisted === 'object' ? { ...(persisted as Record<string, unknown>) } : {}
  if (version < 1) {
    const runs = Array.isArray(s.runs) ? (s.runs as Array<Partial<RunSummary>>) : []
    const prev = (s.tutorialDone ?? {}) as Partial<Record<CourseId, boolean>>
    s.tutorialDone = {
      ja: prev.ja ?? runs.some((r) => r?.course === 'ja'),
      ai: prev.ai ?? runs.some((r) => r?.course === 'ai'),
    }
    s.tipsSeen = { tutor: false, graph: false, ...((s.tipsSeen as object) ?? {}) }
  }
  if (version < 2) s.sound = sanitizeSound(s.sound)
  return s
}

interface State {
  playerName: string
  jlptLevel: JlptLevel
  xp: number
  /** Course the learner touched last; the top nav follows it. */
  lastCourse: CourseId
  stats: Record<string, CardStat>
  runs: RunSummary[]
  nodes: Record<string, KnowledgeNode>
  /** The Play tutorial has been finished or skipped for this course. */
  tutorialDone: Record<CourseId, boolean>
  /** First-visit coach tips already shown on AI Class / Knowledge Map. */
  tipsSeen: Record<TipKey, boolean>
  /** Mute + SFX / music volume. */
  sound: SoundSettings

  setSound: (patch: Partial<SoundSettings>) => void
  toggleMute: () => void
  setTutorialDone: (course: CourseId, done: boolean) => void
  setTipSeen: (key: TipKey, seen: boolean) => void
  setPlayerName: (n: string) => void
  setJlptLevel: (l: JlptLevel) => void
  setLastCourse: (c: CourseId) => void
  addXp: (n: number) => void
  recordCast: (cardId: string, correct: boolean) => void
  recordRun: (r: RunSummary) => void
  /** Called when a card is mastered/won: creates (or returns) its knowledge node. */
  unlockCardNode: (card: { id: string; name: string; course: CourseId; meaning: string; example?: string }) => string
  upsertNode: (n: Partial<KnowledgeNode> & { title: string; kind: KnowledgeNode['kind'] }) => string
  deleteNode: (id: string) => void
  linkNodes: (a: string, b: string) => void
  /** Remove the explicit edge a→b (wikilinks in the body are untouched). */
  unlinkNodes: (a: string, b: string) => void
  /** Cards with the worst accuracy, most-seen first. Used by tutor personalisation. */
  weakCardIds: (course?: CourseId, limit?: number) => string[]
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      playerName: 'Learner',
      jlptLevel: 'N3',
      xp: 0,
      lastCourse: 'ja',
      stats: {},
      runs: [],
      nodes: {},
      tutorialDone: { ja: false, ai: false },
      tipsSeen: { tutor: false, graph: false },
      sound: { ...DEFAULT_SOUND },

      setSound: (patch) => set((s) => ({ sound: sanitizeSound({ ...s.sound, ...patch }) })),
      toggleMute: () => set((s) => ({ sound: { ...s.sound, muted: !s.sound.muted } })),
      setTutorialDone: (course, done) => set((s) => (s.tutorialDone[course] === done ? s : { tutorialDone: { ...s.tutorialDone, [course]: done } })),
      setTipSeen: (key, seen) => set((s) => (s.tipsSeen[key] === seen ? s : { tipsSeen: { ...s.tipsSeen, [key]: seen } })),
      setPlayerName: (playerName) => set({ playerName }),
      setJlptLevel: (jlptLevel) => set({ jlptLevel }),
      setLastCourse: (lastCourse) => set((s) => (s.lastCourse === lastCourse ? s : { lastCourse })),
      addXp: (n) => set((s) => ({ xp: s.xp + n })),
      recordCast: (cardId, correct) =>
        set((s) => {
          const prev = s.stats[cardId] ?? { cardId, seen: 0, correct: 0, wrong: 0, lastSeen: 0 }
          return {
            stats: {
              ...s.stats,
              [cardId]: {
                ...prev,
                seen: prev.seen + 1,
                correct: prev.correct + (correct ? 1 : 0),
                wrong: prev.wrong + (correct ? 0 : 1),
                lastSeen: Date.now(),
              },
            },
          }
        }),
      recordRun: (r) => set((s) => ({ runs: [...s.runs, r].slice(-50) })),
      unlockCardNode: (card) => {
        const all = () => Object.values(get().nodes)
        const existing = all().find((n) => n.cardId === card.id)
        if (existing) return existing.id
        // Course hub: every unlocked card hangs off it, so the map is connected from the first run.
        const hubTitle = COURSE_HUB[card.course]
        const hub =
          all().find((n) => n.title === hubTitle) ??
          get().upsertNode({ title: hubTitle, kind: 'note', course: card.course, body: `Hub for the ${hubTitle} course. Cards you master in Play appear around it.`, links: [] })
        const hubId = typeof hub === 'string' ? hub : hub.id
        // Link to up to 3 already-unlocked cards that share a tag (same grammar function / same ML problem).
        const tags = cardById(card.id)?.tags ?? []
        const related = all()
          .filter((n) => n.kind === 'card' && n.cardId && n.course === card.course)
          .filter((n) => (cardById(n.cardId!)?.tags ?? []).some((t) => tags.includes(t)))
          .slice(0, 3)
          .map((n) => n.id)
        return get().upsertNode({
          title: card.name,
          kind: 'card',
          course: card.course,
          cardId: card.id,
          links: [hubId, ...related],
          body: `**${card.meaning}**${card.example ? `\n\n> ${card.example}` : ''}${tags.length ? `\n\nTags: ${tags.map((t) => '`' + t + '`').join(' ')}` : ''}`,
        })
      },
      upsertNode: (n) => {
        const id = n.id ?? uid()
        const now = Date.now()
        set((s) => {
          const prev = s.nodes[id]
          const base: KnowledgeNode = prev ?? { id, title: n.title, kind: n.kind, body: '', links: [], createdAt: now, updatedAt: now }
          const node: KnowledgeNode = { ...base, ...n, id, createdAt: base.createdAt, updatedAt: now }
          return { nodes: { ...s.nodes, [id]: node } }
        })
        return id
      },
      deleteNode: (id) =>
        set((s) => {
          const nodes = { ...s.nodes }
          delete nodes[id]
          for (const k of Object.keys(nodes)) {
            if (nodes[k].links.includes(id)) nodes[k] = { ...nodes[k], links: nodes[k].links.filter((l) => l !== id) }
          }
          return { nodes }
        }),
      linkNodes: (a, b) =>
        set((s) => {
          const na = s.nodes[a]
          if (!na || na.links.includes(b) || a === b) return s
          return { nodes: { ...s.nodes, [a]: { ...na, links: [...na.links, b], updatedAt: Date.now() } } }
        }),
      unlinkNodes: (a, b) =>
        set((s) => {
          const na = s.nodes[a]
          if (!na || !na.links.includes(b)) return s
          return { nodes: { ...s.nodes, [a]: { ...na, links: na.links.filter((l) => l !== b), updatedAt: Date.now() } } }
        }),
      weakCardIds: (course, limit = 5) =>
        Object.values(get().stats)
          .filter((st) => !course || st.cardId.startsWith(course + '-'))
          .filter((st) => st.wrong > 0)
          .sort((x, y) => x.correct / x.seen - y.correct / y.seen || y.seen - x.seen)
          .slice(0, limit)
          .map((st) => st.cardId),
    }),
    {
      name: 'oatosama-v1',
      version: STORE_VERSION,
      migrate: (persisted, version) => migrateState(persisted, version) as unknown as State,
      // Deep-merge the small nested records so a partial persisted copy never drops a course / tip key.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<State>
        return {
          ...current,
          ...p,
          tutorialDone: { ...current.tutorialDone, ...(p.tutorialDone ?? {}) },
          tipsSeen: { ...current.tipsSeen, ...(p.tipsSeen ?? {}) },
          sound: sanitizeSound({ ...current.sound, ...(p.sound ?? {}) }),
        }
      },
    },
  ),
)
