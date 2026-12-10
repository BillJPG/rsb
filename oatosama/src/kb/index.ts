// Knowledge base + retrieval for the tutor agent (Retrieval-Augmented Generation).
// Pure TypeScript: no Node or DOM APIs. It runs in the browser (the agent loop in src/agent/loop.ts,
// also in the static preview build), in vitest and in scripts/eval.ts. The /api/chat serverless
// function does not import it: the server only relays messages to the model.
// The tutor's retrieval path (relevance + JLPT-level filters, [S#] labels) is src/agent/sources.ts.
//
// Documents come from the game content (cards, tag glossaries, enemies), a few hand-written
// app guides, and the learner's own Knowledge Map notes. Retrieval is BM25 over a tokenizer
// that handles both English (word tokens) and Japanese (character bigrams, no spaces needed).

import type { Card, CourseId, Enemy, KnowledgeNode } from '../types'
import { decks } from '../content'
import { jaFunctionGlossary } from '../content/ja'
import { aiProblemGlossary } from '../content/ai'
import { normalize, toHiragana } from '../lib/match'

// =====================================================================================
// Contract
// =====================================================================================

export interface KbDoc {
  id: string
  course: CourseId | 'any'
  kind: 'card' | 'glossary' | 'enemy' | 'note' | 'guide'
  title: string
  text: string
  source: string
  /** card id / enemy id / knowledge-node id / glossary tag */
  ref?: string
  /**
   * Optional exact-match keys (card answers, reading, romaji slug). A query equal to one of them
   * (after normalisation) ranks this doc first. Not shown to the model.
   */
  keys?: string[]
  /** Note written by the AI tutor (save_note_to_map / Save lesson), not by the learner. Not auto-retrieved. */
  aiWritten?: boolean
}

export interface KbHit extends KbDoc {
  score: number
  snippet: string
}

export interface SearchOptions {
  /** Keep docs of this course plus course-neutral ('any') docs. */
  course?: CourseId
  /** Max hits (default 5). */
  k?: number
  kinds?: KbDoc['kind'][]
}

/** Opaque BM25 index. */
export interface KbIndex {
  docs: KbDoc[]
  /** per doc: term -> weighted term frequency (title counts TITLE_WEIGHT times) */
  tf: Map<string, number>[]
  len: number[]
  avgLen: number
  /** term -> number of docs containing it */
  df: Map<string, number>
  /** per doc: normalised exact keys */
  exact: string[][]
}

// =====================================================================================
// Tokenizer
// =====================================================================================

const STOP = new Set(
  'a an the of and or to in on at for by with from as is are was were be been it its this that these those vs versus what which who how why when where do does did i me my you your we can could should would will about into than then so not no if but also use used using between difference explain tell'.split(
    ' ',
  ),
)

const CJK_RE = /[぀-ゟ゠-ヿ㐀-䶿一-鿿豈-﫿々ー]/u
const KANJI_RE = /[㐀-䶿一-鿿豈-﫿々]/u
const LATIN_RE = /[\p{L}\p{N}]/u

/** Light English stemmer: plurals, -ing/-ed, British -isation/-ise spellings. Applied to docs and queries alike. */
export function stem(w: string): string {
  if (w.length <= 3 || /\d/.test(w)) return w
  let s = w.replace(/isation(s?)$/, 'ization$1').replace(/ise(s|d)?$/, 'ize$1')
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y'
  else if (s.endsWith('s') && !s.endsWith('ss') && !s.endsWith('us') && !s.endsWith('is')) s = s.slice(0, -1)
  for (const suf of ['ing', 'ed']) {
    if (s.endsWith(suf) && s.length - suf.length >= 4) {
      s = s.slice(0, -suf.length)
      // overfitting -> overfitt -> overfit
      if (/([^aeiouls])\1$/.test(s)) s = s.slice(0, -1)
      break
    }
  }
  return s
}

/**
 * Tokenise text for BM25.
 * - NFKC, lowercase, katakana -> hiragana.
 * - Latin/digit runs: word tokens (stop-words dropped, light stemming).
 * - Japanese runs (kana/kanji): character bigrams, plus each kanji as a unigram (so a one-kanji word
 *   such as 雷 still matches inside a sentence). A one-character kana run yields that character.
 */
export function tokenize(input: string): string[] {
  // "A*" would lose its star (and "a" is a stop-word), so spell it as one token first.
  const s = toHiragana(input.normalize('NFKC').toLowerCase()).replace(/(^|[^\p{L}\p{N}])a\s?\*/gu, '$1astar ')
  const out: string[] = []
  let latin = ''
  let cjk: string[] = []
  const flushLatin = () => {
    if (latin && !STOP.has(latin)) out.push(stem(latin))
    latin = ''
  }
  const flushCjk = () => {
    if (cjk.length === 1) out.push(cjk[0])
    for (let i = 0; i + 1 < cjk.length; i++) out.push(cjk[i] + cjk[i + 1])
    for (const ch of cjk) if (KANJI_RE.test(ch) && cjk.length > 1) out.push(ch)
    cjk = []
  }
  for (const ch of s) {
    if (CJK_RE.test(ch)) {
      flushLatin()
      cjk.push(ch)
    } else if (LATIN_RE.test(ch)) {
      flushCjk()
      latin += ch
    } else {
      flushLatin()
      flushCjk()
    }
  }
  flushLatin()
  flushCjk()
  return out
}

// =====================================================================================
// Documents
// =====================================================================================

const GLOSSARY_SOURCE = 'Oatosama tag glossary (hand-written summary; see the cited sources on each card)'
const GUIDE_SOURCE = 'Oatosama app guide'
export const NOTE_SOURCE = 'Your Knowledge Map'
export const AI_NOTE_SOURCE = 'AI-written note in your Knowledge Map (Oato-sensei; not checked)'
/** First line the tutor writes into every note it saves, so its own output is never mistaken for the learner's words. */
export const AI_NOTE_MARK = 'Written by Oato-sensei (AI)'
export const isAiWrittenNote = (body: string) => body.includes(AI_NOTE_MARK)

const glossaries: Record<CourseId, Record<string, string>> = { ja: jaFunctionGlossary, ai: aiProblemGlossary }

function glossLine(course: CourseId, tag: string): string {
  const g = glossaries[course][tag]
  return g ? `${tag} (${g.replace(/\.$/, '')})` : tag
}

/** Romaji slug of a JA card id: 'ja-n3-wake-ni-wa-ikanai' -> 'wake ni wa ikanai'. */
function romajiOf(card: Card): string | undefined {
  if (card.course !== 'ja') return undefined
  return card.id.replace(/^ja-n[0-9]-/, '').replace(/-/g, ' ')
}

function cardDoc(card: Card): KbDoc {
  const title = card.reading && normalize(card.reading) !== normalize(card.name) ? `${card.name} (${card.reading})` : card.name
  const romaji = romajiOf(card)
  const lines = [
    `${card.name}${card.level ? ` [JLPT ${card.level}]` : ''}: ${card.meaning}.`,
    card.example ? `Example: ${card.example}` : '',
    `Function: ${card.tags.map((t) => glossLine(card.course, t)).join('; ')}.`,
    `Rule: ${card.rule.text}`,
    `Accepted answers: ${card.answers.join(', ')}.`,
    romaji ? `Romaji: ${romaji}.` : '',
  ]
  return {
    id: `card:${card.id}`,
    course: card.course,
    kind: 'card',
    title,
    text: lines.filter(Boolean).join('\n'),
    source: card.rule.source,
    ref: card.id,
    keys: [card.name, ...(card.reading ? [card.reading] : []), ...card.answers, ...(romaji ? [romaji] : [])],
  }
}

function glossaryDocs(course: CourseId): KbDoc[] {
  const deck = decks[course]
  return Object.entries(glossaries[course]).map(([tag, gloss]) => {
    const cards = deck.cards.filter((c) => c.tags.includes(tag)).map((c) => c.name)
    const weak = deck.enemies.filter((e) => e.weakTo.includes(tag)).map((e) => e.name)
    const resist = deck.enemies.filter((e) => e.resist.includes(tag)).map((e) => e.name)
    const lines = [
      `${tag}: ${gloss}`,
      cards.length ? `Cards with this ${course === 'ja' ? 'function' : 'fix'}: ${cards.join(', ')}.` : '',
      weak.length ? `Enemies weak to it: ${weak.join(', ')}.` : '',
      resist.length ? `Enemies that resist it: ${resist.join(', ')}.` : '',
    ]
    return {
      id: `glossary:${course}:${tag}`,
      course,
      kind: 'glossary' as const,
      title: tag.replace(/-/g, ' '),
      text: lines.filter(Boolean).join('\n'),
      source: GLOSSARY_SOURCE,
      ref: tag,
      keys: [tag],
    }
  })
}

function enemyDoc(e: Enemy): KbDoc {
  const lines = [
    `${e.name}${e.boss ? ' (boss)' : ''}${e.level ? ` [JLPT ${e.level}]` : ''}.`,
    e.hint ? `Hint: ${e.hint}` : '',
    `Weak to: ${e.weakTo.map((t) => glossLine(e.course, t)).join('; ')}.`,
    e.resist.length ? `Resists: ${e.resist.map((t) => glossLine(e.course, t)).join('; ')}.` : '',
    `Moves: ${e.intents.map((i) => i.label).join('; ')}.`,
    `Rule: ${e.rule.text}`,
  ]
  return {
    id: `enemy:${e.id}`,
    course: e.course,
    kind: 'enemy',
    title: e.name,
    text: lines.filter(Boolean).join('\n'),
    source: e.rule.source,
    ref: e.id,
    keys: [e.name],
  }
}

/**
 * A few AI concept definitions that no single card covers but learners ask about directly
 * ("what is overfitting?", "explain backpropagation"). AI-assisted summaries of the cited chapters,
 * kept short; the cards remain the main sources.
 */
const DL_BOOK = 'Goodfellow, Bengio & Courville, Deep Learning (2016)'
const CONCEPTS: Array<{ slug: string; title: string; text: string; chapter: string; keys: string[] }> = [
  {
    slug: 'overfitting',
    title: 'overfitting (concept)',
    text: 'Overfitting: the model fits the training data, including its noise, so well that it does worse on new data. Sign: training error keeps falling while validation/test error rises, a large gap between them. Typical fixes: more or augmented data, regularization (L2 weight decay, dropout), early stopping, a simpler model. Cards: Dropout, L2 Weight Decay, Early Stopping, Data Augmentation.',
    chapter: 'Ch. 5.2 and Ch. 7',
    keys: ['overfitting', 'overfit', 'memorising the training data'],
  },
  {
    slug: 'underfitting',
    title: 'underfitting (concept)',
    text: 'Underfitting: the model is too simple (or trained too little) to capture the pattern, so even the training error stays high. Typical fixes: more capacity (more parameters or layers), better features, less regularization. Cards: Add Capacity, Feature Engineering.',
    chapter: 'Ch. 5.2',
    keys: ['underfitting', 'underfit'],
  },
  {
    slug: 'backpropagation',
    title: 'backpropagation (concept)',
    text: 'Backpropagation: the algorithm that computes the gradient of the loss with respect to every weight of a neural network by applying the chain rule layer by layer, from the output back to the input. Gradient descent then uses these gradients to update the weights. Gradients that shrink on the way back are the vanishing-gradient problem. Cards: Gradient Descent, ReLU, Residual Connection.',
    chapter: 'Ch. 6.5',
    keys: ['backpropagation', 'backprop', 'chain rule'],
  },
]

function conceptDocs(): KbDoc[] {
  return CONCEPTS.map((c) => ({
    id: `concept:ai:${c.slug}`,
    course: 'ai' as const,
    kind: 'glossary' as const,
    title: c.title,
    text: c.text,
    source: `Oatosama concept note (AI-assisted summary of ${DL_BOOK}, ${c.chapter})`,
    ref: c.slug,
    keys: c.keys,
  }))
}

const GUIDES: Omit<KbDoc, 'source' | 'kind' | 'course'>[] = [
  {
    id: 'guide:how-to-play',
    title: 'How to play (card roguelite)',
    text: [
      'Play is a card roguelite: 3 floors of fights with a boss on floor 3. You have 60 HP, 3 energy per turn and a hand of 5 cards.',
      'Cast a card by typing or speaking its incantation: for Japanese, complete the example sentence with the grammar pattern or word; for AI, name the technique. A wrong answer fizzles the card.',
      'Damage is x2 against an enemy weakness, x0.5 against a resistance, x1.5 if the card answers the enemy demand, x1.25 for a quick cast under 4 seconds, and +3 for a combo.',
      'Weaknesses are hidden until you hit them. Press H for a hint. Every card and enemy rule is cited to a published source.',
    ].join('\n'),
  },
  {
    id: 'guide:tutor',
    title: 'How the AI tutor Oato-sensei works',
    text: [
      'AI Class is a tutor called Oato-sensei, run by a large language model through OpenRouter on the server; the API key never reaches the browser.',
      'Before each answer the app retrieves the most relevant documents from the knowledge base (cards, tag glossary, enemies, guides and your own Knowledge Map notes) with BM25 search (retrieval-augmented generation, RAG) and puts them in the prompt as numbered sources [S1], [S2].',
      'A relevance filter drops hits that only share generic words with the question, and for Japanese, cards above your JLPT level are left out unless you name them. A short follow-up such as "Why?" is searched together with your previous question.',
      'The tutor is told to answer from those sources, cite them, and say "I am not sure, that is not in my notes" when they do not cover a question. Any [S#] citation that does not match a retrieved source is removed in code before you see the answer.',
      'It can use five tools that run in your browser: search the knowledge base, read your learner profile (weak cards from the game), start a Rapid Fire quiz, save cards to your focus deck for the next Play run, and save a note to your Knowledge Map. "How I answered" shows every retrieval and tool call.',
      'Without an API key, or in the static preview, a rule-based offline demo answers instead: it runs the same retrieval and tools but only stitches together retrieved text, and every reply starts with [offline demo].',
    ].join('\n'),
  },
  {
    id: 'guide:knowledge-map',
    title: 'Knowledge Map (notes and links)',
    text: [
      'The Knowledge Map is an Obsidian-like graph. Cards you land twice in a run unlock as nodes linked to their course and to cards sharing a tag.',
      'You can write notes in markdown with [[wikilinks]], embed videos and build mind maps. The tutor can save a lesson summary as a note.',
      'Your notes are searched by the tutor too, so it can remind you of what you wrote. Notes you write are your own words and are not checked for accuracy.',
      'Notes saved from AI Class are marked "Written by Oato-sensei (AI)", labelled AI-written and never retrieved automatically, so AI output is not reused as evidence.',
    ].join('\n'),
  },
  {
    id: 'guide:sources-limits',
    title: 'Where the knowledge comes from and its limits',
    text: [
      'Japanese cards follow JLPT N3 and N2 grammar and vocabulary and cite Makino & Tsutsui dictionaries, the 新完全マスター series and the 敬語の指針 guidelines.',
      'AI cards cite Russell & Norvig, Goodfellow et al. Deep Learning, Bishop PRML, Sutton & Barto and original papers.',
      'The entries were curated by hand for this app, partly with AI assistance (drafting card text, glossary lines, these guides and a few concept notes), then reviewed by the team. Citations name the book and chapter or entry, but page numbers were not verified against the books.',
      'Coverage of N3 and N2 is partial. Search is lexical (BM25), not semantic, so a question using words that appear in no document can miss the right card.',
    ].join('\n'),
  },
]

function guideDocs(): KbDoc[] {
  return GUIDES.map((g) => ({ ...g, course: 'any' as const, kind: 'guide' as const, source: GUIDE_SOURCE }))
}

/** All built-in documents: one per card, glossary tag, enemy, plus app guides. Deterministic order and ids. */
export function buildCoreDocs(): KbDoc[] {
  const out: KbDoc[] = []
  for (const course of ['ja', 'ai'] as const) {
    const deck = decks[course]
    out.push(...deck.cards.map(cardDoc))
    out.push(...glossaryDocs(course))
    out.push(...deck.enemies.map(enemyDoc))
    if (course === 'ai') out.push(...conceptDocs())
  }
  out.push(...guideDocs())
  return out
}

/** Strip markdown noise so snippets read cleanly: [[Link]] -> Link, headings, emphasis. */
function plainMarkdown(md: string): string {
  return md
    .replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`>]/g, '')
    .trim()
}

/**
 * The learner's Knowledge Map notes as documents. Card nodes are skipped unless the learner wrote
 * something in them (the card itself is already a core doc). Empty notes are skipped.
 */
export function notesToDocs(nodes: KnowledgeNode[]): KbDoc[] {
  const out: KbDoc[] = []
  for (const n of nodes) {
    const body = plainMarkdown(n.body ?? '')
    if (!body && n.kind !== 'video') continue
    if (n.kind === 'card' && !body) continue
    const text = [body, n.videoUrl ? `Video: ${n.videoUrl}` : ''].filter(Boolean).join('\n')
    if (!text) continue
    const ai = isAiWrittenNote(n.body ?? '')
    out.push({
      id: `note:${n.id}`,
      course: n.course ?? 'any',
      kind: 'note',
      title: n.title,
      text,
      source: ai ? AI_NOTE_SOURCE : NOTE_SOURCE,
      ref: n.id,
      keys: [n.title],
      ...(ai ? { aiWritten: true } : {}),
    })
  }
  return out
}

// =====================================================================================
// Index + search (BM25)
// =====================================================================================

const K1 = 1.2
const B = 0.75
const TITLE_WEIGHT = 3
const EXACT_BONUS = 12
const CONTAINS_BONUS = 4

const isCjkKey = (k: string) => CJK_RE.test(k)

export function createIndex(docs: KbDoc[]): KbIndex {
  const tf: Map<string, number>[] = []
  const len: number[] = []
  const df = new Map<string, number>()
  const exact: string[][] = []
  for (const d of docs) {
    const m = new Map<string, number>()
    const titleToks = tokenize(d.title)
    const textToks = tokenize(d.text)
    for (const t of textToks) m.set(t, (m.get(t) ?? 0) + 1)
    for (const t of titleToks) m.set(t, (m.get(t) ?? 0) + TITLE_WEIGHT)
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1)
    tf.push(m)
    len.push(textToks.length + titleToks.length * TITLE_WEIGHT)
    const keys = new Set([d.title, ...(d.keys ?? [])].map(normalize).filter(Boolean))
    exact.push([...keys])
  }
  const avgLen = len.length ? len.reduce((a, b) => a + b, 0) / len.length : 0
  return { docs, tf, len, avgLen, df, exact }
}

/** Sentence-ish units used for snippets. */
function sentences(text: string): string[] {
  return text
    .split(/\n|(?<=[.!?。！？])\s*/u)
    .map((s) => s.trim())
    .filter(Boolean)
}

const SNIPPET_MAX = 220

function makeSnippet(text: string, qTokens: Set<string>): string {
  const sents = sentences(text)
  if (!sents.length) return ''
  let best = 0
  let bestScore = -1
  sents.forEach((s, i) => {
    const toks = new Set(tokenize(s))
    let sc = 0
    for (const t of qTokens) if (toks.has(t)) sc++
    if (sc > bestScore) {
      bestScore = sc
      best = i
    }
  })
  // Window: best sentence plus the next one if it still fits.
  let snip = sents[best]
  if (best + 1 < sents.length && snip.length + sents[best + 1].length + 1 <= SNIPPET_MAX) snip += ' ' + sents[best + 1]
  return snip.length > SNIPPET_MAX ? snip.slice(0, SNIPPET_MAX - 1) + '…' : snip
}

export function search(index: KbIndex, query: string, opts: SearchOptions = {}): KbHit[] {
  const k = opts.k ?? 5
  const qNorm = normalize(query)
  const qToks = tokenize(query)
  if (!qNorm || k <= 0) return []
  const qSet = new Set(qToks)
  const N = index.docs.length
  const hits: KbHit[] = []
  index.docs.forEach((d, i) => {
    if (opts.course && d.course !== opts.course && d.course !== 'any') return
    if (opts.kinds && !opts.kinds.includes(d.kind)) return
    let score = 0
    const m = index.tf[i]
    const norm = 1 - B + (B * index.len[i]) / (index.avgLen || 1)
    for (const t of qSet) {
      const f = m.get(t)
      if (!f) continue
      const n = index.df.get(t) ?? 0
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5))
      score += (idf * (f * (K1 + 1))) / (f + K1 * norm)
    }
    // Exact name/answer match ranks the doc first; a key inside a longer query gets a smaller lift.
    let bonus = 0
    for (const key of index.exact[i]) {
      if (key === qNorm) {
        bonus = EXACT_BONUS
        break
      }
      const minLen = isCjkKey(key) ? 2 : 4
      if (key.length >= minLen && qNorm.includes(key)) bonus = Math.max(bonus, CONTAINS_BONUS)
    }
    score += bonus
    if (score <= 0) return
    hits.push({ ...d, score, snippet: makeSnippet(d.text, qSet) })
  })
  hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return hits.slice(0, k)
}

export function kbStats(docs: KbDoc[]): {
  total: number
  byKind: Record<string, number>
  byCourse: Record<string, number>
  sources: string[]
} {
  const byKind: Record<string, number> = {}
  const byCourse: Record<string, number> = {}
  const sources = new Set<string>()
  for (const d of docs) {
    byKind[d.kind] = (byKind[d.kind] ?? 0) + 1
    byCourse[d.course] = (byCourse[d.course] ?? 0) + 1
    sources.add(d.source)
  }
  return { total: docs.length, byKind, byCourse, sources: [...sources].sort() }
}
