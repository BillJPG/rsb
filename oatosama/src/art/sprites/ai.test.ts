import { describe, expect, it } from 'vitest'
import { aiDeck } from '../../content/ai'
import { validateSprite } from '../pixel'
import { aiSprites } from './ai'
import { getEnemySprite, aiFallbackEnemy } from './index'

describe('AI enemy sprites', () => {
  it('every aiDeck enemy id has its own authored sprite', () => {
    for (const e of aiDeck.enemies) {
      expect(aiSprites[e.id], e.id).toBeDefined()
      expect(getEnemySprite(e.id, 'ai')).not.toBe(aiFallbackEnemy)
    }
  })
  it('has no sprites for unknown ids', () => {
    const ids = new Set(aiDeck.enemies.map((e) => e.id))
    for (const id of Object.keys(aiSprites)) expect(ids.has(id), id).toBe(true)
  })
  it('rows are valid, sizes follow the rules, and each has a 2-frame idle', () => {
    for (const e of aiDeck.enemies) {
      const s = aiSprites[e.id]
      expect(() => validateSprite(s, e.id)).not.toThrow()
      const size = e.boss ? 48 : 32
      expect([s.w, s.h], e.id).toEqual([size, size])
      expect(s.frames?.length, e.id).toBe(2)
      expect(s.frames?.[0]).toEqual(s.rows)
      expect(s.frames?.[1]).not.toEqual(s.rows)
      // not empty, and uses the ink outline
      const opaque = s.rows.join('').replace(/\./g, '')
      expect(opaque.length, e.id).toBeGreaterThan(s.w * s.h * 0.2)
      expect(opaque.includes('k'), e.id).toBe(true)
    }
  })
})
