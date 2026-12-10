import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { cardById } from '../content'
import type { CardStat, CourseId, KnowledgeNode, RunSummary, JlptLevel } from '../types'

const COURSE_HUB: Record<CourseId, string> = { ja: '日本語 Japanese', ai: 'Foundations of AI' }

const uid = () => Math.random().toString(36).slice(2, 10)

interface State {
  playerName: string
  jlptLevel: JlptLevel
  xp: number
  /** Course the learner touched last; the top nav follows it. */
  lastCourse: CourseId
  stats: Record<string, CardStat>
  runs: RunSummary[]
  nodes: Record<string, KnowledgeNode>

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
    { name: 'oatosama-v1' },
  ),
)
