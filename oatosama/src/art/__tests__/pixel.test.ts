import { describe, expect, it } from 'vitest'
import { paintSprite, spriteToDataUrl, validateSprite, SpriteError, type Sprite } from '../pixel'
import * as sprites from '../sprites'
import { getCardIcon, getEnemySprite, getPlayerSprite, mascotSprite, jaFallbackEnemy, aiFallbackEnemy } from '../sprites'
import { paintSceneDynamic, paintSceneStatic, SCENE_SIZE } from '../scenes'
import { PAL } from '../palette'

const ok: Sprite = { w: 3, h: 2, palette: { a: '#fff' }, rows: ['a.a', '.a.'] }

describe('sprite validation', () => {
  it('accepts a well-formed sprite', () => {
    expect(() => validateSprite(ok)).not.toThrow()
  })
  it('rejects wrong row count and row length', () => {
    expect(() => validateSprite({ ...ok, rows: ['a.a'] })).toThrow(SpriteError)
    expect(() => validateSprite({ ...ok, rows: ['a.a', '.a'] })).toThrow(/row 1/)
  })
  it('rejects chars missing from the palette and a palette that claims "."', () => {
    expect(() => validateSprite({ ...ok, rows: ['a.b', '.a.'] })).toThrow(/'b'/)
    expect(() => validateSprite({ ...ok, palette: { a: '#fff', '.': '#000' } })).toThrow(SpriteError)
  })
  it('validates every frame', () => {
    expect(() => validateSprite({ ...ok, frames: [ok.rows, ['a.a', 'aaaa']] })).toThrow(/frame 1/)
  })
  it('returns empty string without a DOM canvas', () => {
    expect(typeof spriteToDataUrl(ok)).toBe('string')
  })
})

describe('sprite registry', () => {
  const all = Object.entries(sprites).filter(([, v]) => v && typeof v === 'object' && 'rows' in (v as object)) as Array<[string, Sprite]>
  it('every shared sprite is valid', () => {
    expect(all.length).toBeGreaterThan(8)
    for (const [name, s] of all) expect(() => validateSprite(s, name)).not.toThrow()
  })
  it('authored sizes follow the rules', () => {
    expect([mascotSprite.w, mascotSprite.h]).toEqual([32, 32])
    expect([getPlayerSprite('ja').w, getPlayerSprite('ai').h]).toEqual([24, 24])
    for (const k of ['attack', 'guard', 'skill', 'combo'] as const) expect(getCardIcon(k).w).toBe(9)
  })
  it('falls back to a generic enemy per course', () => {
    expect(getEnemySprite('no-such-enemy', 'ja')).toBe(jaFallbackEnemy)
    expect(getEnemySprite('no-such-enemy', 'ai')).toBe(aiFallbackEnemy)
  })
  it('paintSprite merges runs and skips transparency', () => {
    const calls: Array<[string, number, number, number]> = []
    const surf = { fillStyle: '', fillRect(x: number, y: number, w: number) { calls.push([String(this.fillStyle), x, y, w]) } }
    paintSprite(surf, { w: 4, h: 1, palette: { a: '#111' }, rows: ['aa.a'] })
    expect(calls).toEqual([['#111', 0, 0, 2], ['#111', 3, 0, 1]])
  })
})

describe('scenes', () => {
  const palette = new Set<string>(Object.values(PAL))
  function record(course: 'ja' | 'ai', variant: 'battle' | 'portrait' | 'menu', t: number) {
    const { w, h } = SCENE_SIZE[variant]
    const px = new Array<string>(w * h).fill('')
    const surf = {
      fillStyle: '',
      fillRect(x: number, y: number, rw: number, rh: number) {
        for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) if (i >= 0 && j >= 0 && i < w && j < h) px[j * w + i] = String(this.fillStyle)
      },
    }
    paintSceneStatic(surf, course, variant, 3)
    paintSceneDynamic(surf, course, variant, t, 3)
    return px
  }
  for (const course of ['ja', 'ai'] as const)
    for (const variant of ['battle', 'portrait', 'menu'] as const)
      it(`${course}/${variant} covers every pixel with palette colours and is deterministic`, () => {
        const a = record(course, variant, 0)
        expect(a.every((c) => palette.has(c))).toBe(true)
        expect(record(course, variant, 0)).toEqual(a)
      })
})
