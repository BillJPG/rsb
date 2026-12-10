// Sprite registry: the one place game/tutor/home code asks for art.
import type { CardKind, CourseId } from '../../types'
import type { Sprite } from '../pixel'
import { aiSprites } from './ai'
import { jaSprites } from './ja'
import { tutorialSprites } from './tutorial'
import {
  aiFallbackEnemy,
  aiPlayerSprite,
  cardIcons,
  jaFallbackEnemy,
  jaPlayerSprite,
  mascotSprite,
} from './common'

export * from './common'
export * from './ui'
export { aiSprites, jaSprites, tutorialSprites }

/** Enemy sprite by Enemy.id; falls back to the course's generic enemy when none is authored yet. */
export function getEnemySprite(enemyId: string, course: CourseId): Sprite {
  const own = course === 'ja' ? jaSprites[enemyId] : aiSprites[enemyId]
  return own ?? tutorialSprites[enemyId] ?? jaSprites[enemyId] ?? aiSprites[enemyId] ?? (course === 'ja' ? jaFallbackEnemy : aiFallbackEnemy)
}

export function getPlayerSprite(course: CourseId): Sprite {
  return course === 'ja' ? jaPlayerSprite : aiPlayerSprite
}

export function getCardIcon(kind: CardKind): Sprite {
  return cardIcons[kind]
}

export { mascotSprite }
