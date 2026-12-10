import type { CourseId, Deck } from '../types'
import { jaDeck, jaFunctionGlossary } from './ja'
import { aiDeck, aiProblemGlossary } from './ai'

export const decks: Record<CourseId, Deck> = { ja: jaDeck, ai: aiDeck }
export const allCards = [...jaDeck.cards, ...aiDeck.cards]
export const cardById = (id: string) => allCards.find((c) => c.id === id)

/** Plain-English meaning of every tag used by cards and enemies (for hints, tutor and graph). */
export const tagGlossary: Record<string, string> = { ...jaFunctionGlossary, ...aiProblemGlossary }
