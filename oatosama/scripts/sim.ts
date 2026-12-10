// Print win rates of the random and informed policies per course/level: npx tsx scripts/sim.ts [seeds]
import { decks } from '../src/content'
import { buildContent } from '../src/game/engine'
import { winRate } from '../src/game/sim'

const n = Number(process.argv[2] ?? 300)
const seeds = Array.from({ length: n }, (_, i) => i + 1)
for (const [label, c] of [
  ['ja N3', buildContent('ja', decks.ja, 'N3')],
  ['ja N2', buildContent('ja', decks.ja, 'N2')],
  ['ai', buildContent('ai', decks.ai)],
] as const) {
  console.log(label.padEnd(6), 'random', (winRate(c, 'random', seeds) * 100).toFixed(0) + '%', ' informed', (winRate(c, 'informed', seeds) * 100).toFixed(0) + '%')
}
