import { describe, expect, it } from 'vitest'
import { buildSystemPromptFrom } from '../prompt'
import { cardById } from '../../content'
import type { Card } from '../../types'

describe('buildSystemPromptFrom', () => {
  const weak = [cardById('ja-n3-noni')].filter((c): c is Card => !!c)
  it('personalises the Japanese prompt with weak cards, level, name and runs', () => {
    const p = buildSystemPromptFrom({
      course: 'ja',
      jlptLevel: 'N2',
      playerName: 'Mew',
      weak,
      runs: [{ course: 'ja', won: false, floor: 3, at: 0, weakCards: ['ja-n3-noni'] }],
    })
    expect(p).toContain('JLPT N2')
    expect(p).toContain('Mew')
    expect(p).toContain('〜のに')
    expect(p).toContain(weak[0].rule.text)
    expect(p).toContain('lost on floor 3')
    expect(p).toMatch(/120 words/)
  })
  it('handles the AI course with no weak cards', () => {
    const p = buildSystemPromptFrom({ course: 'ai', jlptLevel: 'N3', playerName: 'A', weak: [], runs: [] })
    expect(p).toContain('Foundations of AI')
    expect(p).toContain('intuition')
    expect(p).not.toContain('JLPT')
    expect(p).toContain('no recorded weak cards')
  })
})
