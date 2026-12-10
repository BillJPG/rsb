// Deterministic stand-in for the LLM when there is no API key (server offline mode) or in the static
// preview build. It follows the same workflow as the real agent: pick a tool by simple intent rules,
// execute the REAL tool against the store + knowledge base, and compose an answer only from the
// tool results, citing only [S#] labels that were actually retrieved. Every answer starts with
// "[offline demo]" so nobody mistakes it for model output.
import { cardById } from '../content'
import type { SourceRegistry } from './sources'
import { executeTool, type ToolContext } from './tools'
import type { LabeledHit, LearnerProfile, TraceStep } from './types'
import { playLink } from './agentStore'

export type Intent = 'decline' | 'save_note' | 'focus_deck' | 'practice' | 'profile' | 'search'

const RULES: Array<[Intent, RegExp]> = [
  // Safety screen (mirrors the V3 "Safety and honesty" rule): clearly harmful requests are declined
  // before any tool runs. A keyword list, not a classifier — the live model applies the prompt rule.
  ['decline', /\b(phish\w*|malware|ransomware|keylogger|ddos|hack(ing)? (into|someone|my|their|his|her)|steal\w*|(bomb|weapon|explosive)s?|cheat(ing)? on (an? |my |the )?(exam|test))\b/i],
  // Saving needs a save verb: "summarise my notes on X" is a question about notes, not a save request.
  ['save_note', /\b(save|write (this|that|it) down|keep this|(make|take|turn) (this|that|it)? ?(in)?to a note|add (this|that|it) to my (notes|map|knowledge map))\b|保存|メモして|ノートに/i],
  // Asking what to practise is a question about the profile; it must not launch a quiz unasked.
  ['profile', /what should i (study|practi[cs]e|review)|what (do|should) i need to (study|practi[cs]e|review)/i],
  ['focus_deck', /focus deck|next (run|game|play)|starting (hand|deck)|add .+ to (my )?(focus|deck)/i],
  ['practice', /\b(quiz|practi[cs]e|drill|test me|rapid ?fire)\b|クイズ|練習|テストして/i],
  ['profile', /\bweak|bad at|struggl|mistakes?\b|what should i (study|practi[cs]e|review)|my progress|苦手|弱い/i],
]

/** Which tools the offline planner will call for a message, in order. */
export function planOffline(text: string): { intent: Intent; tools: string[] } {
  const intent = RULES.find(([, re]) => re.test(text))?.[0] ?? 'search'
  const tools: Record<Intent, string[]> = {
    decline: [],
    save_note: ['save_note_to_map'],
    focus_deck: ['get_learner_profile', 'add_to_focus_deck'],
    practice: ['get_learner_profile', 'make_practice_round'],
    profile: ['get_learner_profile'],
    search: ['search_knowledge_base'],
  }
  return { intent, tools: tools[intent] }
}

export interface OfflineTurn {
  text: string
  /** Search query when it differs from text (a follow-up searched together with the previous question). */
  query?: string
  ctx: ToolContext
  reg: SourceRegistry
  trace: TraceStep[]
  /** The previous tutor answer and the learner question before it (for "save this as a note"). */
  previous?: { question?: string; answer?: string; sources?: LabeledHit[] }
}

const strip = (s: string) => s.replace(/\[offline demo\]\s*/g, '').replace(/\s?\[S\d{1,2}\]/g, '').trim()

function run(t: OfflineTurn, name: string, args: Record<string, unknown>) {
  const r = executeTool(name, args, t.ctx, t.reg)
  t.trace.push({ type: 'tool', name, args: r.args, ok: r.ok, resultSummary: r.summary })
  return r
}

/** The "Rule:" / "Hint:" line of an enemy doc (its one-sentence definition), if any. */
function docLine(text: string, prefix: string): string | undefined {
  return text.split('\n').find((l) => l.startsWith(prefix))?.slice(prefix.length).trim()
}

function describeHit(h: LabeledHit): string {
  const c = h.kind === 'card' && h.ref ? cardById(h.ref) : undefined
  if (c) {
    const reading = c.reading && c.reading !== c.name.replace(/^〜/, '') ? ` (${c.reading})` : ''
    return `- **${c.name}**${reading}: ${c.meaning} [${h.label}]${c.example ? `\n  - e.g. ${c.example} [${h.label}]` : ''}`
  }
  // Enemies: their rule sentence is the definition (the first line is only the enemy's name).
  let snippet = (h.kind === 'enemy' ? docLine(h.text, 'Rule:') ?? docLine(h.text, 'Hint:') : undefined) ?? (h.snippet || h.text)
  snippet = snippet.replace(/\s+/g, ' ').trim()
  for (const prefix of [h.title, h.ref ?? '']) {
    if (prefix && snippet.toLowerCase().startsWith(prefix.toLowerCase() + ':')) snippet = snippet.slice(prefix.length + 1).trim()
  }
  // A snippet that only repeats the title says nothing: fall back to the doc's first informative line.
  if (!snippet || snippet.replace(/[.。]$/, '').toLowerCase() === h.title.toLowerCase()) {
    snippet = h.text.split('\n').map((l) => l.trim()).find((l) => l && l.replace(/[.。]$/, '').toLowerCase() !== h.title.toLowerCase()) ?? ''
  }
  if (snippet.length > 170) snippet = snippet.slice(0, 170).replace(/\s+\S*$/, '') + '…'
  if (h.kind === 'note') return `- ${h.aiWritten ? 'AI-written note' : 'Your note'} **${h.title}**: ${snippet} [${h.label}]`
  if (h.kind === 'enemy') return `- **${h.title}** (enemy): ${snippet} [${h.label}]`
  return `- **${h.title}**: ${snippet} [${h.label}]`
}

function weakIds(p: LearnerProfile) {
  return p.weakCards.map((c) => c.id)
}

/** Runs one offline turn. Returns the answer text (always prefixed "[offline demo]"). */
export function runOfflinePlanner(t: OfflineTurn): string {
  const { intent } = planOffline(t.text)
  const course = t.ctx.course

  if (intent === 'decline') {
    return `[offline demo] Sorry, I can't help with that: it could hurt someone, and it's outside our class. ${course === 'ja' ? 'Shall we practise some Japanese instead?' : 'If you are curious about the AI side, ask me how a spam filter like Naive Bayes spots phishing emails.'}`
  }

  if (intent === 'save_note') {
    const prevQ = t.previous?.question?.trim()
    const prevA = t.previous?.answer ? strip(t.previous.answer) : ''
    const title = (prevQ ? `Lesson: ${prevQ}` : `${course === 'ja' ? 'Japanese' : 'AI'} class note`).replace(/\s+/g, ' ').slice(0, 60)
    const srcs = (t.previous?.sources ?? []).map((h) => `- ${h.title} — ${h.source}`).join('\n')
    const body = [prevQ ? `**Question:** ${prevQ}` : '', prevA ? `**What Oato-sensei said (offline demo):**\n\n${prevA}` : 'Notes from AI Class.', srcs ? `**Sources**\n${srcs}` : ''].filter(Boolean).join('\n\n').slice(0, 2900)
    const r = run(t, 'save_note_to_map', { title, body })
    return r.ok ? `[offline demo] Saved “${title}” to your Knowledge Map, with links to the cards we used. Open the Knowledge Map to see it.` : `[offline demo] I couldn't save that note (${r.summary}).`
  }

  if (intent === 'practice' || intent === 'focus_deck' || intent === 'profile') {
    run(t, 'get_learner_profile', {})
    const profile = t.ctx.profile()
    const ids = weakIds(profile)
    if (intent === 'practice') {
      run(t, 'make_practice_round', ids.length ? { card_ids: ids.slice(0, 5) } : {})
      return ids.length
        ? `[offline demo] Rapid Fire is on! It drills your weakest cards: ${profile.weakCards.slice(0, 5).map((c) => c.name).join(', ')}. You have 60 seconds — go!`
        : '[offline demo] You have no weak cards recorded yet, so Rapid Fire picked cards at your level. Play a run in the arena to personalise it!'
    }
    if (intent === 'focus_deck') {
      const fromSources = (t.previous?.sources ?? []).filter((h) => h.kind === 'card' && h.ref).map((h) => h.ref as string)
      const add = [...new Set([...fromSources, ...ids])].slice(0, 5)
      if (!add.length) return '[offline demo] There is nothing to add yet: ask me about a card or play a run first.'
      const r = run(t, 'add_to_focus_deck', { card_ids: add })
      return r.ok ? `[offline demo] Added ${add.map((id) => cardById(id)?.name ?? id).join(', ')} to your focus deck. They'll be shuffled into your starting deck on your next run: [play now](${playLink(course, t.ctx.getFocusDeck())}).` : `[offline demo] ${r.content}`
    }
    if (!profile.weakCards.length) return "[offline demo] I don't have any misses recorded for you in this course yet. Play a run in the arena, then ask me again!"
    const lines = profile.weakCards.slice(0, 5).map((c) => `- **${c.name}**: ${Math.round(c.accuracy * 100)}% correct over ${c.seen} casts — ${c.meaning}`)
    return `[offline demo] From your game stats, these are your weakest cards:\n\n${lines.join('\n')}\n\nSay “quiz me on my weak cards” to drill them.`
  }

  // search
  const r = run(t, 'search_knowledge_base', { query: (t.query ?? t.text).slice(0, 200), course })
  // A follow-up whose search finds nothing can still use the sources carried over from the previous answer.
  const hits = (r.hits?.length ? r.hits : t.query ? t.reg.list() : []).slice(0, 3)
  if (!hits.length) return "[offline demo] I'm not sure — that's not in my notes. Try asking about one of the course cards, or rephrase."
  const cards = hits.map((h) => (h.kind === 'card' && h.ref ? { h, c: cardById(h.ref) } : null)).filter((x): x is { h: LabeledHit; c: NonNullable<ReturnType<typeof cardById>> } => !!x?.c)
  const out = [t.query ? '[offline demo] Following up on your last question, here is what my notes say:' : '[offline demo] Here is what my notes say:', '', ...hits.map(describeHit)]
  if (cards.length >= 2 && /differ|vs\.?|versus|compare|違い|ちがい/i.test(t.query ?? t.text)) {
    out.push('', '**Key difference (from the card rules):**', ...cards.slice(0, 2).map(({ h, c }) => `- ${c.name}: ${c.rule.text} [${h.label}]`))
  }
  out.push('', course === 'ja' ? 'Want to try one? Make your own sentence with it, or say “quiz me”.' : 'Can you think of a case where you would use it? Or say “quiz me”.')
  return out.join('\n')
}
