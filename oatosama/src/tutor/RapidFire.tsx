import { useEffect, useRef, useState } from 'react'
import { PixelSprite, boltIcon, checkIcon, crossIcon, flameIcon, micIcon } from '../art'
import type { Card, CourseId, JlptLevel } from '../types'
import { matches } from '../lib/match'
import { acceptedAnswers } from '../game/engine'
import { useStore } from '../store/useStore'
import { poolCards, weakCards } from './prompt'
import { listen, sttSupported, type Listener } from './speech'
import { sfx, useDuck } from '../audio'

export const ROUND_SECONDS = 60
const ROUND_SIZE = 5

export interface RapidResult {
  card: Card
  answer: string
  correct: boolean
}

function pickRound(course: CourseId, level: JlptLevel): Card[] {
  const weak = weakCards(course, ROUND_SIZE)
  const ids = new Set(weak.map((c) => c.id))
  const rest = poolCards(course, level).filter((c) => !ids.has(c.id))
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return [...weak, ...rest].slice(0, ROUND_SIZE)
}

function englishPart(example?: string) {
  if (!example) return ''
  const i = example.indexOf(' — ')
  return i >= 0 ? example.slice(i + 3) : ''
}

interface Props {
  course: CourseId
  level: JlptLevel
  sttLang: string
  /** Cards chosen by the tutor agent (make_practice_round); otherwise weak cards + level pool. */
  cards?: Card[]
  onDone: (results: RapidResult[]) => void
  onClose: () => void
}

export default function RapidFire({ course, level, sttLang, cards: chosen, onDone, onClose }: Props) {
  const [cards] = useState(() => (chosen?.length ? chosen.slice(0, ROUND_SIZE) : pickRound(course, level)))
  const [idx, setIdx] = useState(0)
  const [input, setInput] = useState('')
  const [results, setResults] = useState<RapidResult[]>([])
  const [streak, setStreak] = useState(0)
  const [best, setBest] = useState(0)
  const [left, setLeft] = useState(ROUND_SECONDS)
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null)
  const [hint, setHint] = useState(false)
  const [listening, setListening] = useState(false)
  const done = idx >= cards.length || left <= 0
  const reported = useRef(false)
  const listener = useRef<Listener | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useDuck('rapid-mic', listening)

  useEffect(() => {
    if (done) return
    const t = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000)
    return () => clearInterval(t)
  }, [done])

  useEffect(() => {
    if (done && !reported.current) {
      reported.current = true
      listener.current?.stop()
      sfx('rfEnd', { delay: 0.25 })
      onDone(results)
    }
  }, [done, results, onDone])

  useEffect(() => inputRef.current?.focus(), [idx])
  // stop the mic on Quit/unmount so a late transcript cannot submit into a closed round
  useEffect(() => () => listener.current?.abort(), [])

  const card = cards[idx]

  function submit(answer: string, skipped = false) {
    if (!card || done) return
    const correct = !skipped && matches(answer, acceptedAnswers(card)) // same rule as the arena
    const st = useStore.getState()
    st.recordCast(card.id, correct)
    sfx(correct ? 'rfCorrect' : 'rfWrong', { streak })
    if (correct) {
      const s = streak + 1
      setStreak(s)
      setBest((b) => Math.max(b, s))
      st.addXp(10 + (s - 1) * 5)
    } else setStreak(0)
    setResults((r) => [...r, { card, answer: skipped ? '(skipped)' : answer, correct }])
    setFlash(correct ? 'good' : 'bad')
    setTimeout(() => setFlash(null), 450)
    setInput('')
    setHint(false)
    setIdx((i) => i + 1)
  }

  function mic() {
    if (listening) {
      listener.current?.stop()
      return
    }
    const l = listen(
      sttLang,
      (text, final) => {
        setInput(text)
        if (final && text.trim()) submit(text)
      },
      () => setListening(false),
    )
    if (l) {
      listener.current = l
      setListening(true)
    }
  }

  if (!cards.length) return <div className="rapid panel">No cards available for this course yet.</div>

  if (done) {
    const score = results.filter((r) => r.correct).length
    return (
      <div className="rapid panel">
        <div className="rapid-head">
          <h3><PixelSprite sprite={boltIcon} scale={2} className="tico" /> Rapid Fire — results</h3>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
        <p className="rapid-score">
          {score} / {cards.length} correct · best streak {best} {left <= 0 && idx < cards.length && '· time up!'}
        </p>
        <ul className="rapid-results">
          {results.map((r, i) => (
            <li key={i} className={r.correct ? 'good' : 'bad'}>
              <PixelSprite sprite={r.correct ? checkIcon : crossIcon} scale={2} className="tico rapid-mark" />
              <span className="rapid-sr">{r.correct ? 'correct: ' : 'wrong: '}</span>
              <b>{r.card.name}</b> <span className="dim">— you said “{r.answer}”</span>
            </li>
          ))}
        </ul>
        <p className="dim">Oato-sensei is reviewing your round in the chat →</p>
      </div>
    )
  }

  const pct = (left / ROUND_SECONDS) * 100
  const eng = course === 'ja' ? englishPart(card.example) : ''
  return (
    <div className={`rapid panel ${flash ?? ''}`}>
      <div className="rapid-head">
        <h3><PixelSprite sprite={boltIcon} scale={2} className="tico" /> Rapid Fire</h3>
        <span className="rapid-meta">
          {idx + 1}/{cards.length} · <PixelSprite sprite={flameIcon} scale={2} className="tico" /> streak {streak} · {left}s
        </span>
        <button
          className="ghost"
          onClick={() => {
            // Quitting after answering some cards still reports them, so the tutor can give feedback on the misses.
            if (results.length && !reported.current) {
              reported.current = true
              listener.current?.abort()
              onDone(results)
            }
            onClose()
          }}
        >
          Quit
        </button>
      </div>
      <div className="timer-bar">
        <div className={`timer-fill ${left <= 10 ? 'low' : ''}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="rapid-card">
        <div className="rapid-kind">{card.kind}{card.level ? ` · ${card.level}` : ''}</div>
        <div className="rapid-q">{course === 'ja' ? 'Which grammar / word means:' : 'Name the concept:'}</div>
        <div className="rapid-meaning">{card.meaning}</div>
        {eng && <div className="rapid-eng">“{eng}”</div>}
        {hint && <div className="rapid-hint">Hint: starts with “{(card.reading ?? card.answers[0] ?? card.name).slice(0, 2)}…”</div>}
      </div>
      <form
        className="rapid-input"
        data-sfx="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (input.trim()) submit(input)
        }}
      >
        <input ref={inputRef} value={input} maxLength={200} onChange={(e) => setInput(e.target.value)} placeholder={course === 'ja' ? '例: わけにはいかない' : 'e.g. breadth-first search'} />
        {sttSupported() && (
          <button type="button" className={`mic ${listening ? 'on' : ''}`} onClick={mic} title="Say it" aria-label="Say it">
            <PixelSprite sprite={micIcon} scale={2} className="tico" />
          </button>
        )}
        <button type="submit">Cast</button>
        <button type="button" className="ghost" onClick={() => setHint(true)} disabled={hint}>Hint</button>
        <button type="button" className="ghost" onClick={() => submit('', true)}>Skip</button>
      </form>
    </div>
  )
}
