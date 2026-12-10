import type { Enemy } from '../types'

/**
 * Difficulty knob for a group of enemies: scales HP and attack/guard intent values (buffs untouched).
 * Values are chosen with the balance simulator (npx tsx scripts/sim.ts, and src/game/__tests__/balance.test.ts)
 * so that playing random cards loses most runs while playing cards that fit the enemy's weakness wins most.
 */
export function tuneEnemies(enemies: Enemy[], hpMult: number, atkMult: number): Enemy[] {
  return enemies.map((e) => ({
    ...e,
    hp: Math.round(e.hp * hpMult),
    intents: e.intents.map((i) => (i.kind === 'buff' ? i : { ...i, value: Math.round(i.value * atkMult) })),
  }))
}
