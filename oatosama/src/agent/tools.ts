// The tutor's tools. Each has an OpenAI-style JSON schema (sent to the model), validated arguments
// and a local executor that runs in the browser against the store + knowledge base.
// Executors never throw: bad input or failures come back as { ok:false } results the model can read.
import { decks } from '../content'
import type { Card, CourseId, JlptLevel } from '../types'
import { AI_NOTE_MARK, isAiWrittenNote, type KbIndex } from './kb'
import { SourceRegistry, formatSource, searchRelevant } from './sources'
import type { JsonSchema, LabeledHit, LearnerProfile, ToolSchema } from './types'
import { validateArgs } from './validate'
import { FOCUS_DECK_MAX, playLink } from './agentStore'

export interface ToolContext {
  course: CourseId
  index: KbIndex
  profile: () => LearnerProfile
  /** UI action: opens Rapid Fire with these cards (empty = let Rapid Fire pick the weak cards). */
  startPractice: (cards: Card[]) => void
  getFocusDeck: () => string[]
  setFocusDeck: (ids: string[]) => void
  /** Creates a Knowledge Map note; returns its node id. */
  saveNote: (note: { title: string; body: string }) => string
}

export interface ToolResult {
  ok: boolean
  /** What the model reads (kept short). */
  content: string
  /** One line for the "How I answered" trace. */
  summary: string
  hits?: LabeledHit[]
}

interface ToolDef {
  name: string
  description: string
  parameters: JsonSchema
  run: (args: Record<string, unknown>, ctx: ToolContext, reg: SourceRegistry) => ToolResult
}

const MAX_RESULT = 1800
const cap = (s: string) => (s.length > MAX_RESULT ? s.slice(0, MAX_RESULT) + '…' : s)
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/^[〜~]/, '').replace(/\s+/g, ' ').trim()

/** Resolve card ids (or exact card names, which models sometimes send) within a course. */
export function resolveCards(refs: string[], course: CourseId): { cards: Card[]; unknown: string[] } {
  const cards: Card[] = []
  const unknown: string[] = []
  for (const r of refs) {
    const c = decks[course].cards.find((x) => x.id === r) ?? decks[course].cards.find((x) => norm(x.name) === norm(r))
    if (c) {
      if (!cards.includes(c)) cards.push(c)
    } else unknown.push(r)
  }
  return { cards, unknown }
}

const cardIdsSchema = (min: number, max: number): JsonSchema => ({
  type: 'array',
  description: 'Card ids from the sources or learner profile (e.g. "ja-n3-rashii").',
  items: { type: 'string', minLength: 1, maxLength: 60 },
  minItems: min,
  maxItems: max,
})

const TOOLS: ToolDef[] = [
  {
    name: 'search_knowledge_base',
    description:
      "Search Oatosama's knowledge base (the game's cards with their cited rules, tag glossaries, enemies, app guides and the learner's own Knowledge Map notes). Returns sources labelled [S#] that you can cite.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look up, e.g. "らしい hearsay vs そうだ".', minLength: 1, maxLength: 200 },
        course: { type: 'string', enum: ['ja', 'ai'], description: 'Restrict to one course (defaults to the current class).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    run: (a, ctx, reg) => {
      const course = (a.course as CourseId | undefined) ?? ctx.course
      const level = course === 'ja' ? (ctx.profile().level as JlptLevel | undefined) : undefined
      const hits = reg.add(searchRelevant(ctx.index, String(a.query), course, 4, level))
      if (!hits.length) return { ok: true, content: 'No matching sources. Say you are not sure rather than guessing.', summary: `"${a.query}" → no hits`, hits }
      return { ok: true, content: cap(hits.map(formatSource).join('\n\n')), summary: `"${a.query}" → ${hits.map((h) => `${h.label} ${h.title}`).join(', ')}`, hits }
    },
  },
  {
    name: 'get_learner_profile',
    description: "Get the learner's level, weakest cards (with accuracy), last runs and current focus. Use it to personalise practice.",
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run: (_a, ctx) => {
      const p = ctx.profile()
      const w = p.weakCards.map((c) => `${c.name} ${Math.round(c.accuracy * 100)}%`).join(', ')
      return { ok: true, content: cap(JSON.stringify(p)), summary: p.weakCards.length ? `weak: ${w}` : 'no weak cards recorded yet' }
    },
  },
  {
    name: 'make_practice_round',
    description: 'Start a 60-second Rapid Fire quiz in the app on the given cards (max 5). Omit card_ids to use the learner\'s weakest cards.',
    parameters: { type: 'object', properties: { card_ids: cardIdsSchema(0, 5) }, additionalProperties: false },
    run: (a, ctx) => {
      let { cards, unknown } = resolveCards((a.card_ids as string[] | undefined) ?? [], ctx.course)
      if (!cards.length) cards = resolveCards(ctx.profile().weakCards.map((c) => c.id), ctx.course).cards.slice(0, 5)
      ctx.startPractice(cards)
      const names = cards.map((c) => c.name).join(', ')
      return {
        ok: true,
        content: `Rapid Fire started${cards.length ? ` on: ${names}` : ' (no weak cards yet: the app picked cards at the learner\'s level)'}.${unknown.length ? ` Unknown ids ignored: ${unknown.join(', ')}.` : ''}`,
        summary: `Rapid Fire started (${cards.length ? names : 'app-picked cards'})`,
      }
    },
  },
  {
    name: 'add_to_focus_deck',
    description: `Save cards (max ${FOCUS_DECK_MAX}) to the learner's focus deck. The next Play run in this course seeds them into the starting deck (shuffled with the other cards, so they are not guaranteed to be in the first hand); the deck is used once. Newest cards are kept if there are more than ${FOCUS_DECK_MAX}.`,
    parameters: { type: 'object', properties: { card_ids: cardIdsSchema(1, FOCUS_DECK_MAX) }, required: ['card_ids'], additionalProperties: false },
    run: (a, ctx) => {
      const { cards, unknown } = resolveCards(a.card_ids as string[], ctx.course)
      if (!cards.length) return { ok: false, content: `None of these are cards of this course: ${unknown.join(', ')}. Search the knowledge base for the right card ids.`, summary: 'no valid card ids' }
      const deck = [...new Set([...ctx.getFocusDeck(), ...cards.map((c) => c.id)])].slice(-FOCUS_DECK_MAX)
      ctx.setFocusDeck(deck)
      return {
        ok: true,
        content: `Focus deck now: ${deck.join(', ')}. They will be seeded into the starting deck of the next Play run in this course (or via this link: ${playLink(ctx.course, deck)}).${unknown.length ? ` Unknown ids ignored: ${unknown.join(', ')}.` : ''}`,
        summary: `focus deck += ${cards.map((c) => c.name).join(', ')}`,
      }
    },
  },
  {
    name: 'save_note_to_map',
    description: "Save a study note to the learner's Knowledge Map. Mention cards by name; they are linked as [[wikilinks]]. The note is marked as AI-written.",
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 60 },
        body: { type: 'string', description: 'Markdown, 40-200 words.', minLength: 1, maxLength: 3000 },
      },
      required: ['title', 'body'],
      additionalProperties: false,
    },
    run: (a, ctx, reg) => {
      const title = String(a.title).trim()
      const body = aiNoteBody(withCardLinks(String(a.body), ctx.course, reg.list()))
      const id = ctx.saveNote({ title, body })
      return { ok: true, content: `Saved note "${title}" (node ${id}) to the Knowledge Map.`, summary: `note "${title}" saved` }
    },
  },
]

/** Marks a note as written by the tutor (first line), so it is never indexed as the learner's own words. */
export function aiNoteBody(body: string): string {
  return isAiWrittenNote(body) ? body : `_${AI_NOTE_MARK}: check it against the cited cards._\n\n${body.trim()}`
}

/** Adds [[Card Name]] links for cards the note mentions (or that were cited) and are not linked yet. */
export function withCardLinks(body: string, course: CourseId, cited: LabeledHit[] = []): string {
  const linked = new Set([...body.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]))
  const mentioned = decks[course].cards.filter((c) => body.includes(c.name) || (c.name.replace(/^〜/, '').length >= 3 && body.includes(c.name.replace(/^〜/, ''))))
  const fromSources = cited.filter((h) => h.kind === 'card' && h.ref).map((h) => decks[course].cards.find((c) => c.id === h.ref)).filter((c): c is Card => !!c)
  const add = [...new Set([...mentioned, ...fromSources])].filter((c) => !linked.has(c.name)).slice(0, 8)
  return add.length ? `${body.trim()}\n\nCards: ${add.map((c) => `[[${c.name}]]`).join(' · ')}` : body
}

export const TOOL_NAMES = TOOLS.map((t) => t.name)

/** Tool definitions in the OpenAI / OpenRouter `tools` format. */
export function toolSchemas(): ToolSchema[] {
  return TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
}

/** Validate and run one tool call. Never throws. */
export function executeTool(name: string, rawArgs: unknown, ctx: ToolContext, reg: SourceRegistry): ToolResult & { args: unknown } {
  const def = TOOLS.find((t) => t.name === name)
  if (!def) return { ok: false, args: rawArgs, content: `Unknown tool "${String(name).slice(0, 40)}". Available: ${TOOL_NAMES.join(', ')}.`, summary: 'unknown tool' }
  const v = validateArgs(def.parameters, rawArgs)
  if (!v.ok) return { ok: false, args: rawArgs, content: `Invalid arguments: ${v.error}. Fix them and try again.`, summary: `invalid args (${v.error})` }
  try {
    return { ...def.run(v.value, ctx, reg), args: v.value }
  } catch (e) {
    return { ok: false, args: v.value, content: 'The tool failed. Continue without it.', summary: `failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}
