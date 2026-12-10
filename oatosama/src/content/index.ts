import type { CourseId, Deck } from '../types'
import { jaDeck } from './ja'
import { aiDeck } from './ai'

export const decks: Record<CourseId, Deck> = { ja: jaDeck, ai: aiDeck }
export const allCards = [...jaDeck.cards, ...aiDeck.cards]
export const cardById = (id: string) => allCards.find((c) => c.id === id)
