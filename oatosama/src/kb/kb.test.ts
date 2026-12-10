import { describe, expect, it } from 'vitest'
import type { KnowledgeNode } from '../types'
import { decks } from '../content'
import { jaFunctionGlossary } from '../content/ja'
import { aiProblemGlossary } from '../content/ai'
import {
  buildCoreDocs,
  createIndex,
  kbStats,
  notesToDocs,
  search,
  stem,
  tokenize,
} from './index'

const docs = buildCoreDocs()
const index = createIndex(docs)
const ids = (q: string, opts?: Parameters<typeof search>[2]) => search(index, q, opts).map((h) => h.id)

const note = (over: Partial<KnowledgeNode>): KnowledgeNode => ({
  id: 'n1',
  title: 'My mnemonic',
  kind: 'note',
  body: '',
  links: [],
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

describe('tokenize', () => {
  it('uses bigrams for Japanese (no spaces needed) and words for English', () => {
    expect(tokenize('らしい')).toEqual(['らし', 'しい'])
    expect(tokenize('ラシイ')).toEqual(['らし', 'しい']) // katakana folded to hiragana
    expect(tokenize('The Dropout layers')).toEqual(['dropout', 'layer'])
    expect(tokenize('雷が鳴った')).toContain('雷')
    expect(tokenize('A* search')).toEqual(['astar', 'search'])
  })
  it('stems English consistently', () => {
    expect(stem('overfitting')).toBe('overfit')
    expect(stem('regularisation')).toBe(stem('regularization'))
    expect(stem('gradients')).toBe('gradient')
  })
})

describe('buildCoreDocs', () => {
  it('has one doc per card, glossary tag and enemy, plus guides', () => {
    const s = kbStats(docs)
    const cards = decks.ja.cards.length + decks.ai.cards.length
    const enemies = decks.ja.enemies.length + decks.ai.enemies.length
    const glossary = Object.keys(jaFunctionGlossary).length + Object.keys(aiProblemGlossary).length
    expect(cards).toBe(117)
    expect(s.byKind.card).toBe(cards)
    expect(s.byKind.enemy).toBe(enemies)
    // glossary kind = one doc per tag + a few AI concept notes (id concept:ai:…)
    const concepts = docs.filter((d) => d.id.startsWith('concept:')).length
    expect(concepts).toBeGreaterThanOrEqual(3)
    expect(s.byKind.glossary).toBe(glossary + concepts)
    expect(s.byKind.guide).toBeGreaterThanOrEqual(4)
    expect(s.total).toBe(cards + enemies + glossary + concepts + s.byKind.guide)
    expect(s.byCourse.any).toBe(s.byKind.guide)
    expect(s.sources).toContain('Oatosama app guide')
    expect(s.sources.some((x) => x.includes('Makino & Tsutsui'))).toBe(true)
  })
  it('has deterministic, unique ids and cites a source on every doc', () => {
    expect(buildCoreDocs().map((d) => d.id)).toEqual(docs.map((d) => d.id))
    expect(new Set(docs.map((d) => d.id)).size).toBe(docs.length)
    for (const d of docs) expect(d.source.length).toBeGreaterThan(0)
  })
})

describe('search ranking', () => {
  it('exact Japanese pattern ranks its card first', () => {
    expect(ids('わけにはいかない')[0]).toBe('card:ja-n3-wake-ni-wa-ikanai')
    expect(ids('〜ざるを得ない')[0]).toBe('card:ja-n2-zaru-o-enai')
  })
  it('romaji of a pattern finds the card', () => {
    expect(ids('wake ni wa ikanai')[0]).toBe('card:ja-n3-wake-ni-wa-ikanai')
  })
  it('katakana input matches hiragana text', () => {
    expect(ids('ワケニハイカナイ')[0]).toBe('card:ja-n3-wake-ni-wa-ikanai')
  })
  it('exact English technique ranks its card first', () => {
    expect(ids('dropout')[0]).toBe('card:ai-dropout')
    expect(ids('Adam')[0]).toBe('card:ai-adam')
  })
  it('overfitting regularization -> Overfit Slime and a regulariser in the top 4', () => {
    const top = ids('overfitting regularization', { k: 4 })
    expect(top).toContain('enemy:ai-enemy-overfit-slime')
    expect(top.some((id) => id === 'card:ai-weight-decay' || id === 'card:ai-dropout')).toBe(true)
  })
  it('hearsay vs conjecture -> the hearsay/conjecture patterns', () => {
    const top = ids('hearsay vs conjecture', { k: 3 })
    expect(top).toEqual(expect.arrayContaining(['glossary:ja:hearsay', 'glossary:ja:conjecture']))
    const cards = ids('hearsay vs conjecture', { k: 6, kinds: ['card'] })
    expect(cards.some((id) => id === 'card:ja-n3-sou-da-hearsay' || id === 'card:ja-n3-rashii')).toBe(true)
    expect(cards.some((id) => id === 'card:ja-n3-you-da' || id === 'card:ja-n3-hazu-da' || id === 'card:ja-n3-ni-chigai-nai')).toBe(true)
  })
  it('Japanese question about two patterns returns both', () => {
    const top = ids('そうだ らしい 違い', { k: 3 })
    expect(top).toEqual(expect.arrayContaining(['card:ja-n3-sou-da-hearsay', 'card:ja-n3-rashii']))
  })
  it('single-kanji vocab is found', () => {
    expect(ids('雷')[0]).toBe('card:ja-n3-kaminari')
  })
  it('a symptom finds its enemy and fix', () => {
    const top = ids('vanishing gradients in a deep network', { k: 4 })
    expect(top).toContain('enemy:ai-enemy-vanishing-wraith')
    expect(top).toContain('card:ai-residual')
  })
  it('app questions hit the guide docs', () => {
    expect(ids('how does the tutor cite sources')[0]).toBe('guide:tutor')
  })
  it('returns snippets containing the match', () => {
    const [hit] = search(index, 'dropout')
    expect(hit.snippet.toLowerCase()).toContain('dropout')
    expect(hit.snippet.length).toBeLessThanOrEqual(220)
  })
})

describe('search options', () => {
  it('empty or punctuation-only query -> []', () => {
    expect(search(index, '')).toEqual([])
    expect(search(index, '   ')).toEqual([])
    expect(search(index, '？！')).toEqual([])
  })
  it('course filter keeps that course plus course-neutral guides', () => {
    const ai = search(index, 'how does the tutor work regularization 雷', { course: 'ai', k: 50 })
    expect(ai.length).toBeGreaterThan(0)
    expect(ai.every((h) => h.course === 'ai' || h.course === 'any')).toBe(true)
    const ja = search(index, 'dropout', { course: 'ja' })
    expect(ja.some((h) => h.id === 'card:ai-dropout')).toBe(false)
  })
  it('kinds filter and k limit', () => {
    const hits = search(index, 'regularization', { kinds: ['card'], k: 2 })
    expect(hits).toHaveLength(2)
    expect(hits.every((h) => h.kind === 'card')).toBe(true)
  })
})

describe('notes', () => {
  it('turns notes into docs, skipping empty card nodes and stripping wikilinks', () => {
    const out = notesToDocs([
      note({ id: 'a', body: 'Remember [[Dropout]] with the **coin flip** trick', course: 'ai' }),
      note({ id: 'b', kind: 'card', cardId: 'ai-dropout', body: '' }),
      note({ id: 'c', body: '   ' }),
    ])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: 'note:a', kind: 'note', course: 'ai', source: 'Your Knowledge Map', ref: 'a' })
    expect(out[0].text).toBe('Remember Dropout with the coin flip trick')
  })
  it('one index over core docs + notes finds a note by its body and keeps core results', () => {
    const nodes = [note({ id: 'zz', title: 'Kitsune trick', body: 'The fox merchant pays in leaves that turn back into 葉っぱ at dawn.', course: 'ja' })]
    const idx = createIndex([...buildCoreDocs(), ...notesToDocs(nodes)])
    const hits = search(idx, 'fox merchant leaves', { course: 'ja', k: 4 })
    expect(hits[0].id).toBe('note:zz')
    expect(hits[0].source).toBe('Your Knowledge Map')
    expect(search(idx, 'わけにはいかない', { course: 'ja', k: 4 })[0].id).toBe('card:ja-n3-wake-ni-wa-ikanai')
    expect(search(idx, 'dropout', { course: 'ai', k: 2 })[0].id).toBe('card:ai-dropout')
    expect(search(idx, 'dropout', { course: 'ai', k: 2 })).toHaveLength(2)
  })
})
