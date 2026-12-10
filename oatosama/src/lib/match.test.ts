import { describe, expect, it } from 'vitest'
import { editDistance, matches, normalize } from './match'

describe('normalize', () => {
  it('folds katakana to hiragana, trims, lowercases, strips punctuation and 〜', () => {
    expect(normalize(' カタカナ ')).toBe('かたかな')
    expect(normalize('〜わけにはいかない。')).toBe('わけにはいかない')
    expect(normalize('~ようにする')).toBe('ようにする')
    expect(normalize('Breadth-First  Search!')).toBe('breadthfirstsearch')
  })
  it('applies NFKC (full-width latin, half-width kana)', () => {
    expect(normalize('ＢＦＳ')).toBe('bfs')
    expect(normalize('ｶﾀｶﾅ')).toBe('かたかな')
  })
  it('keeps the long vowel mark', () => {
    expect(normalize('コーヒー')).toBe('こーひー')
  })
})

describe('matches', () => {
  it('accepts kana regardless of script', () => {
    expect(matches('けいご', ['ケイゴ'])).toBe(true)
    expect(matches('ケイゴ', ['けいご'])).toBe(true)
  })
  it('accepts kanji answers exactly', () => {
    expect(matches('敬語', ['けいご', '敬語'])).toBe(true)
    expect(matches('敬語', ['けいご'])).toBe(false)
  })
  it('accepts grammar with or without the wave dash', () => {
    expect(matches('わけにはいかない', ['〜わけにはいかない'])).toBe(true)
  })
  it('rejects empty and wrong inputs', () => {
    expect(matches('', ['a'])).toBe(false)
    expect(matches('   ', ['a'])).toBe(false)
    expect(matches('dfs', ['bfs'])).toBe(false) // short input: no typo tolerance
  })
  it('tolerates one edit on inputs of 5+ chars only', () => {
    expect(matches('dropuot', ['dropout'])).toBe(false) // transposition = 2 edits
    expect(matches('dropot', ['dropout'])).toBe(true)
    expect(matches('ようにすう', ['ようにする'])).toBe(true)
    expect(matches('けいこ', ['けいご'])).toBe(false) // 3 chars
  })
})

describe('editDistance', () => {
  it('computes Levenshtein distance', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3)
    expect(editDistance('', 'abc')).toBe(3)
    expect(editDistance('あいう', 'あいう')).toBe(0)
    expect(editDistance('あいう', 'あう')).toBe(1)
  })
})
