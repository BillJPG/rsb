import { describe, expect, it } from 'vitest'
import { jaDeck } from '../../content/ja'
import { STD } from '../chars'
import { PAL } from '../palette'
import { validateSprite, spriteFrames } from '../pixel'
import { getEnemySprite, jaFallbackEnemy } from './index'
import { jaSprites } from './ja'

const palHex = new Set<string>(Object.values(PAL))

describe('Japanese enemy sprites', () => {
  it('every jaDeck enemy has its own authored sprite (no fallback)', () => {
    for (const e of jaDeck.enemies) {
      expect(jaSprites[e.id], e.id).toBeDefined()
      expect(getEnemySprite(e.id, 'ja')).not.toBe(jaFallbackEnemy)
    }
  })

  it('has no sprites for unknown enemy ids', () => {
    const ids = new Set(jaDeck.enemies.map((e) => e.id))
    for (const id of Object.keys(jaSprites)) expect(ids.has(id), id).toBe(true)
  })

  it('uses 32x32 for enemies and 48x48 for bosses', () => {
    for (const e of jaDeck.enemies) {
      const s = jaSprites[e.id]
      const size = e.boss ? 48 : 32
      expect([s.w, s.h], e.id).toEqual([size, size])
    }
  })

  it('rows match w/h in every frame and use only palette keys', () => {
    for (const [id, s] of Object.entries(jaSprites)) {
      expect(() => validateSprite(s, id)).not.toThrow()
      for (const [k, v] of Object.entries(s.palette)) {
        expect(k in STD, `${id}: key ${k}`).toBe(true)
        expect(palHex.has(v), `${id}: colour ${v}`).toBe(true)
      }
      for (const rows of spriteFrames(s)) {
        expect(rows).toHaveLength(s.h)
        for (const r of rows) {
          expect(r).toHaveLength(s.w)
          for (const ch of r) expect(ch === '.' || ch in s.palette, `${id}: '${ch}'`).toBe(true)
        }
      }
    }
  })

  it('has a 2-frame idle whose first frame equals rows and a solid silhouette', () => {
    for (const [id, s] of Object.entries(jaSprites)) {
      expect(s.frames, id).toHaveLength(2)
      expect(s.frames![0], id).toEqual(s.rows)
      expect(s.frames![1], id).not.toEqual(s.rows)
      const opaque = spriteFrames(s).flat().join('').replace(/\./g, '').length
      expect(opaque, id).toBeGreaterThan(s.w * s.h * 0.2) // a solid silhouette, not a scribble
    }
  })
})
