// Prints knowledge-base statistics used in docs/knowledge-base.md.
// Run: npx tsx src/kb/report.ts
import { allCards, decks } from '../content'
import { buildCoreDocs, kbStats } from './index'

const docs = buildCoreDocs()
const s = kbStats(docs)
console.log('## kbStats')
console.log(JSON.stringify({ total: s.total, byKind: s.byKind, byCourse: s.byCourse, distinctSources: s.sources.length }, null, 2))

const enemies = [...decks.ja.enemies, ...decks.ai.enemies]
const ruleSources = [...allCards.map((c) => c.rule.source), ...enemies.map((e) => e.rule.source)]
console.log(`\n## rule.source: ${ruleSources.length} rules, ${new Set(ruleSources).size} distinct citation strings`)

/** Reduce a citation to its work: split on ';', drop chapter/entry/section suffixes. */
const WORKS: [RegExp, string][] = [
  [/Makino & Tsutsui, A Dictionary of Basic/, 'Makino & Tsutsui, A Dictionary of Basic Japanese Grammar (1986)'],
  [/Makino & Tsutsui, A Dictionary of Intermediate/, 'Makino & Tsutsui, A Dictionary of Intermediate Japanese Grammar (1995)'],
  [/新完全マスター文法.*N3/, '新完全マスター文法 N3 (スリーエーネットワーク)'],
  [/新完全マスター文法.*N2/, '新完全マスター文法 N2 (スリーエーネットワーク)'],
  [/新完全マスター語彙.*N3/, '新完全マスター語彙 N3 (スリーエーネットワーク)'],
  [/新完全マスター語彙.*N2/, '新完全マスター語彙 N2 (スリーエーネットワーク)'],
  [/敬語の指針/, '文化審議会答申「敬語の指針」(文化庁, 2007)'],
  [/Russell & Norvig/, 'Russell & Norvig, Artificial Intelligence: A Modern Approach, 4th ed.'],
  [/Goodfellow/, 'Goodfellow, Bengio & Courville, Deep Learning (2016)'],
  [/Bishop/, 'Bishop, Pattern Recognition and Machine Learning (2006)'],
  [/Pascanu/, 'Pascanu, Mikolov & Bengio (2013), ICML'],
  [/Sutton & Barto/, 'Sutton & Barto, Reinforcement Learning: An Introduction, 2nd ed. (2018)'],
]
const works = new Map<string, number>()
for (const src of ruleSources) {
  const seen = new Set<string>()
  for (const part of src.split(';')) {
    const p = part.trim()
    if (!p) continue
    const hit = WORKS.find(([re]) => re.test(p))
    // Papers: keep "Author (year)" as the work.
    const name = hit ? hit[1] : (p.match(/^[^,(]+(?:,[^,(]+)*?\(\d{4}\)/)?.[0] ?? p).trim()
    if (seen.has(name)) continue
    seen.add(name)
    works.set(name, (works.get(name) ?? 0) + 1)
  }
}
console.log(`\n## works cited (${works.size}), rules citing each`)
for (const [w, n] of [...works].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) console.log(`${n}\t${w}`)
