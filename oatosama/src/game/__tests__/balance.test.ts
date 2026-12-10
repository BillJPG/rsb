import { describe, expect, it } from 'vitest'
import { decks } from '../../content'
import { buildContent } from '../engine'
import { winRate } from '../sim'

// Knowledge must decide runs (product rule 2): with every cast correct and no quick-cast bonus,
// playing random cards should lose most runs and playing the card that fits the enemy should win most.
// If a retune breaks this, re-run `npx tsx scripts/sim.ts` and adjust src/content/tune.ts multipliers.
const seeds = Array.from({ length: 120 }, (_, i) => i + 1)

describe('balance: knowledge decides the run', () => {
  for (const [label, content] of [
    ['ja N3', buildContent('ja', decks.ja, 'N3')],
    ['ja N2', buildContent('ja', decks.ja, 'N2')],
    ['ai', buildContent('ai', decks.ai)],
  ] as const) {
    it(`${label}: random play <= 35% wins, informed play 70-95%`, () => {
      const random = winRate(content, 'random', seeds)
      const informed = winRate(content, 'informed', seeds)
      expect(random).toBeLessThanOrEqual(0.35)
      expect(informed).toBeGreaterThanOrEqual(0.7)
      expect(informed).toBeLessThanOrEqual(0.95)
      expect(informed - random).toBeGreaterThanOrEqual(0.4)
    }, 30000)
  }
})
