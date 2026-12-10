// Small persisted store owned by the agent: the focus deck the tutor saved for the next Play run,
// and the prompt version selected for the demo (V1/V2/V3). Kept apart from src/store so the
// main store's schema/version is untouched.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CourseId } from '../types'

export type PromptVersion = 'v1' | 'v2' | 'v3'
/** Matches the engine: startRun seeds at most 5 focus cards into the starting deck (src/game/engine.ts). */
export const FOCUS_DECK_MAX = 5

interface AgentState {
  focusDeck: Record<CourseId, string[]>
  promptVersion: PromptVersion
  setFocusDeck: (course: CourseId, ids: string[]) => void
  setPromptVersion: (v: PromptVersion) => void
}

export const useAgentStore = create<AgentState>()(
  persist(
    (set) => ({
      focusDeck: { ja: [], ai: [] },
      promptVersion: 'v3',
      setFocusDeck: (course, ids) => set((s) => ({ focusDeck: { ...s.focusDeck, [course]: [...new Set(ids)].slice(0, FOCUS_DECK_MAX) } })),
      setPromptVersion: (promptVersion) => set({ promptVersion }),
    }),
    {
      name: 'oatosama-agent-v1',
      merge: (p, cur) => {
        const q = (p ?? {}) as Partial<AgentState>
        return { ...cur, ...q, focusDeck: { ...cur.focusDeck, ...(q.focusDeck ?? {}) } }
      },
    },
  ),
)

/**
 * Link that starts a Play run with these cards seeded into the starting deck (GamePage reads ?focus=).
 * Without ?focus=, GamePage falls back to the saved focus deck and clears it once a run starts.
 */
export const playLink = (course: CourseId, ids: string[]) => `/play/${course}${ids.length ? `?focus=${encodeURIComponent(ids.join(','))}` : ''}`
