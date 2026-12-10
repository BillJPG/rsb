// The Play tutorial: a scripted practice fight per course. Pure TypeScript (no React, no DOM).
// It builds a fixed, deterministic GameState with the ordinary engine types (fixed enemy, fixed hand order,
// no shuffle), so every damage number in the script is produced by the real rules in engine.ts.
//
// Scripted numbers (stage 0 => attack x1.1; "min" = no quick cast, "max" = quick cast x1.25):
//   ja  Paper Training Dummy, 46 HP, weak to obligation.
//       T1 べきだ 7 x2 weak x1.5 demand = 21..26; 場合は guard 7..9 block vs attack 11 halved to 5.
//       T2 値段 4..5, then のに (grammar after vocab) 7+3 = 10..12, then べきだ again 7 x2 = 14..18.
//       Alive after T1 + 値段 + のに at max (43), dead after all four at min (49).
//   ai  Toy Dataset Slime, 44 HP, weak to regularization.
//       T1 dropout 9 x2 x1.5 = 27..34; early stopping guard 8 x2 x1.5 = 24..30 block vs attack 5.
//       T2 (Hint glows it) weight decay 8 x2 x1.5 = 24..30. Alive after T1 at max (34), dead at min (51).
import type { Card, CourseId, Enemy } from '../types'
import { cardById, decks } from '../content'
import { buildContent, HAND_SIZE, MAX_ENERGY, PLAYER_HP, STAGES, type CardInst, type Content, type GameState } from './engine'

export const TUTORIAL_SEED = 20261210

const beki = cardById('ja-n3-beki-da')
const overfit = decks.ai.enemies.find((e) => e.id === 'ai-enemy-overfit-slime')

export const TUTORIAL_ENEMIES: Record<CourseId, Enemy> = {
  ja: {
    id: 'ja-tutorial-kakashi',
    course: 'ja',
    name: 'Paper Training Dummy 練習かかし',
    hp: 46,
    weakTo: ['obligation'],
    resist: [],
    intents: [
      { kind: 'attack', value: 10, demand: 'obligation', label: 'Yawns: “Why should I train today?”' },
      { kind: 'attack', value: 6, label: 'Flaps its paper sleeves' },
    ],
    rule: {
      text: 'A dummy that skips practice needs to hear what it should do: べき states a duty.',
      source: beki?.rule.source ?? 'Makino & Tsutsui, A Dictionary of Intermediate Japanese Grammar',
    },
    hint: 'Tell it what it ought to do.',
    art: '🎎',
  },
  ai: {
    id: 'ai-tutorial-toy-slime',
    course: 'ai',
    name: 'Toy Dataset Slime',
    hp: 44,
    weakTo: ['regularization'],
    resist: [],
    intents: [
      { kind: 'attack', value: 10, demand: 'regularization', label: 'Memorises all 10 training points, noise included' },
      { kind: 'attack', value: 6, demand: 'regularization', label: 'Wiggles a degree-9 curve through every point' },
    ],
    rule: overfit?.rule ?? { text: 'Regularisation stops a model from memorising noise.', source: 'Goodfellow, Bengio & Courville, Deep Learning (2016), ch. 7' },
    hint: 'It memorises its data. What stops memorising?',
    art: '🟢',
  },
}

/** The fixed hands: turn 1 is dealt at the start, turn 2 is the draw pile (drawn in this order). */
export const TUTORIAL_HANDS: Record<CourseId, { turn1: string[]; turn2: string[] }> = {
  ja: {
    turn1: ['ja-n3-hodo', 'ja-n3-beki-da', 'ja-n3-baai-wa', 'ja-n3-sabishii', 'ja-n3-okage-de'],
    turn2: ['ja-n3-nedan', 'ja-n3-noni', 'ja-n3-beki-da', 'ja-n3-tsuyu', 'ja-n3-uchi-ni'],
  },
  ai: {
    turn1: ['ai-linear-regression', 'ai-dropout', 'ai-early-stopping', 'ai-bfs', 'ai-hill-climbing'],
    turn2: ['ai-gradient-descent', 'ai-weight-decay', 'ai-accuracy', 'ai-dfs', 'ai-sigmoid'],
  },
}

/** The cards each scripted step asks for. */
export const TUTORIAL_CARDS = {
  ja: { weak: 'ja-n3-beki-da', guard: 'ja-n3-baai-wa', vocab: 'ja-n3-nedan', grammar: 'ja-n3-noni', finish: 'ja-n3-beki-da' },
  ai: { weak: 'ai-dropout', guard: 'ai-early-stopping', hinted: 'ai-weight-decay' },
} as const

/** XP for finishing the tutorial the first time (no stats, runs or nodes are recorded). */
export const TUTORIAL_XP = 20

/**
 * One-line note for the tutorial intro: the practice fight is a basics tutorial built from N3 cards whatever
 * level is picked, so an N2 learner is told their real run will be N2. null when there is nothing to say.
 */
export function tutorialLevelNote(course: CourseId, level?: 'N3' | 'N2'): string | null {
  return course === 'ja' && level === 'N2' ? 'Tutorial uses N3 basics — your run will use N2.' : null
}

/** Real N3 / AI content plus the practice enemy. */
export function tutorialContent(course: CourseId): Content {
  const base = buildContent(course, decks[course], 'N3')
  return { ...base, enemies: [TUTORIAL_ENEMIES[course], ...base.enemies] }
}

/** A deterministic practice fight: same state every time (no shuffle, fixed seed). */
export function startTutorial(course: CourseId): { content: Content; state: GameState } {
  const content = tutorialContent(course)
  const enemy = TUTORIAL_ENEMIES[course]
  const { turn1, turn2 } = TUTORIAL_HANDS[course]
  let n = 0
  const inst = (cardId: string): CardInst => ({ uid: 'c' + ++n, cardId })
  const hand = turn1.map(inst)
  const draw = turn2.map(inst)
  const hp = enemy.hp // not stage-scaled: the script's numbers assume exactly this HP
  const state: GameState = {
    course,
    seed: TUTORIAL_SEED,
    rng: TUTORIAL_SEED | 0,
    phase: 'fight',
    stage: 0,
    floor: 1,
    encounter: 1,
    turn: 1,
    fightsWon: 0,
    player: { hp: PLAYER_HP, maxHp: PLAYER_HP, block: 0, energy: MAX_ENERGY, maxEnergy: MAX_ENERGY },
    deck: [...hand, ...draw],
    draw,
    hand,
    discard: [],
    nextUid: n,
    route: STAGES.map(() => enemy.id),
    enemy: { id: enemy.id, hp, maxHp: hp, block: 0, strength: 0, intentIndex: 0, revealed: [] },
    playedThisTurn: [],
    demandMet: false,
    rewards: [],
    focus: [],
    casts: {},
    log: [{ seq: 1, type: 'fight-start', text: `Practice: ${enemy.name} appears!`, reasons: [] }],
    seq: 1,
  }
  if (hand.length !== HAND_SIZE) throw new Error('tutorial hand must be a full hand')
  return { content, state }
}

/**
 * Tutorial only: a fizzled cast costs nothing. Keep the fizzle event (so the floater and the lesson strip
 * still show what the spell needed) but restore the hand, energy and cast counts from before the cast.
 */
export function refundFizzle(prev: GameState, next: GameState): GameState {
  const last = next.log[next.log.length - 1]
  if (!last || last.type !== 'fizzle') return next
  return { ...structuredClone(prev), log: next.log, seq: next.seq }
}

// ---------------------------------------------------------------- the script

/**
 * One coached step. Text may use **bold**, and these placeholders filled in at render time:
 * {key} hotkey of the step's card in hand, {answer} the card's first answer, {first} the first sound.
 */
export type TutorialStep =
  | { id: string; kind: 'info'; targets: string[]; title: string; text: string }
  | {
      id: string
      kind: 'play'
      cardId: string
      title: string
      /** Shown while the card is still in hand (target: the card). */
      pick: string
      /** Shown while the cast bar is open (target: the cast bar). */
      cast: string
      /** Shown after a fizzle (energy refunded, try again). */
      fizzle: string
    }
  | { id: string; kind: 'end-turn' | 'hint' | 'reward'; targets: string[]; title: string; text: string }
  | { id: string; kind: 'wrap'; title: string; text: string }

const FIZZLE = 'Fizzle! A wrong word wastes the spell. It needed **{answer}**. In practice you get the energy back: click the card and try again.'

export function tutorialSteps(course: CourseId): TutorialStep[] {
  if (course === 'ja') {
    const c = TUTORIAL_CARDS.ja
    return [
      { id: 'goal', kind: 'info', targets: ['hp-player', 'hp-enemy'], title: 'Practice yard', text: "I'm Oato-sensei! This is a practice fight. Bring the dummy's HP to 0 before yours runs out." },
      { id: 'intent', kind: 'info', targets: ['intent'], title: 'Read the intent', text: 'This bubble shows what the dummy does when your turn ends. The sword means attack. Read the words: they hint at the spell it fears.' },
      {
        id: 'cast-weak',
        kind: 'play',
        cardId: c.weak,
        title: 'Sealed spells',
        pick: 'Cards are sealed spells: the face shows what a spell means, never its words. This one means “should”. That answers the dummy! Click it (or press {key}).',
        cast: 'To cast it, fill the gap in the sentence. Type **{answer}** and press Enter, or press Speak and say it. Cast within 4 s for a bonus.',
        fizzle: FIZZLE,
      },
      { id: 'weak', kind: 'info', targets: ['lesson', 'hp-enemy'], title: 'Weak! ×2', text: 'The dummy is weak to **obligation**, so your spell did double damage. It also answered the intent: +50%, and its attack is halved. Tap “why? ▸” on this strip any time to read the rule.' },
      { id: 'energy', kind: 'info', targets: ['energy'], title: 'Energy', text: "Each spell costs energy: the number in a card's top-left corner. You get 3 every turn. You have 2 left." },
      {
        id: 'cast-guard',
        kind: 'play',
        cardId: c.guard,
        title: 'Guard up',
        pick: 'Its attack still lands when your turn ends. Guard cards give block, and block soaks up damage. Click the guard card ({key}).',
        cast: 'From now on I only give hints, like the H key does in a real fight. This one starts with “{first}”.',
        fizzle: FIZZLE,
      },
      { id: 'end-turn', kind: 'end-turn', targets: ['end-turn'], title: 'End your turn', text: 'Now press End turn (E). The dummy attacks: watch your block.' },
      { id: 'blocked', kind: 'info', targets: ['hp-player'], title: 'Blocked!', text: 'Your block soaked up the hit. Block lasts one turn. New turn: 3 energy and 5 new cards.' },
      {
        id: 'combo-vocab',
        kind: 'play',
        cardId: c.vocab,
        title: 'Build a sentence',
        pick: 'Words build sentences. First cast a word card: this one means “price”. Click it ({key}).',
        cast: 'It starts with “{first}”. This card costs 0 energy.',
        fizzle: FIZZLE,
      },
      {
        id: 'combo-grammar',
        kind: 'play',
        cardId: c.grammar,
        title: 'Build a sentence',
        pick: 'Now a grammar card in the same turn. Word, then grammar = Sentence! +3 damage. Click it ({key}).',
        cast: 'It starts with “{first}”.',
        fizzle: FIZZLE,
      },
      {
        id: 'finish',
        kind: 'play',
        cardId: c.finish,
        title: 'Finish it',
        pick: 'Sentence! +3. Now finish the dummy with your first spell. Do you remember it? Click it ({key}).',
        cast: 'You cast this one at the start. Stuck? It starts with “{first}”.',
        fizzle: FIZZLE,
      },
      { id: 'reward', kind: 'reward', targets: ['reward-card'], title: 'Victory!', text: 'After each win, pick 1 of 3 spells for your deck. Spells you miss come back more often (Echo). Pick one to finish.' },
      { id: 'wrap', kind: 'wrap', title: 'Practice done!', text: '' },
    ]
  }
  const c = TUTORIAL_CARDS.ai
  return [
    { id: 'goal', kind: 'info', targets: ['hp-player', 'hp-enemy'], title: 'Practice yard', text: "I'm Oato-sensei! This is a practice fight. Bring the slime's HP to 0 before yours runs out." },
    { id: 'intent', kind: 'info', targets: ['intent'], title: 'Read the intent', text: 'This bubble shows what the slime does when your turn ends. The sword means attack. Read the words: they hint at the spell that beats it.' },
    {
      id: 'cast-weak',
      kind: 'play',
      cardId: c.weak,
      title: 'Sealed spells',
      pick: 'Cards are sealed spells: the face says what a spell does, never its name. This one stops a network from memorising. That answers the slime! Click it (or press {key}).',
      cast: 'To cast it, name the technique. Type **{answer}** and press Enter, or press Speak and say it. Cast within 4 s for a bonus.',
      fizzle: FIZZLE,
    },
    { id: 'weak', kind: 'info', targets: ['lesson', 'hp-enemy'], title: 'Weak! ×2', text: 'The slime is weak to **regularization**, so your spell did double damage. It also answered the intent: +50%, and its attack is halved. Tap “why? ▸” on this strip any time to read the rule.' },
    { id: 'energy', kind: 'info', targets: ['energy'], title: 'Energy', text: "Each spell costs energy: the number in a card's top-left corner. You get 3 every turn. You have 2 left." },
    {
      id: 'cast-guard',
      kind: 'play',
      cardId: c.guard,
      title: 'Guard up',
      pick: 'Its attack still lands when your turn ends. Guard cards give block, which soaks up damage. This guard also fits the weakness, so it blocks double! Click it ({key}).',
      cast: 'From now on I only give hints, like the H key does in a real fight. This one starts with “{first}”.',
      fizzle: FIZZLE,
    },
    { id: 'end-turn', kind: 'end-turn', targets: ['end-turn'], title: 'End your turn', text: 'Now press End turn (E). The slime attacks: watch your block.' },
    { id: 'blocked', kind: 'info', targets: ['hp-player'], title: 'Blocked!', text: 'Your block soaked up the hit. Block lasts one turn. New turn: 3 energy and 5 new cards.' },
    { id: 'hint', kind: 'hint', targets: ['hint-btn'], title: 'Ask for a hint', text: 'Not sure which spell fits? Press Hint (H). A spell that answers the intent will glow.' },
    {
      id: 'finish',
      kind: 'play',
      cardId: c.hinted,
      title: 'Finish it',
      pick: 'The glowing card answers the intent. Click it ({key}) and finish the slime!',
      cast: 'With Hint on, the cast window shows the first letter too: “{first}”.',
      fizzle: FIZZLE,
    },
    { id: 'reward', kind: 'reward', targets: ['reward-card'], title: 'Victory!', text: 'After each win, pick 1 of 3 spells for your deck. Spells you miss come back more often (Echo). Pick one to finish.' },
    { id: 'wrap', kind: 'wrap', title: 'Practice done!', text: '' },
  ]
}

/** Fill a step text's placeholders for a card. */
export function fillStepText(text: string, card: Card | null, key?: number): string {
  if (!card) return text
  const first = [...(card.reading ?? card.answers[0] ?? card.name)][0] ?? ''
  return text
    .replace(/\{answer\}/g, card.answers[0] ?? card.name)
    .replace(/\{first\}/g, first)
    .replace(/\{key\}/g, key !== undefined ? String(key) : '1-5')
}

/** Every card id the tutorial uses (for tests). */
export function tutorialCardIds(course: CourseId): string[] {
  const h = TUTORIAL_HANDS[course]
  return [...new Set([...h.turn1, ...h.turn2, ...Object.values(TUTORIAL_CARDS[course])])]
}
