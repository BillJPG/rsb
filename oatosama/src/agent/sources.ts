// Retrieval helpers: automatic retrieval before the first model call, and the [S#] source registry
// shared by auto-retrieval and the search_knowledge_base tool so labels stay stable within one answer.
import { cardById } from '../content'
import { normalize } from '../lib/match'
import type { CourseId, JlptLevel } from '../types'
import { search, tokenize, type KbHit, type KbIndex } from './kb'
import type { LabeledHit } from './types'

/** Max characters of one source's text given to the model. */
export const SOURCE_TEXT_CAP = 480

export class SourceRegistry {
  private hits: LabeledHit[] = []
  /** Adds hits (deduped by doc id) and returns them with their [S#] labels. */
  add(hits: KbHit[]): LabeledHit[] {
    return hits.map((h) => {
      const prev = this.hits.find((x) => x.id === h.id)
      if (prev) return prev
      const lh: LabeledHit = { ...h, label: `S${this.hits.length + 1}` }
      this.hits.push(lh)
      return lh
    })
  }
  list(): LabeledHit[] {
    return [...this.hits]
  }
  has(label: string): boolean {
    return this.hits.some((h) => h.label === label)
  }
}

/** One source as the model sees it. */
export function formatSource(h: LabeledHit): string {
  const text = h.text.replace(/\s+/g, ' ').trim()
  return `[${h.label}] ${h.title} (${h.kind}${h.course !== 'any' ? `, ${h.course}` : ''}; source: ${h.source})\n${text.length > SOURCE_TEXT_CAP ? text.slice(0, SOURCE_TEXT_CAP) + '…' : text}`
}

export function formatSourcesBlock(hits: LabeledHit[]): string {
  return hits.length ? hits.map(formatSource).join('\n\n') : '(no matching sources were found in the knowledge base)'
}

/** Strips app stage directions so they are not used as retrieval queries. */
export function retrievalQuery(text: string): string {
  const t = text.trim()
  if (!t.startsWith('(Stage direction:')) return t.slice(0, 300)
  // Rapid Fire feedback: retrieve the missed cards so the feedback is grounded in the card data.
  const misses = [...t.matchAll(/^MISS (.+?) \(/gm)].map((m) => m[1])
  return misses.join(' ')
}

/**
 * Automatic retrieval on the learner's message (runs before the first model call).
 * Keeps the top k relevant hits for the course (see relevantHits), drops cards above the learner's
 * JLPT level unless the learner named them, and skips AI-written notes (the tutor's own earlier
 * output is not evidence; the search tool can still find them, labelled as AI-written).
 */
export function retrieveForTutor(index: KbIndex, text: string, course: CourseId, k = 4, level?: JlptLevel): KbHit[] {
  const q = retrievalQuery(text)
  if (!q) return []
  return searchRelevant(index, q, course, k + 2, level)
    .filter((h) => !h.aiWritten)
    .slice(0, k)
}

/** search() + relevance filter + level filter, still returning up to k hits. Shared by auto-retrieval and the search tool. */
export function searchRelevant(index: KbIndex, query: string, course: CourseId, k = 4, level?: JlptLevel): KbHit[] {
  return atLevel(query, relevantHits(query, search(index, query, { course, k: k + 3 })), level).slice(0, k)
}

/**
 * Words that appear in almost every tutor question ("what does this grammar pattern mean?") and so
 * say nothing about which document is relevant. They still count for BM25 ranking, but not as
 * evidence that a hit covers the question.
 */
const GENERIC = new Set(
  tokenize(
    'what does do how why when which who mean means meaning grammar pattern patterns word words say says said explain explanation example examples sentence ' +
      'difference different differ compare japanese english model models use used using write their them they tell show give me please question answer ' +
      'thing things way about some any is are another again one other ok okay yes thanks thank',
  ),
)

const CJK_CHAR = /[\u3040-\u30ff\u3400-\u9fff]/u

/** Query terms that can say which document is relevant (tokenize minus GENERIC). */
export function contentTerms(text: string): string[] {
  return [...new Set(tokenize(text))].filter((t) => !GENERIC.has(t) && (t.length > 1 || CJK_CHAR.test(t)))
}

const LATIN_TERM = /^[\p{L}\p{N}]+$/u

/**
 * Names of a card or glossary document, each as its token list: title, exact keys and, for cards,
 * their tags (e.g. "hearsay", "simple-model" → [simple, model]). Only Latin-script names count:
 * Japanese is tokenised into character bigrams, and a bigram such as って also occurs inside unrelated
 * patterns (〜をめぐって), so Japanese hits still need the coverage rule in relevantHits.
 */
function nameTokenLists(h: KbHit): string[][] {
  // Enemy, guide and note titles are flavour ("Rain Woman"), not topics: they need the coverage rule.
  if (h.kind !== 'card' && h.kind !== 'glossary') return []
  const card = h.kind === 'card' && h.ref ? cardById(h.ref) : undefined
  const tags = card?.tags ?? (h.kind === 'glossary' && h.ref ? [h.ref] : [])
  return [h.title, ...(h.keys ?? []), ...tags.map((t) => t.replace(/-/g, ' '))]
    .filter((n) => !CJK_CHAR.test(n))
    .map((n) => tokenize(n.replace(/\(concept\)/, '')))
    .filter((toks) => toks.length > 0 && toks.every((t) => LATIN_TERM.test(t)))
}

/** True when the query contains every word of one of the hit's names, and one of them is a content word. */
function namedInQuery(h: KbHit, queryTokens: Set<string>, content: string[]): boolean {
  return nameTokenLists(h).some((toks) => toks.every((t) => queryTokens.has(t)) && toks.some((t) => content.includes(t) && t.length >= 4))
}

/**
 * Drops hits that only share stray words with the query (BM25 returns *something* for almost any
 * query: "who won the 2022 world cup" matches a card on "world", "what does the grammar pattern
 * 〜をめぐって mean?" matches a guide on "grammar pattern"). Only content words count. A hit is kept when
 *  - the query contains one of its names in full (title / key / card tag, e.g. "hearsay" → the hearsay
 *    glossary and the そうだ card, even in a paraphrase that never names the card; "simple" alone does
 *    not name the "simple model" tag), or
 *  - it covers at least two content words, or more than half of them,
 * and it scores ≥ 30% of the best kept hit.
 */
export function relevantHits(query: string, hits: KbHit[]): KbHit[] {
  const qt = contentTerms(query)
  if (!qt.length || !hits.length) return []
  const qAll = new Set(tokenize(query))
  const kept = hits.filter((h) => {
    if (namedInQuery(h, qAll, qt)) return true
    const ht = new Set(tokenize(`${h.title} ${h.text} ${(h.keys ?? []).join(' ')}`))
    const m = qt.filter((t) => ht.has(t)).length
    return m >= 2 || m / qt.length > 0.5
  })
  const top = kept[0]?.score ?? 0
  return kept.filter((h) => h.score >= top * 0.3)
}

/** Words that make a short message lean on the previous turn ("Why?", "give me another example"). */
const REFERS_BACK = /\b(why|how come|it|that|this|those|these|them|another|again|more|example|examples|else|so)\b|それ|これ|なんで|どうして|もっと|他の/i

/**
 * Follow-up detection for multi-turn retrieval. A message is a follow-up when it has no content
 * words at all ("Why?", "give me another example"), or when it is short, refers back and has at
 * most one content word ("why does it happen?"). Stage directions are never follow-ups.
 */
export function isFollowUp(text: string): boolean {
  const t = text.trim()
  if (!t || t.startsWith('(Stage direction:')) return false
  const n = contentTerms(t).length
  if (n === 0) return true
  return n <= 1 && t.length <= 40 && REFERS_BACK.test(t) && !/^(what|who) (is|are)\b/i.test(t)
}

/**
 * The query used for automatic retrieval: the message itself, or for a follow-up the previous
 * learner question plus the message, so "Why?" after "What is overfitting?" still finds overfitting.
 */
export function followUpQuery(text: string, previousQuestion?: string): { query: string; followUp: boolean } {
  const prev = previousQuestion?.trim()
  if (prev && !prev.startsWith('(Stage direction:') && isFollowUp(text)) return { query: `${prev.slice(0, 200)} ${text.trim()}`.slice(0, 300), followUp: true }
  return { query: text, followUp: false }
}

const LEVEL_RANK: Record<JlptLevel, number> = { N3: 3, N2: 2 }

/**
 * Level check (Japanese): an N3 learner should get N3 cards, so cards above the learner's level are
 * dropped unless the learner named that card in the question (then they asked for it on purpose).
 */
export function atLevel(query: string, hits: KbHit[], level?: JlptLevel): KbHit[] {
  if (!level || !LEVEL_RANK[level]) return hits
  const q = normalize(query)
  return hits.filter((h) => {
    const card = h.kind === 'card' && h.ref ? cardById(h.ref) : undefined
    if (!card?.level || LEVEL_RANK[card.level] >= LEVEL_RANK[level]) return true
    return [card.name, card.reading ?? '', ...card.answers].map(normalize).some((key) => key.length >= 2 && q.includes(key))
  })
}

/** [S1] style labels used in a text, in order of first use. */
export function citationsIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\[(S\d{1,2})\]/g)) if (!out.includes(m[1])) out.push(m[1])
  return out
}

/** Removes citations that do not point at a retrieved source (the model must never invent them). */
export function enforceCitations(text: string, reg: { has: (l: string) => boolean }): { text: string; kept: string[]; removed: string[] } {
  const removed: string[] = []
  const cleaned = text.replace(/\s?\[(S\d{1,2})\]/g, (all, l: string) => {
    if (reg.has(l)) return all
    if (!removed.includes(l)) removed.push(l)
    return ''
  })
  return { text: cleaned, kept: citationsIn(cleaned), removed }
}
