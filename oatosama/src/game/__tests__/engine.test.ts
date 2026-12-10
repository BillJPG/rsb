import { describe, expect, it } from 'vitest'
import type { Card, Enemy } from '../../types'
import { decks } from '../../content'
import { sampleDecks } from '../sampleDeck'
import {
  buildContent,
  canPlay,
  cardOf,
  chooseReward,
  COMBO_BONUS,
  currentIntent,
  endTurn,
  enemyOf,
  incantation,
  maskAnswer,
  playCard,
  resolveCard,
  startRun,
  type Content,
  type GameState,
} from '../engine'

const ja = buildContent('ja', sampleDecks.ja, 'N3')
const ai = buildContent('ai', decks.ai)

const mkCard = (p: Partial<Card>): Card => ({
  id: 'ja-x',
  course: 'ja',
  kind: 'attack',
  name: 'X',
  answers: ['x'],
  meaning: 'x',
  cost: 1,
  power: 10,
  tags: [],
  rule: { text: 'r', source: 's' },
  ...p,
})
const enemy: Enemy = {
  id: 'e',
  course: 'ja',
  name: 'Elder',
  hp: 50,
  weakTo: ['keigo'],
  resist: ['slang'],
  intents: [{ kind: 'attack', value: 8, label: 'Polite request', demand: 'apology' }],
  rule: { text: 'Elders expect keigo.', source: 'test' },
  art: '👴',
}

/** A scripted player: casts correctly (or wrongly every `wrongEvery`th time), greedily by predicted value. */
function autoplay(content: Content, seed: number, wrongEvery = 0, maxSteps = 2000): GameState {
  let s = startRun(content, { seed })
  let n = 0
  for (let step = 0; step < maxSteps && (s.phase === 'fight' || s.phase === 'reward'); step++) {
    if (s.phase === 'reward') {
      s = chooseReward(content, s, s.rewards[0]?.cardId ?? null)
      continue
    }
    const def = enemyOf(content, s.enemy.id)
    const intent = currentIntent(content, s)
    const playable = s.hand.filter((h) => canPlay(content, s, h.uid))
    if (!playable.length) {
      s = endTurn(content, s)
      continue
    }
    const score = (uid: string) => {
      const c = cardOf(content, s.hand.find((h) => h.uid === uid)!.cardId)
      const r = resolveCard(c, def, intent, [], 2000)
      const blockValue = intent.kind === 'attack' ? Math.min(r.block, intent.value + s.enemy.strength - s.player.block) : 0
      return (r.damage + Math.max(0, blockValue)) / Math.max(1, c.cost)
    }
    const best = playable.sort((a, b) => score(b.uid) - score(a.uid))[0]
    const card = cardOf(content, best.cardId)
    n++
    const input = wrongEvery && n % wrongEvery === 0 ? 'zzzzzz' : card.answers[0]
    s = playCard(content, s, best.uid, input, 2000)
  }
  return s
}

describe('engine determinism', () => {
  it('same seed + same actions => identical state', () => {
    const a = autoplay(ai, 42, 3)
    const b = autoplay(ai, 42, 3)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
  it('different seeds give different opening hands', () => {
    const hands = new Set([1, 2, 3, 4, 5].map((seed) => startRun(ai, { seed }).hand.map((h) => h.cardId).join()))
    expect(hands.size).toBeGreaterThan(1)
  })
  it('starts with hand 5, energy 3 and a 5-stage route ending in a boss', () => {
    const s = startRun(ja, { seed: 7 })
    expect(s.hand).toHaveLength(5)
    expect(s.player.energy).toBe(3)
    expect(s.route).toHaveLength(5)
    expect(enemyOf(ja, s.route[4]).boss).toBe(true)
  })
  it('focus cards are seeded into the starting deck', () => {
    const s = startRun(ja, { seed: 1, focus: ['ja-g-sasete', 'ja-v-nedan', 'not-a-card'] })
    const ids = s.deck.map((d) => d.cardId)
    expect(ids).toContain('ja-g-sasete')
    expect(ids).toContain('ja-v-nedan')
    expect(s.focus).toEqual(['ja-g-sasete', 'ja-v-nedan'])
  })
})

describe('damage rules', () => {
  it('weakness doubles, resist halves', () => {
    expect(resolveCard(mkCard({ tags: ['keigo'] }), enemy, undefined, [], 9999).damage).toBe(20)
    expect(resolveCard(mkCard({ tags: ['slang'] }), enemy, undefined, [], 9999).damage).toBe(5)
    expect(resolveCard(mkCard({ tags: [] }), enemy, undefined, [], 9999).damage).toBe(10)
  })
  it('explains the weakness with the enemy rule', () => {
    const r = resolveCard(mkCard({ tags: ['keigo'] }), enemy, undefined, [], 9999)
    expect(r.reasons[0].label).toMatch(/Weak/)
    expect(r.reasons[0].why).toMatch(/Elders expect keigo/)
  })
  it('answering the intent demand adds +50%, quick cast ×1.25', () => {
    const intent = enemy.intents[0]
    expect(resolveCard(mkCard({ tags: ['apology'] }), enemy, intent, [], 9999).damage).toBe(15)
    expect(resolveCard(mkCard({ tags: ['apology'] }), enemy, intent, [], 1000).damage).toBe(19) // 10*1.5*1.25=18.75
  })
  it('guard cards give block instead of damage', () => {
    const r = resolveCard(mkCard({ kind: 'guard', tags: ['keigo'] }), enemy, undefined, [], 9999)
    expect(r.damage).toBe(0)
    expect(r.block).toBe(20) // a guard that fits the weakness holds twice as well
    expect(r.weakHit).toEqual(['keigo'])
    expect(resolveCard(mkCard({ kind: 'guard', tags: [] }), enemy, undefined, [], 9999).block).toBe(10)
  })
  it('prints the enemy rule text at most once per cast', () => {
    const r = resolveCard(mkCard({ tags: ['keigo', 'slang'] }), enemy, undefined, [], 9999)
    expect(r.reasons.filter((x) => x.why.includes(enemy.rule.text))).toHaveLength(1)
  })
  it('every enemy weakness can be hit by some card of its course/level', () => {
    for (const c of [buildContent('ja', decks.ja, 'N3'), buildContent('ja', decks.ja, 'N2'), ai]) {
      for (const e of c.enemies) for (const t of e.weakTo) expect(c.cards.some((k) => k.tags.includes(t)), `${e.id} weak to ${t}`).toBe(true)
    }
  })
  it('vocab then grammar in the same turn builds a sentence (+3)', () => {
    const vocab = mkCard({ id: 'ja-v', tags: ['vocab'] })
    const grammar = mkCard({ id: 'ja-g', kind: 'combo', tags: ['grammar'] })
    expect(resolveCard(grammar, enemy, undefined, [vocab], 9999).damage).toBe(10 + COMBO_BONUS)
    expect(resolveCard(grammar, enemy, undefined, [], 9999).damage).toBe(10)
    // order matters: grammar then vocab is not a sentence
    expect(resolveCard(vocab, enemy, undefined, [grammar], 9999).damage).toBe(10)
  })
  it('detects grammar by 〜 pattern name even without tags', () => {
    const vocab = mkCard({ id: 'ja-a', name: '締め切り', tags: ['business'] })
    const grammar = mkCard({ id: 'ja-b', name: '〜わけにはいかない', kind: 'attack', tags: ['obligation'] })
    const r = resolveCard(grammar, enemy, undefined, [vocab], 9999)
    expect(r.damage).toBe(10 + COMBO_BONUS)
    expect(r.reasons.at(-1)!.why).toMatch(/sentence/)
  })
})

describe('casting', () => {
  it('correct cast damages the enemy; wrong cast fizzles but spends energy', () => {
    const s0 = startRun(ja, { seed: 3 })
    const h = s0.hand.find((x) => cardOf(ja, x.cardId).kind !== 'guard') ?? s0.hand[0]
    const card = cardOf(ja, h.cardId)
    const ok = playCard(ja, s0, h.uid, card.reading ?? card.answers[0], 1000)
    expect(ok.player.energy).toBe(3 - card.cost)
    expect(ok.casts[card.id]).toEqual({ correct: 1, wrong: 0 })
    if (card.kind !== 'guard') expect(ok.enemy.hp).toBeLessThan(s0.enemy.hp)
    const bad = playCard(ja, s0, h.uid, 'まちがい', 1000)
    expect(bad.player.energy).toBe(3 - card.cost)
    expect(bad.enemy.hp).toBe(s0.enemy.hp)
    expect(bad.casts[card.id]).toEqual({ correct: 0, wrong: 1 })
    expect(bad.focus).toContain(card.id)
    expect(bad.log.at(-1)!.type).toBe('fizzle')
    // original state untouched (pure)
    expect(s0.hand).toHaveLength(5)
  })
  it('end turn: enemy acts, new hand of 5, energy refilled', () => {
    const s0 = startRun(ai, { seed: 9 })
    const s1 = endTurn(ai, s0)
    expect(s1.turn).toBe(2)
    expect(s1.hand).toHaveLength(5)
    expect(s1.player.energy).toBe(3)
    expect(s1.enemy.intentIndex).toBe(1)
  })
})

describe('balance (informed play beats sloppy play)', () => {
  for (const [name, content] of [['ai', ai], ['ja-sample', ja]] as const) {
    it(`${name}: perfect recall goes further / ends healthier than 50% recall`, () => {
      let good = 0
      let bad = 0
      let wins = 0
      for (let seed = 1; seed <= 20; seed++) {
        const g = autoplay(content, seed)
        good += g.fightsWon * 100 + g.player.hp
        if (g.phase === 'won') wins++
        const b = autoplay(content, seed, 2)
        bad += b.fightsWon * 100 + b.player.hp
      }
      expect(good).toBeGreaterThan(bad)
      expect(wins).toBeGreaterThan(5)
    })
  }
})

describe('casting is recall, not copy-typing', () => {
  const all = [...decks.ja.cards, ...decks.ai.cards]
  it('the cast prompt and the card face never contain the answer', () => {
    for (const c of all) {
      const { line, gloss } = incantation(c)
      const shown = `${line ?? ''} ${gloss} ${maskAnswer(c, c.meaning)}`.toLowerCase()
      for (const a of [...c.answers, c.reading ?? '', c.name]) {
        const x = a.trim().toLowerCase()
        if (x.length < 3) continue
        const hit = /^[\x20-\x7e]+$/.test(x) ? new RegExp(`\\b${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(shown) : shown.includes(x)
        expect(hit, `${c.id} shows "${a}"`).toBe(false)
      }
    }
  })
  it('most Japanese cards get a gapped sentence to complete', () => {
    const ja = decks.ja.cards
    expect(ja.filter((c) => incantation(c).line).length / ja.length).toBeGreaterThan(0.75)
    expect(incantation(cardOf(buildContent('ja', decks.ja, 'N3'), 'ja-n3-rashii')).line).toBe('山田さんは来月結婚する＿＿＿。')
  })
  it('every card has a gappable example sentence (the cast bar never falls back to the masked meaning)', () => {
    for (const c of all) {
      expect(c.example, `${c.id} has no example`).toBeTruthy()
      const { line } = incantation(c)
      expect(line, `${c.id}: example "${c.example}" does not contain an answer to gap`).toBeTruthy()
      expect(line!).toContain('＿＿＿')
      // something besides the blank is left to read
      expect(line!.replace(/＿＿＿/g, '').replace(/[\s\p{P}]/gu, '').length, `${c.id} gap leaves no context`).toBeGreaterThan(3)
    }
  })
  it('fizzle text speaks in game terms', () => {
    const s0 = startRun(ai, { seed: 3 })
    const bad = playCard(ai, s0, s0.hand[0].uid, 'zzzz', 9000)
    expect(bad.log.at(-1)!.reasons[0].why).toMatch(/^The spell needed/)
  })
})
