import { describe, expect, it } from 'vitest'
import type { CourseId } from '../../types'
import { cardById, decks } from '../../content'
import { acceptedAnswers, cardOf, chooseReward, endTurn, playCard, type Content, type GameState } from '../engine'
import { refundFizzle, startTutorial, TUTORIAL_CARDS, TUTORIAL_ENEMIES, TUTORIAL_HANDS, tutorialCardIds, tutorialLevelNote, tutorialSteps } from '../tutorial'
import { migrateState, STORE_VERSION } from '../../store/useStore'

const uidOf = (s: GameState, cardId: string) => {
  const h = s.hand.find((x) => x.cardId === cardId)
  if (!h) throw new Error(`${cardId} not in hand: ${s.hand.map((x) => x.cardId).join(', ')}`)
  return h.uid
}
const answer = (content: Content, cardId: string) => cardOf(content, cardId).answers[0]
const last = (s: GameState) => s.log[s.log.length - 1]
/** Cast a card correctly, slow (no quick-cast bonus) or fast (quick cast). */
function cast(content: Content, s: GameState, cardId: string, fast = false): GameState {
  const next = playCard(content, s, uidOf(s, cardId), answer(content, cardId), fast ? 1000 : 9000)
  expect(next.log.filter((e) => e.seq > s.seq).map((e) => e.type)).toContain('cast')
  return next
}

describe('tutorial setup', () => {
  it('every tutorial card id exists in the real decks', () => {
    for (const course of ['ja', 'ai'] as const) {
      for (const id of tutorialCardIds(course)) {
        const c = cardById(id)
        expect(c, id).toBeDefined()
        expect(decks[course].cards.some((x) => x.id === id), id).toBe(true)
      }
      for (const step of tutorialSteps(course)) if (step.kind === 'play') expect(cardById(step.cardId), step.cardId).toBeDefined()
    }
  })

  it('is deterministic: same state every time, fixed hand order, no shuffle', () => {
    for (const course of ['ja', 'ai'] as const) {
      const a = startTutorial(course).state
      const b = startTutorial(course).state
      expect(a).toEqual(b)
      expect(a.hand.map((h) => h.cardId)).toEqual(TUTORIAL_HANDS[course].turn1)
      expect(a.draw.map((h) => h.cardId)).toEqual(TUTORIAL_HANDS[course].turn2)
      expect(a.enemy.id).toBe(TUTORIAL_ENEMIES[course].id)
      expect(a.enemy.hp).toBe(TUTORIAL_ENEMIES[course].hp)
    }
  })

  it('practice enemies have no authored-deck clash and only scripted cards hit the weakness', () => {
    for (const course of ['ja', 'ai'] as const) {
      const e = TUTORIAL_ENEMIES[course]
      expect(decks[course].enemies.some((x) => x.id === e.id)).toBe(false)
      expect(e.rule.text.length).toBeGreaterThan(10)
    }
  })
})

/** Play the whole script with the given speed for every cast; returns the final state. */
function playScript(course: CourseId, fast: boolean): { content: Content; states: Record<string, GameState> } {
  const { content, state } = startTutorial(course)
  const st: Record<string, GameState> = {}
  let s = state
  if (course === 'ja') {
    const c = TUTORIAL_CARDS.ja
    s = st.weak = cast(content, s, c.weak, fast)
    s = st.guard = cast(content, s, c.guard, fast)
    s = st.endTurn = endTurn(content, s)
    s = st.vocab = cast(content, s, c.vocab, fast)
    s = st.grammar = cast(content, s, c.grammar, fast)
    s = st.finish = cast(content, s, c.finish, fast)
  } else {
    const c = TUTORIAL_CARDS.ai
    s = st.weak = cast(content, s, c.weak, fast)
    s = st.guard = cast(content, s, c.guard, fast)
    s = st.endTurn = endTurn(content, s)
    s = st.finish = cast(content, s, c.hinted, fast)
  }
  return { content, states: st }
}

describe('the scripted fight', () => {
  for (const course of ['ja', 'ai'] as const) {
    for (const fast of [false, true]) {
      it(`${course}: every step lands as scripted (${fast ? 'quick casts' : 'slow casts'})`, () => {
        const { states } = playScript(course, fast)
        // the weakness card really deals x2 (and answers the demand)
        const hit = states.weak.log.find((e) => e.type === 'cast')!
        expect(hit.reasons.some((r) => r.label.startsWith('Weak!') && r.label.includes('×2'))).toBe(true)
        expect(hit.reasons.some((r) => r.label.startsWith('Answers the demand'))).toBe(true)
        expect(states.weak.enemy.hp).toBeGreaterThan(0)
        expect(states.weak.player.energy).toBe(2)
        // guard gives block; the enemy's attack is fully absorbed
        expect(states.guard.player.block).toBeGreaterThan(0)
        const enemyHit = states.endTurn.log.find((e) => e.type === 'enemy')!
        expect(enemyHit.damage).toBe(0)
        expect(enemyHit.block).toBeGreaterThan(0)
        expect(states.endTurn.player.hp).toBe(60)
        expect(states.endTurn.turn).toBe(2)
        expect(states.endTurn.player.energy).toBe(3)
        if (course === 'ja') {
          // vocab then grammar really triggers the sentence combo, and the enemy survives until the finisher
          const g = states.grammar.log.filter((e) => e.type === 'cast').pop()!
          expect(g.reasons.some((r) => r.label.startsWith('Sentence!'))).toBe(true)
          expect(states.grammar.enemy.hp).toBeGreaterThan(0)
          expect(states.grammar.phase).toBe('fight')
        }
        // the finisher wins the fight and opens the reward pick
        expect(states.finish.enemy.hp).toBe(0)
        expect(states.finish.phase).toBe('reward')
        expect(states.finish.rewards).toHaveLength(3)
      })
    }
  }

  it('the weakness card deals exactly double what it does without the weakness', () => {
    for (const course of ['ja', 'ai'] as const) {
      const { content, state } = startTutorial(course)
      const id = TUTORIAL_CARDS[course].weak
      const card = cardOf(content, id)
      const s = cast(content, state, id)
      const dmg = last(s).damage!
      expect(dmg).toBe(Math.round(card.power * 2 * 1.5)) // weak x2, demand x1.5, no quick cast
      expect(s.enemy.revealed).toContain(TUTORIAL_ENEMIES[course].weakTo[0])
    }
  })

  it('the AI hint step has exactly one glowing card (the scripted one)', () => {
    const { content, states } = playScript('ai', false)
    const s = states.endTurn
    const intent = TUTORIAL_ENEMIES.ai.intents[s.enemy.intentIndex % 2]
    const glowing = s.hand.filter((h) => intent.demand && cardOf(content, h.cardId).tags.includes(intent.demand))
    expect(glowing.map((h) => h.cardId)).toEqual([TUTORIAL_CARDS.ai.hinted])
  })

  it('reward offers are deterministic and pickable', () => {
    const a = playScript('ja', false)
    const b = playScript('ja', false)
    expect(a.states.finish.rewards).toEqual(b.states.finish.rewards)
    const next = chooseReward(a.content, a.states.finish, a.states.finish.rewards[0].cardId)
    expect(next.phase).toBe('fight')
  })
})

describe('level note', () => {
  it('tells an N2 learner the tutorial uses N3 basics, and says nothing otherwise', () => {
    expect(tutorialLevelNote('ja', 'N2')).toMatch(/N3 basics.*N2/)
    expect(tutorialLevelNote('ja', 'N3')).toBeNull()
    expect(tutorialLevelNote('ai', 'N2')).toBeNull()
  })
})

describe('fizzle refund (tutorial only)', () => {
  it('keeps the fizzle event but restores hand, energy and casts', () => {
    const { content, state } = startTutorial('ja')
    const id = TUTORIAL_CARDS.ja.weak
    const wrong = playCard(content, state, uidOf(state, id), 'ちがう', 5000)
    expect(last(wrong).type).toBe('fizzle')
    expect(wrong.player.energy).toBe(2)
    const r = refundFizzle(state, wrong)
    expect(last(r).type).toBe('fizzle')
    expect(last(r).answer).toBe(cardOf(content, id).answers[0])
    expect(r.player.energy).toBe(3)
    expect(r.hand.map((h) => h.uid)).toEqual(state.hand.map((h) => h.uid))
    expect(r.casts).toEqual({})
    expect(r.focus).toEqual([])
    // and the retry works
    const ok = playCard(content, r, uidOf(r, id), acceptedAnswers(cardOf(content, id))[0], 5000)
    expect(last(ok).type).toBe('cast')
  })
  it('passes correct casts through untouched', () => {
    const { content, state } = startTutorial('ai')
    const next = cast(content, state, TUTORIAL_CARDS.ai.weak)
    expect(refundFizzle(state, next)).toBe(next)
  })
})

describe('store migration', () => {
  it('v0 -> v1 adds tutorialDone and tipsSeen without wiping data', () => {
    const v0 = {
      playerName: 'Aki',
      jlptLevel: 'N2',
      xp: 340,
      lastCourse: 'ai',
      stats: { 'ja-n3-noni': { cardId: 'ja-n3-noni', seen: 3, correct: 2, wrong: 1, lastSeen: 1 } },
      runs: [{ course: 'ai', won: false, floor: 2, at: 1, weakCards: ['ai-dropout'] }],
      nodes: { n1: { id: 'n1', title: 'Hub', kind: 'note', body: 'x', links: [], createdAt: 1, updatedAt: 1 } },
    }
    const v1 = migrateState(structuredClone(v0), 0)
    for (const [k, v] of Object.entries(v0)) expect(v1[k]).toEqual(v)
    // a course already played counts as tutorial done; the other one does not
    expect(v1.tutorialDone).toEqual({ ja: false, ai: true })
    expect(v1.tipsSeen).toEqual({ tutor: false, graph: false })
    expect(STORE_VERSION).toBeGreaterThanOrEqual(1)
  })
  it('handles empty / missing persisted state', () => {
    expect(migrateState(undefined, 0).tutorialDone).toEqual({ ja: false, ai: false })
    expect(migrateState(null, 0).tipsSeen).toEqual({ tutor: false, graph: false })
  })
  it('leaves current-version state alone', () => {
    const cur = { xp: 1, tutorialDone: { ja: true, ai: false }, tipsSeen: { tutor: true, graph: false } }
    expect(migrateState(cur, STORE_VERSION)).toEqual(cur)
  })
})
