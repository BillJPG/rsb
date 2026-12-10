// Under each tutor answer: the transparency line, [S#] source chips (click → snippet + rule source +
// Knowledge Map link) and a collapsible "How I answered" agent trace.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { cardById } from '../content'
import { useStore } from '../store/useStore'
import type { LabeledHit, TraceStep } from '../agent/types'

const TOOL_LABEL: Record<string, string> = {
  search_knowledge_base: 'Searched the knowledge base',
  get_learner_profile: 'Read your learner profile',
  make_practice_round: 'Started a practice round',
  add_to_focus_deck: 'Updated your focus deck',
  save_note_to_map: 'Saved a note to your map',
}

function argsText(a: unknown): string {
  if (a == null) return ''
  const s = typeof a === 'string' ? a : JSON.stringify(a)
  return s === '{}' ? '' : s.length > 120 ? s.slice(0, 120) + '…' : s
}

export function TraceView({ trace }: { trace: TraceStep[] }) {
  return (
    <details className="agent-trace">
      <summary>How I answered ({trace.filter((t) => t.type === 'tool').length} tool call{trace.filter((t) => t.type === 'tool').length === 1 ? '' : 's'})</summary>
      <ol>
        {trace.map((t, i) => (
          <li key={i} className={`step ${t.type}${t.type === 'tool' && !t.ok ? ' fail' : ''}`}>
            {t.type === 'retrieval' && (
              <>
                <b>{t.auto ? 'Retrieved sources' : 'Search results'}</b> for “{t.query.length > 100 ? t.query.slice(0, 100) + '…' : t.query}”
                {t.followUp === 'question' ? ' (follow-up: searched together with your previous question)' : t.followUp === 'sources' ? " (follow-up: reusing the previous answer's sources)" : ''}:{' '}
                {t.hits.length ? t.hits.map((h) => `[${h.label}] ${h.title}`).join(', ') : 'nothing relevant'}
              </>
            )}
            {t.type === 'tool' && (
              <>
                <b>{TOOL_LABEL[t.name] ?? t.name}</b> <code>{t.name}({argsText(t.args)})</code> → {t.resultSummary}
              </>
            )}
            {t.type === 'answer' && (
              <>
                <b>Answered</b> with prompt {t.promptVersion.toUpperCase()} · {t.offline ? 'offline demo planner (no LLM)' : t.model}
                {t.citations.length ? ` · cites ${t.citations.map((c) => `[${c}]`).join(' ')}` : ' · no citations'}
                {t.removedCitations.length > 0 && ` · removed unknown ${t.removedCitations.map((c) => `[${c}]`).join(' ')}`}
              </>
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}

export function SourceChips({ sources }: { sources: LabeledHit[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const nodes = useStore((s) => s.nodes)
  if (!sources.length) return null
  const sel = sources.find((s) => s.label === open)
  const card = sel?.kind === 'card' && sel.ref ? cardById(sel.ref) : undefined
  const nodeId = sel ? (card ? Object.values(nodes).find((n) => n.cardId === card.id)?.id : sel.kind === 'note' && sel.ref && nodes[sel.ref] ? sel.ref : undefined) : undefined
  return (
    <div className="source-chips">
      {sources.map((s) => (
        <button key={s.label} type="button" className={`chip ${open === s.label ? 'on' : ''}`} onClick={() => setOpen((o) => (o === s.label ? null : s.label))} title={s.source}>
          [{s.label}] {s.title} <span className="chip-src">— {s.kind === 'note' ? (s.aiWritten ? 'AI-written note' : 'your note') : s.source.length > 28 ? s.source.slice(0, 28) + '…' : s.source}</span>
        </button>
      ))}
      {sel && (
        <div className="source-panel" role="region" aria-label={`Source ${sel.label}`}>
          <div className="sp-head">
            <b>[{sel.label}] {sel.title}</b> <span className="dim">{sel.kind}{sel.course !== 'any' ? ` · ${sel.course}` : ''}</span>
          </div>
          {card ? (
            <>
              <p>{card.meaning}</p>
              {card.example && <p className="sp-ex">{card.example}</p>}
              <p className="dim">Rule: {card.rule.text}</p>
            </>
          ) : (
            <p>{(sel.snippet || sel.text).slice(0, 400)}</p>
          )}
          <p className="dim">Source: {card?.rule.source ?? sel.source}</p>
          {nodeId ? <Link to="/graph">Open in Knowledge Map →</Link> : card ? <span className="dim">Unlock this card in Play to add it to your Knowledge Map.</span> : null}
        </div>
      )}
    </div>
  )
}
