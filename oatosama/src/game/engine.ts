// Oatosama card-roguelite engine. Pure, deterministic TypeScript: no React, no DOM.
// Same content + seed + actions => same state (see __tests__/engine.test.ts).
import type { Card, CourseId, Deck, Enemy, EnemyIntent, JlptLevel } from '../types'
import { matches } from '../lib/match'
import { sampleDecks } from './sampleDeck'

// ---------------------------------------------------------------- tuning
export const HAND_SIZE = 5
export const MAX_ENERGY = 3
export const PLAYER_HP = 60
export const START_DECK_SIZE = 10
export const CRIT_MS = 4000
export const CRIT_MULT = 1.25
export const WEAK_MULT = 2
export const RESIST_MULT = 0.5
export const DEMAND_MULT = 1.5
export const COMBO_BONUS = 3
export const HEAL_AFTER_FIGHT = 10
/** Stage plan: floors 1–2 have two normal fights each, floor 3 is the boss. */
export const STAGES: { floor: number; encounter: number; boss: boolean; hpScale: number; atkScale: number }[] = [
  { floor: 1, encounter: 1, boss: false, hpScale: 0.9, atkScale: 1.1 },
  { floor: 1, encounter: 2, boss: false, hpScale: 1, atkScale: 1.3 },
  { floor: 2, encounter: 1, boss: false, hpScale: 1.15, atkScale: 1.5 },
  { floor: 2, encounter: 2, boss: false, hpScale: 1.25, atkScale: 1.7 },
  { floor: 3, encounter: 1, boss: true, hpScale: 1, atkScale: 1.5 },
]

// ---------------------------------------------------------------- types
export interface Content {
  course: CourseId
  cards: Card[]
  enemies: Enemy[]
  sample: boolean // true when the fallback sample deck is in use
}

export interface CardInst {
  uid: string
  cardId: string
}

export interface EnemyState {
  id: string
  hp: number
  maxHp: number
  block: number
  strength: number
  intentIndex: number
  /** Weak / resist tags the player has discovered by hitting them. */
  revealed: string[]
}

export interface Reason {
  label: string // short, shown big: "Weak! ×2"
  why: string // the rule in a sentence (the learning moment)
  tone: 'good' | 'bad' | 'info'
}

export type EventType = 'cast' | 'fizzle' | 'enemy' | 'fight-won' | 'run-won' | 'run-lost' | 'reshuffle' | 'turn' | 'fight-start'

export interface GameEvent {
  seq: number
  type: EventType
  text: string
  cardId?: string
  damage?: number
  block?: number
  reasons: Reason[]
  answer?: string
  reading?: string
  crit?: boolean
}

export interface RewardOffer {
  cardId: string
  why: 'focus' | 'counter' | 'random'
}

export type Phase = 'fight' | 'reward' | 'won' | 'lost'

export interface GameState {
  course: CourseId
  seed: number
  rng: number
  phase: Phase
  stage: number // index into STAGES
  floor: number
  encounter: number
  turn: number
  fightsWon: number
  player: { hp: number; maxHp: number; block: number; energy: number; maxEnergy: number }
  deck: CardInst[]
  draw: CardInst[]
  hand: CardInst[]
  discard: CardInst[]
  nextUid: number
  route: string[] // enemy id per stage
  enemy: EnemyState
  playedThisTurn: string[] // card ids resolved this turn (for combos)
  demandMet: boolean // the current intent's demand was answered this turn
  rewards: RewardOffer[]
  focus: string[] // card ids to bias rewards toward (failed casts + tutor focus)
  casts: Record<string, { correct: number; wrong: number }>
  log: GameEvent[]
  seq: number
}

export interface StartOptions {
  seed: number
  focus?: string[] // seeded into the starting deck (e.g. from the AI tutor)
  weak?: string[] // historically weak card ids: bias rewards toward them
}

// ---------------------------------------------------------------- rng (mulberry32, state kept in GameState)
function nextRandom(s: GameState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
function shuffle<T>(s: GameState, arr: T[]): T[] {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(s) * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
function weightedPick<T>(s: GameState, items: { item: T; w: number }[], n: number): T[] {
  const pool = items.filter((x) => x.w > 0)
  const out: T[] = []
  while (out.length < n && pool.length) {
    const total = pool.reduce((t, x) => t + x.w, 0)
    let r = nextRandom(s) * total
    let i = 0
    for (; i < pool.length - 1; i++) {
      r -= pool[i].w
      if (r < 0) break
    }
    out.push(pool[i].item)
    pool.splice(i, 1)
  }
  return out
}

// ---------------------------------------------------------------- content
/** Build the playable content for a course, filtering 'ja' by JLPT level; falls back to the sample deck. */
export function buildContent(course: CourseId, deck: Deck | undefined, level: JlptLevel = 'N3'): Content {
  const real = deck && deck.cards.length >= 5 && deck.enemies.length > 0
  const src = real ? deck! : sampleDecks[course]
  let cards = src.cards.filter((c) => c.course === course)
  let enemies = src.enemies.filter((e) => e.course === course)
  if (course === 'ja') {
    const lc = cards.filter((c) => !c.level || c.level === level)
    if (lc.length >= 8) cards = lc
    const le = enemies.filter((e) => !e.level || e.level === level)
    if (le.some((e) => !e.boss) && le.length >= 2) enemies = le
  }
  return { course, cards, enemies, sample: !real }
}

export function cardOf(content: Content, id: string): Card {
  const c = content.cards.find((x) => x.id === id)
  if (!c) throw new Error('unknown card ' + id)
  return c
}
export function enemyOf(content: Content, id: string): Enemy {
  const e = content.enemies.find((x) => x.id === id)
  if (!e) throw new Error('unknown enemy ' + id)
  return e
}
/** The number an intent will actually apply this turn (stage scaling + enemy strength, before interruption). */
export function intentValue(s: GameState, intent: EnemyIntent): number {
  const scale = STAGES[s.stage]?.atkScale ?? 1
  return intent.kind === 'attack' ? Math.round(intent.value * scale) + s.enemy.strength : Math.round(intent.value * (intent.kind === 'guard' ? scale : 1))
}
export function currentIntent(content: Content, s: GameState): EnemyIntent {
  const e = enemyOf(content, s.enemy.id)
  return e.intents[s.enemy.intentIndex % e.intents.length]
}
/** All strings accepted when casting a card: its answers, its reading and its face name. */
export function acceptedAnswers(card: Card): string[] {
  return [...card.answers, ...(card.reading ? [card.reading] : []), card.name]
}

const BLANK = '＿＿＿'
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isLatin = (x: string) => /^[\x20-\x7e]+$/.test(x)
/** Strings that would give a card's cast away if shown: answers, reading and face name (without 〜 / brackets). */
function giveaways(card: Card): string[] {
  const xs = [...card.answers, card.reading ?? '', card.name, card.name.replace(/[〜～~]/g, ''), card.name.replace(/\s*[(（].*?[)）]\s*/g, '').replace(/[〜～~]/g, '')]
  return [...new Set(xs.map((x) => x.trim()).filter((x) => (isLatin(x) ? x.length >= 2 : x.length >= 1)))].sort((a, b) => b.length - a.length)
}
const pattern = (g: string) => (isLatin(g) ? new RegExp(`\\b${escapeRe(g)}\\b`, 'gi') : new RegExp(escapeRe(g), 'g'))
/** Replace every give-away string in `text` with a blank (latin: whole words, case-insensitive). Safe to show while casting. */
export function maskAnswer(card: Card, text: string): string {
  let out = text
  for (const g of giveaways(card)) out = out.replace(pattern(g), BLANK)
  return out.replace(/＿＿＿(?:\s*＿＿＿)+/g, BLANK)
}

/**
 * What the cast bar shows instead of the card's name: the incantation to complete.
 * ja: the example sentence with the pattern/word blanked (+ its translation); ai: the example use with the
 * technique's name blanked. `line` is null when nothing could be blanked (then the gloss alone is the prompt).
 */
export function incantation(card: Card): { line: string | null; gloss: string } {
  const gloss = maskAnswer(card, card.meaning)
  if (!card.example) return { line: null, gloss }
  const [front, back] = card.example.split(/\s+—\s+/)
  let masked = maskAnswer(card, front)
  if (masked === front && card.course === 'ja') {
    // conjugated in the example (懐かしく, させていただきます): blank the longest shared stem instead
    outer: for (const g of giveaways(card).filter((x) => !isLatin(x))) {
      for (let k = g.length - 1; k >= Math.max(1, g.length - 3); k--) for (const from of [0, 1]) {
        const stem = g.slice(from, k)
        if ((/[一-鿿]/.test(stem) || stem.length >= 2) && front.includes(stem)) {
          masked = front.split(stem).join(BLANK)
          break outer
        }
      }
    }
  }
  if (masked === front) return { line: null, gloss: back ? `${gloss} · e.g. ${maskAnswer(card, back)}` : gloss }
  return { line: masked, gloss: back ? maskAnswer(card, back) : gloss }
}

/** Grammar pattern card (ja): tagged 'grammar', a combo card, or a 〜pattern name like 〜わけにはいかない. */
export const isGrammar = (c: Card) =>
  c.role ? c.role === 'grammar' : c.tags.includes('grammar') || (c.course === 'ja' && (c.kind === 'combo' || /[〜～~]/.test(c.name)))
/** Vocabulary card (ja): tagged 'vocab', or any ja card that is not a grammar pattern. */
export const isVocab = (c: Card) => (c.role ? c.role === 'vocab' : !isGrammar(c) && (c.tags.includes('vocab') || c.course === 'ja'))

// ---------------------------------------------------------------- helpers
function clone(s: GameState): GameState {
  return structuredClone(s)
}
function emit(s: GameState, e: Omit<GameEvent, 'seq'>) {
  s.seq += 1
  s.log.push({ ...e, seq: s.seq })
  if (s.log.length > 60) s.log.splice(0, s.log.length - 60)
}
function inst(s: GameState, cardId: string): CardInst {
  s.nextUid += 1
  return { uid: 'c' + s.nextUid, cardId }
}
function drawCards(s: GameState, n: number) {
  for (let i = 0; i < n; i++) {
    if (s.draw.length === 0) {
      if (s.discard.length === 0) return
      s.draw = shuffle(s, s.discard)
      s.discard = []
      emit(s, { type: 'reshuffle', text: 'Discard pile shuffled back into your draw pile', reasons: [] })
    }
    s.hand.push(s.draw.shift()!)
  }
}

function planRoute(s: GameState, content: Content): string[] {
  const normals = shuffle(s, content.enemies.filter((e) => !e.boss))
  const bosses = shuffle(s, content.enemies.filter((e) => e.boss))
  const route: string[] = []
  for (let i = 0; i < STAGES.length; i++) {
    if (STAGES[i].boss) {
      route.push((bosses[0] ?? normals[normals.length - 1] ?? content.enemies[0]).id)
    } else {
      const pool = normals.length ? normals : content.enemies
      route.push(pool[route.length % pool.length].id)
    }
  }
  return route
}

function startFight(s: GameState, content: Content) {
  const stage = STAGES[s.stage]
  const def = enemyOf(content, s.route[s.stage])
  const bossScale = stage.boss && !def.boss ? 1.8 : 1
  const hp = Math.max(10, Math.round(def.hp * stage.hpScale * bossScale))
  s.floor = stage.floor
  s.encounter = stage.encounter
  s.enemy = { id: def.id, hp, maxHp: hp, block: 0, strength: 0, intentIndex: 0, revealed: [] }
  s.phase = 'fight'
  s.turn = 1
  s.draw = shuffle(s, s.deck)
  s.hand = []
  s.discard = []
  s.player.block = 0
  s.player.energy = s.player.maxEnergy
  s.playedThisTurn = []
  s.demandMet = false
  s.rewards = []
  emit(s, { type: 'fight-start', text: `Floor ${s.floor}: ${def.name} appears!`, reasons: [] })
  drawCards(s, HAND_SIZE)
}

// ---------------------------------------------------------------- actions
export function startRun(content: Content, opts: StartOptions): GameState {
  const s: GameState = {
    course: content.course,
    seed: opts.seed,
    rng: opts.seed | 0,
    phase: 'fight',
    stage: 0,
    floor: 1,
    encounter: 1,
    turn: 1,
    fightsWon: 0,
    player: { hp: PLAYER_HP, maxHp: PLAYER_HP, block: 0, energy: MAX_ENERGY, maxEnergy: MAX_ENERGY },
    deck: [],
    draw: [],
    hand: [],
    discard: [],
    nextUid: 0,
    route: [],
    enemy: { id: '', hp: 0, maxHp: 0, block: 0, strength: 0, intentIndex: 0, revealed: [] },
    playedThisTurn: [],
    demandMet: false,
    rewards: [],
    focus: [],
    casts: {},
    log: [],
    seq: 0,
  }
  const ids = new Set(content.cards.map((c) => c.id))
  const focus = (opts.focus ?? []).filter((id) => ids.has(id))
  s.focus = [...new Set([...focus, ...(opts.weak ?? []).filter((id) => ids.has(id))])]

  // Starting deck: tutor focus cards first, then ~3 guards, then cheap attacks/combos/skills.
  const chosen: string[] = focus.slice(0, 5)
  const rest = shuffle(s, content.cards.filter((c) => !chosen.includes(c.id)))
  const cheap = (c: Card) => c.cost <= 2
  const guards = rest.filter((c) => c.kind === 'guard' && cheap(c))
  const offence = rest.filter((c) => c.kind !== 'guard' && cheap(c))
  for (const c of guards) if (chosen.filter((id) => cardOf(content, id).kind === 'guard').length < 3 && chosen.length < START_DECK_SIZE) chosen.push(c.id)
  for (const c of offence) if (chosen.length < START_DECK_SIZE) chosen.push(c.id)
  for (const c of rest) if (chosen.length < START_DECK_SIZE && !chosen.includes(c.id)) chosen.push(c.id)
  s.deck = chosen.map((id) => inst(s, id))

  s.route = planRoute(s, content)
  startFight(s, content)
  return s
}

export interface Resolution {
  damage: number
  block: number
  reasons: Reason[]
  mult: number
  crit: boolean
  demandMet: boolean
  weakHit: string[]
  resistHit: string[]
}

/** The rule core: how much a correctly cast card does against this enemy right now. */
export function resolveCard(card: Card, enemy: Enemy, intent: EnemyIntent | undefined, prevPlayed: Card[], castMs: number): Resolution {
  const reasons: Reason[] = []
  let mult = 1
  const isGuard = card.kind === 'guard'
  // The enemy's rule applies to every spell: on attacks it scales damage, on guards it scales block
  // (a guard that speaks to the enemy's weakness holds twice as well). Either way the tag is revealed.
  const weakHit = card.tags.filter((t) => enemy.weakTo.includes(t))
  const resistHit = card.tags.filter((t) => enemy.resist.includes(t))
  if (weakHit.length) {
    mult *= WEAK_MULT
    reasons.push({
      label: `Weak! ${weakHit[0]} ×${WEAK_MULT}${isGuard ? ' block' : ''}`,
      why: `${weakHit[0]} beats ${enemy.name}: ${enemy.rule.text}`,
      tone: 'good',
    })
  }
  if (resistHit.length) {
    mult *= RESIST_MULT
    // Short clause only: the full rule text is printed once at most (in the weakness reason, or here if no weakness).
    reasons.push({
      label: `Resisted ${resistHit[0]} ×${RESIST_MULT}`,
      why: weakHit.length ? `${enemy.name} shrugs off ${resistHit[0]}.` : `${enemy.name} shrugs off ${resistHit[0]}: ${enemy.rule.text}`,
      tone: 'bad',
    })
  }
  const demandMet = !!intent?.demand && card.tags.includes(intent.demand)
  if (demandMet) {
    mult *= DEMAND_MULT
    reasons.push({
      label: `Answers the demand +50%`,
      why: `${intent!.demand} is exactly what "${intent!.label}" calls for — its ${intent!.kind} is halved.`,
      tone: 'good',
    })
  }
  const crit = castMs < CRIT_MS
  if (crit) {
    mult *= CRIT_MULT
    reasons.push({ label: `Quick cast ×${CRIT_MULT}`, why: `Recalled in ${(castMs / 1000).toFixed(1)}s (under ${CRIT_MS / 1000}s).`, tone: 'good' })
  }
  let bonus = 0
  if (!isGuard) {
    if (card.course === 'ja' && isGrammar(card)) {
      const v = prevPlayed.find(isVocab)
      if (v) {
        bonus = COMBO_BONUS
        reasons.push({ label: `Sentence! +${COMBO_BONUS}`, why: `You built a sentence: ${v.name} + ${card.name}.`, tone: 'good' })
      }
    } else if (card.course !== 'ja' && card.kind === 'combo' && prevPlayed.length > 0) {
      bonus = COMBO_BONUS
      const p = prevPlayed[prevPlayed.length - 1]
      reasons.push({ label: `Chain +${COMBO_BONUS}`, why: `${card.name} builds on ${p.name} played this turn.`, tone: 'good' })
    }
  }
  const amount = Math.round(card.power * mult)
  return {
    damage: isGuard ? 0 : amount + bonus,
    block: isGuard ? amount : 0,
    reasons,
    mult,
    crit,
    demandMet,
    weakHit,
    resistHit,
  }
}

export function canPlay(content: Content, s: GameState, uid: string): boolean {
  if (s.phase !== 'fight') return false
  const h = s.hand.find((x) => x.uid === uid)
  return !!h && cardOf(content, h.cardId).cost <= s.player.energy
}

/** Cast a card from hand. castInput is what the player typed/said; castMs is how long recall took. */
export function playCard(content: Content, state: GameState, uid: string, castInput: string, castMs: number): GameState {
  if (!canPlay(content, state, uid)) return state
  const s = clone(state)
  const idx = s.hand.findIndex((x) => x.uid === uid)
  const [ci] = s.hand.splice(idx, 1)
  const card = cardOf(content, ci.cardId)
  s.player.energy -= card.cost
  s.discard.push(ci)
  const correct = matches(castInput, acceptedAnswers(card))
  const st = (s.casts[card.id] ??= { correct: 0, wrong: 0 })
  if (!correct) {
    st.wrong += 1
    if (!s.focus.includes(card.id)) s.focus.push(card.id)
    emit(s, {
      type: 'fizzle',
      cardId: card.id,
      text: `${card.name} fizzled`,
      answer: card.answers[0] ?? card.name,
      reading: card.reading,
      reasons: [{ label: 'Fizzled', why: `The spell needed "${card.answers[0] ?? card.name}"${card.reading && card.reading !== card.answers[0] ? ` (${card.reading})` : ''}: ${card.meaning}`, tone: 'bad' }],
    })
    return s
  }
  st.correct += 1
  const def = enemyOf(content, s.enemy.id)
  const prev = s.playedThisTurn.map((id) => cardOf(content, id))
  const r = resolveCard(card, def, currentIntent(content, s), prev, castMs)
  s.playedThisTurn.push(card.id)
  if (r.demandMet) s.demandMet = true
  for (const t of [...r.weakHit, ...r.resistHit]) if (!s.enemy.revealed.includes(t)) s.enemy.revealed.push(t)
  s.player.block += r.block
  let dmg = r.damage
  if (dmg > 0) {
    const absorbed = Math.min(s.enemy.block, dmg)
    s.enemy.block -= absorbed
    dmg -= absorbed
    s.enemy.hp = Math.max(0, s.enemy.hp - dmg)
  }
  emit(s, {
    type: 'cast',
    cardId: card.id,
    text: card.kind === 'guard' ? `${card.name}: +${r.block} block` : `${card.name} hits for ${r.damage}`,
    damage: r.damage,
    block: r.block,
    crit: r.crit,
    reasons: r.reasons,
  })
  if (card.kind === 'skill') drawCards(s, 1)
  if (s.enemy.hp <= 0) winFight(s, content)
  return s
}

function winFight(s: GameState, content: Content) {
  s.fightsWon += 1
  const def = enemyOf(content, s.enemy.id)
  s.discard.push(...s.hand)
  s.hand = []
  if (s.stage >= STAGES.length - 1) {
    s.phase = 'won'
    emit(s, { type: 'run-won', text: `${def.name} is defeated — the run is yours!`, reasons: [] })
    return
  }
  s.phase = 'reward'
  s.player.hp = Math.min(s.player.maxHp, s.player.hp + HEAL_AFTER_FIGHT)
  emit(s, { type: 'fight-won', text: `${def.name} defeated! +${HEAL_AFTER_FIGHT} HP`, reasons: [] })
  s.rewards = offerRewards(s, content)
}

function offerRewards(s: GameState, content: Content): RewardOffer[] {
  const next = enemyOf(content, s.route[s.stage + 1])
  const inDeck = new Set(s.deck.map((d) => d.cardId))
  const items = content.cards.map((c) => {
    const focus = s.focus.includes(c.id)
    const counter = c.tags.some((t) => next.weakTo.includes(t) || t === next.intents[0]?.demand)
    const w = (focus ? 6 : 1) * (counter ? 3 : 1) * (inDeck.has(c.id) && !focus ? 0.5 : 1)
    return { item: { cardId: c.id, why: (focus ? 'focus' : counter ? 'counter' : 'random') as RewardOffer['why'] }, w }
  })
  return weightedPick(s, items, 3)
}

/** Pick a reward card (or null to skip — keeps the deck lean), then start the next fight. */
export function chooseReward(content: Content, state: GameState, cardId: string | null): GameState {
  if (state.phase !== 'reward') return state
  if (cardId && !state.rewards.some((r) => r.cardId === cardId)) return state
  const s = clone(state)
  if (cardId) s.deck.push(inst(s, cardId))
  s.stage += 1
  startFight(s, content)
  return s
}

export function endTurn(content: Content, state: GameState): GameState {
  if (state.phase !== 'fight') return state
  const s = clone(state)
  const def = enemyOf(content, s.enemy.id)
  const intent = currentIntent(content, s)
  s.discard.push(...s.hand)
  s.hand = []
  s.enemy.block = 0
  let v = intentValue(s, intent)
  const reasons: Reason[] = []
  if (s.demandMet) {
    v = Math.floor(v / 2)
    reasons.push({ label: 'Interrupted ×0.5', why: `You answered "${intent.demand}", so ${def.name}'s ${intent.kind} is halved.`, tone: 'good' })
  }
  if (intent.kind === 'attack') {
    const absorbed = Math.min(s.player.block, v)
    const dmg = v - absorbed
    s.player.hp = Math.max(0, s.player.hp - dmg)
    emit(s, { type: 'enemy', text: `${def.name} attacks for ${v}${absorbed ? ` (${absorbed} blocked)` : ''}`, damage: dmg, block: absorbed, reasons })
  } else if (intent.kind === 'guard') {
    s.enemy.block += v
    emit(s, { type: 'enemy', text: `${def.name} guards (+${v} block)`, block: v, reasons })
  } else {
    const gain = Math.ceil(v / 2)
    s.enemy.strength += gain
    emit(s, { type: 'enemy', text: `${def.name} powers up (+${gain} attack)`, reasons })
  }
  s.enemy.intentIndex += 1
  if (s.player.hp <= 0) {
    s.phase = 'lost'
    emit(s, { type: 'run-lost', text: `You fell on floor ${s.floor}.`, reasons: [] })
    return s
  }
  s.turn += 1
  s.player.block = 0
  s.player.energy = s.player.maxEnergy
  s.playedThisTurn = []
  s.demandMet = false
  drawCards(s, HAND_SIZE)
  return s
}

// ---------------------------------------------------------------- run summary helpers
/** Card ids cast correctly at least `min` times this run (these unlock Knowledge Map nodes). */
export function masteredCards(s: GameState, min = 2): string[] {
  return Object.entries(s.casts)
    .filter(([, v]) => v.correct >= min)
    .map(([id]) => id)
}
export function failedCards(s: GameState): string[] {
  return Object.entries(s.casts)
    .filter(([, v]) => v.wrong > 0)
    .map(([id]) => id)
}
export function xpForRun(s: GameState): number {
  const correct = Object.values(s.casts).reduce((t, v) => t + v.correct, 0)
  return correct * 5 + s.fightsWon * 20 + (s.phase === 'won' ? 100 : 0)
}
