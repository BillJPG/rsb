// Headless policies for balance checks (used by __tests__/balance.test.ts and scripts/sim.ts).
// Every cast is correct and slow (no quick-cast bonus), so the only thing that differs between
// policies is WHICH card is played: random vs. informed by the domain rules (tags vs. weaknesses).
import {
  acceptedAnswers,
  canPlay,
  cardOf,
  chooseReward,
  currentIntent,
  endTurn,
  enemyOf,
  intentValue,
  playCard,
  resolveCard,
  startRun,
  type Content,
  type GameState,
} from './engine'

export type Policy = 'random' | 'informed'

/** Tiny seeded RNG for the policy's own choices (separate from the engine's RNG). */
function rng(seed: number) {
  let t = seed ^ 0x9e3779b9
  return () => {
    t = (t + 0x6d2b79f5) | 0
    let x = Math.imul(t ^ (t >>> 15), t | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

const SLOW_CAST_MS = 6000

export function simulate(content: Content, seed: number, policy: Policy, maxSteps = 3000): GameState {
  const rand = rng(seed * 7919 + (policy === 'random' ? 1 : 2))
  let s = startRun(content, { seed })
  for (let step = 0; step < maxSteps && (s.phase === 'fight' || s.phase === 'reward'); step++) {
    if (s.phase === 'reward') {
      let pick: string | null
      if (policy === 'random') pick = s.rewards[Math.floor(rand() * s.rewards.length)]?.cardId ?? null
      else {
        // informed: the reward that best fits the enemies still ahead
        const ahead = s.route.slice(s.stage + 1).map((id) => enemyOf(content, id))
        const fit = (id: string) => {
          const c = cardOf(content, id)
          return ahead.reduce((t, e, i) => t + (c.tags.some((x) => e.weakTo.includes(x)) ? (i === 0 ? 3 : 1) : 0) - (c.tags.some((x) => e.resist.includes(x)) ? 1 : 0), 0)
        }
        pick = [...s.rewards].sort((a, b) => fit(b.cardId) - fit(a.cardId))[0]?.cardId ?? null
      }
      s = chooseReward(content, s, pick)
      continue
    }
    const playable = s.hand.filter((h) => canPlay(content, s, h.uid))
    if (!playable.length) {
      s = endTurn(content, s)
      continue
    }
    let uid: string
    if (policy === 'random') uid = playable[Math.floor(rand() * playable.length)].uid
    else {
      const def = enemyOf(content, s.enemy.id)
      const intent = currentIntent(content, s)
      const incoming = intent.kind === 'attack' ? intentValue(s, intent) : 0
      const prev = s.playedThisTurn.map((id) => cardOf(content, id))
      const score = (u: string) => {
        const c = cardOf(content, s.hand.find((h) => h.uid === u)!.cardId)
        const r = resolveCard(c, def, intent, prev, SLOW_CAST_MS)
        const dmg = Math.min(r.damage, s.enemy.hp + s.enemy.block)
        const need = Math.max(0, (s.demandMet || r.demandMet ? Math.floor(incoming / 2) : incoming) - s.player.block)
        const blk = Math.min(r.block, need)
        return (dmg + blk + (r.demandMet && !s.demandMet ? incoming / 2 : 0)) / Math.max(1, c.cost)
      }
      uid = [...playable].sort((a, b) => score(b.uid) - score(a.uid))[0].uid
    }
    const card = cardOf(content, s.hand.find((h) => h.uid === uid)!.cardId)
    s = playCard(content, s, uid, acceptedAnswers(card)[0], SLOW_CAST_MS)
  }
  return s
}

export function winRate(content: Content, policy: Policy, seeds: number[]): number {
  let w = 0
  for (const seed of seeds) if (simulate(content, seed, policy).phase === 'won') w++
  return w / seeds.length
}
