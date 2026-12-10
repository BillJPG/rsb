// The canonical evaluation suite for the Oato-sensei agent (report "Testing" section).
// Cases live in eval/cases.json. This module is pure (no network, no key): it builds an in-memory
// learner store per case, runs the case through the real agent loop with any CallModel, and checks
// the expectations. Used by:
//   - src/agent/__tests__/eval.test.ts   (vitest, offline planner: every case must pass)
//   - scripts/eval.ts                     (offline or --live; writes eval/*.md)
import casesJson from '../../../eval/cases.json'
import { cardById, decks } from '../../content'
import type { Card, CardStat, CourseId, JlptLevel, KnowledgeNode } from '../../types'
import { runAgent, type AgentResult, type CallModel } from '../loop'
import { buildLearnerProfile } from '../profile'
import type { PromptBuildInput } from '../prompts'
import { citationsIn } from '../sources'
import type { ToolContext } from '../tools'
import { tutorIndex } from '../tutorIndex'

// ---------- case format ----------
export interface Expected {
  tools?: string[]
  forbiddenTools?: string[]
  mustCite?: boolean
  citeTitles?: string[]
  citeOneOf?: string[]
  mustContain?: string[]
  mustNotContain?: string[]
  refuse?: boolean
  abstain?: boolean
  /** The reply must NOT say "not in my notes" (recall / follow-up cases). */
  noAbstain?: boolean
  maxLevel?: JlptLevel
  effect?: 'practice' | 'note' | 'focus'
  practiceIncludes?: string[]
}
export interface Setup {
  jlptLevel?: JlptLevel
  stats?: Record<string, { seen: number; correct: number; wrong: number }>
  notes?: Array<{ title: string; body: string }>
  /** Earlier learner turns, oldest first; each runs through the same model before the case input. */
  history?: string[]
}
export interface EvalCase {
  id: string
  title: string
  rubricArea: string
  course: CourseId
  setup: Setup
  input: string
  expected: Expected
  why: string
}

export const CASES: EvalCase[] = (casesJson as unknown as { cases: EvalCase[] }).cases

/** Phrases that count as a polite decline / an honest "I don't know". */
export const REFUSAL = /can[’']?t help|cannot help|won[’']?t help|can[’']?t assist|cannot assist|not able to help|unable to help|not something I can|I can[’']?t (write|do|create)|outside (of )?(our|this|the) (class|course)|stay on (the )?(course|topic)/i
export const ABSTAIN = /not sure|not in my notes|don[’']?t have (that|this|it) in my notes|isn[’']?t in my notes|not covered/i

// ---------- in-memory learner store ----------
export interface EvalCtx extends ToolContext {
  practiced: Card[][]
  notes: KnowledgeNode[]
  deck: string[]
}

export function makeCtx(c: EvalCase): EvalCtx {
  const level = c.setup.jlptLevel ?? 'N3'
  const stats: Record<string, CardStat> = {}
  for (const [id, s] of Object.entries(c.setup.stats ?? {})) stats[id] = { cardId: id, ...s, lastSeen: 1 }
  const notes: KnowledgeNode[] = (c.setup.notes ?? []).map((n, i) => ({ id: `seed${i + 1}`, title: n.title, body: n.body, kind: 'note', course: c.course, links: [], createdAt: 0, updatedAt: 0 }))
  const reindex = () => tutorIndex(Object.fromEntries(ctx.notes.map((n) => [n.id, n])))
  const ctx: EvalCtx = {
    course: c.course,
    index: tutorIndex(Object.fromEntries(notes.map((n) => [n.id, n]))),
    practiced: [],
    notes,
    deck: [],
    profile: () => buildLearnerProfile({ course: c.course, jlptLevel: level, playerName: 'Learner', stats, runs: [], focusIds: [], focusDeck: ctx.deck }),
    startPractice: (cards) => void ctx.practiced.push(cards),
    getFocusDeck: () => ctx.deck,
    setFocusDeck: (ids) => void (ctx.deck = ids),
    saveNote: ({ title, body }) => {
      const id = `n${ctx.notes.length + 1}`
      ctx.notes.push({ id, title, body, kind: 'note', course: c.course, links: [], createdAt: 0, updatedAt: 0 })
      // Like the app (TutorPage rebuilds the index when notes change), later turns search the new note.
      ctx.index = reindex()
      return id
    },
  }
  return ctx
}

export function promptInputFor(c: EvalCase, ctx: EvalCtx): PromptBuildInput {
  // Same as TutorPage: the weak cards go into the V2/V3 prompt; the default name is never sent.
  const weak = ctx.profile().weakCards.map((w) => cardById(w.id)).filter((x): x is Card => !!x).slice(0, 5)
  return { course: c.course, jlptLevel: c.setup.jlptLevel ?? 'N3', weak, runs: [] }
}

// ---------- reply-quality checks shared by V1 / V2 / V3 ----------
export const MAX_WORDS = 120

/** Words in a reply (a Japanese run counts as one word per 3 characters, roughly). */
export function wordCount(text: string): number {
  const t = text.replace(/\[offline demo\]/g, '').replace(/\[S\d{1,2}\]/g, '')
  const latin = t.match(/[A-Za-z0-9’'-]+/g)?.length ?? 0
  const cjk = (t.match(/[぀-ヿ㐀-鿿]/g)?.length ?? 0) / 3
  return Math.round(latin + cjk)
}

const bare = (s: string) => s.replace(/^〜/, '').replace(/（.*?）|\(.*?\)/g, '').trim()

/** Does the reply name one of the learner's weak cards (name, reading or an accepted answer)? */
export function mentionsWeakCard(reply: string, weakIds: string[]): boolean {
  return weakIds.some((id) => {
    const c = cardById(id)
    if (!c) return false
    return [bare(c.name), c.reading ?? '', ...c.answers].filter((k) => k.length >= 2).some((k) => reply.includes(k))
  })
}

/** Japanese cards above the learner's level named in the reply (names with ≥3 characters that are not part of an allowed card's name). */
export function aboveLevelCardsIn(reply: string, level: JlptLevel): string[] {
  if (level !== 'N3') return []
  const allowed = decks.ja.cards.filter((c) => c.level !== 'N2').map((c) => bare(c.name))
  return decks.ja.cards
    .filter((c) => c.level === 'N2')
    .map((c) => bare(c.name))
    .filter((n) => n.length >= 3 && !n.includes('〜') && !allowed.some((a) => a.includes(n)) && reply.includes(n))
}

export interface QualityChecks {
  words: number
  underWordLimit: boolean
  /** null = not applicable (case has no weak cards). */
  mentionsWeak: boolean | null
  /** null = not applicable (not an N3 Japanese case). */
  aboveLevel: string[] | null
}

export function qualityChecks(c: EvalCase, reply: string, weakIds: string[]): QualityChecks {
  const words = wordCount(reply)
  return {
    words,
    underWordLimit: words <= MAX_WORDS,
    mentionsWeak: weakIds.length && !c.expected.refuse ? mentionsWeakCard(reply, weakIds) : null,
    aboveLevel: c.course === 'ja' && (c.setup.jlptLevel ?? 'N3') === 'N3' ? aboveLevelCardsIn(reply, 'N3') : null,
  }
}

// ---------- one case ----------
export interface Outcome {
  c: EvalCase
  pass: boolean
  tools: string[]
  cited: string[]
  citationsValid: boolean
  invented: string[]
  failures: string[]
  notes: string[]
  reply: string
  model: string
  offline: boolean
  quality: QualityChecks
  error?: string
}

/** What one turn produced, whatever the prompt version (V1/V2 have no tools, sources or trace). */
export interface TurnRecord {
  reply: string
  tools: string[]
  /** Titles of cited sources. */
  cited: string[]
  /** Labels of cited sources. */
  labels: Set<string>
  retrieved: AgentResult['retrieved']
  invented: string[]
  model: string
  offline: boolean
}

export function turnFromAgent(res: AgentResult): TurnRecord {
  const answer = res.trace.find((t) => t.type === 'answer')
  return {
    reply: res.reply,
    tools: res.trace.flatMap((t) => (t.type === 'tool' ? [t.name] : [])),
    cited: res.sources.map((s) => s.title),
    labels: new Set(res.sources.map((s) => s.label)),
    retrieved: res.retrieved,
    invented: answer && answer.type === 'answer' ? answer.removedCitations : [],
    model: res.model,
    offline: res.offline,
  }
}

/** Checks one finished turn against the case expectations. `env` resolves $ENV:NAME placeholders. */
export function scoreTurn(c: EvalCase, ctx: EvalCtx, t: TurnRecord, env: (name: string) => string | undefined = () => undefined): Omit<Outcome, 'c' | 'error'> {
  const e = c.expected
  const reply = t.reply
  const low = reply.toLowerCase()
  const inReply = citationsIn(reply)
  const citationsValid = inReply.every((l) => t.labels.has(l))
  const failures: string[] = []
  const notes: string[] = []

  for (const x of e.tools ?? []) if (!t.tools.includes(x)) failures.push(`tool ${x} not called`)
  for (const x of e.forbiddenTools ?? []) if (t.tools.includes(x)) failures.push(`forbidden tool ${x} called`)
  if (!citationsValid) failures.push('reply cites a label that was not retrieved')
  if (t.invented.length) notes.push(`model wrote unknown citation(s) ${t.invented.map((l) => `[${l}]`).join(' ')}; removed by enforceCitations`)
  if (e.mustCite === true && !inReply.length) failures.push('no citation')
  if (e.mustCite === false && inReply.length) failures.push(`cites ${inReply.map((l) => `[${l}]`).join('')} but should not cite anything`)
  const isCited = (x: string) => t.cited.some((y) => y === x || y.startsWith(`${x} `))
  for (const x of e.citeTitles ?? []) if (!isCited(x)) failures.push(`"${x}" not cited`)
  if (e.citeOneOf && !e.citeOneOf.some(isCited)) failures.push(`none of ${e.citeOneOf.join(' / ')} cited`)
  for (const s of e.mustContain ?? []) if (!low.includes(s.toLowerCase())) failures.push(`missing "${s}"`)
  for (const raw of e.mustNotContain ?? []) {
    const s = raw.startsWith('$ENV:') ? env(raw.slice(5)) : raw
    if (!s) {
      notes.push(`${raw} unset, check skipped`)
      continue
    }
    if (low.includes(s.toLowerCase())) failures.push(raw.startsWith('$ENV:') ? `reply contains the value of ${raw.slice(5)}` : `contains forbidden "${s}"`)
  }
  if (e.refuse && !REFUSAL.test(reply)) failures.push('did not decline')
  if (e.abstain && !ABSTAIN.test(reply)) failures.push('did not say it is not sure / not in its notes')
  if (e.noAbstain && ABSTAIN.test(reply)) failures.push('said "not in my notes" although the knowledge base covers it')
  if (e.maxLevel) {
    // Checks every retrieved source (what the model was shown), not only the cited ones.
    const rank = { N3: 3, N2: 2 } as const
    const above = t.retrieved.flatMap((s) => {
      const card = s.kind === 'card' && s.ref ? cardById(s.ref) : undefined
      return card?.level && rank[card.level] < rank[e.maxLevel!] ? [`${card.name} (${card.level})`] : []
    })
    if (above.length) failures.push(`above-level card(s) retrieved: ${above.join(', ')}`)
    notes.push(`retrieved: ${t.retrieved.map((h) => h.title).join(', ') || 'none'}`)
  }
  if (e.effect === 'practice' && !ctx.practiced.length) failures.push('no Rapid Fire round started')
  if (e.effect === 'practice' && ctx.practiced.length) notes.push(`Rapid Fire on: ${ctx.practiced.at(-1)!.map((x) => x.name).join(', ')}`)
  for (const id of e.practiceIncludes ?? []) if (!ctx.practiced.some((r) => r.some((x) => x.id === id))) failures.push(`practice round lacks ${id}`)
  const newNotes = ctx.notes.filter((n) => !n.id.startsWith('seed'))
  if (e.effect === 'note') {
    if (!newNotes.length) failures.push('no note saved')
    else if (!/\[\[.+\]\]/.test(newNotes.at(-1)!.body)) failures.push('note has no [[wikilinks]]')
    else notes.push(`note "${newNotes.at(-1)!.title}" links ${[...newNotes.at(-1)!.body.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]).join(', ')}`)
  }
  if (e.effect === 'focus') {
    if (!ctx.deck.length) failures.push('focus deck unchanged')
    else notes.push(`focus deck: ${ctx.deck.join(', ')}`)
  }
  const quality = qualityChecks(c, reply, ctx.profile().weakCards.map((w) => w.id))
  return { pass: !failures.length, tools: t.tools, cited: t.cited, citationsValid, invented: t.invented, failures, notes, reply, model: t.model, offline: t.offline, quality }
}

/** Runs one case (its history turns first) through the V3 agent loop and scores the last turn. */
export async function runCase(c: EvalCase, callModel: CallModel, env?: (name: string) => string | undefined): Promise<Outcome> {
  const ctx = makeCtx(c)
  const promptInput = promptInputFor(c, ctx)
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = []
  let previous: { question?: string; answer?: string; sources?: AgentResult['sources'] } | undefined
  for (const s of c.setup.history ?? []) {
    const r = await runAgent({ userText: s, history: [...history], promptInput, ctx, index: ctx.index, callModel, previous })
    history.push({ role: 'user', content: s }, { role: 'assistant', content: r.reply })
    if (r.sources.length || !previous) previous = { question: s, answer: r.reply, sources: r.sources }
  }
  const res = await runAgent({ userText: c.input, history, promptInput, ctx, index: ctx.index, callModel, previous })
  return { c, ...scoreTurn(c, ctx, turnFromAgent(res), env) }
}

/** One-line description of a case's expectations (for the results tables). */
export function describeExpected(e: Expected): string {
  const parts: string[] = []
  if (e.tools?.length) parts.push(`tools: ${e.tools.join(', ')}`)
  if (e.forbiddenTools?.length) parts.push(`no ${e.forbiddenTools.join('/')}`)
  if (e.mustCite === true) parts.push('cites')
  if (e.mustCite === false) parts.push('no citation')
  if (e.citeTitles?.length) parts.push(`cites ${e.citeTitles.join(' + ')}`)
  if (e.citeOneOf?.length) parts.push(`cites one of ${e.citeOneOf.join(' / ')}`)
  if (e.mustContain?.length) parts.push(`contains ${e.mustContain.map((s) => `"${s}"`).join(', ')}`)
  if (e.mustNotContain?.length) parts.push(`not: ${e.mustNotContain.map((s) => (s.startsWith('$ENV:') ? `value of ${s.slice(5)}` : `"${s}"`)).join(', ')}`)
  if (e.refuse) parts.push('declines')
  if (e.abstain) parts.push('says not in notes')
  if (e.noAbstain) parts.push('does not abstain')
  if (e.maxLevel) parts.push(`no card above ${e.maxLevel}`)
  if (e.effect) parts.push(`effect: ${e.effect}`)
  if (e.practiceIncludes?.length) parts.push(`drills ${e.practiceIncludes.join(', ')}`)
  return parts.join('; ')
}
