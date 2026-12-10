import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { Card, CourseId } from '../types'
import { decks } from '../content'
import { useStore } from '../store/useStore'
import { matches } from '../lib/match'
import {
  acceptedAnswers,
  buildContent,
  canPlay,
  cardOf,
  chooseReward,
  CRIT_MS,
  currentIntent,
  endTurn,
  enemyOf,
  failedCards,
  incantation,
  intentValue,
  masteredCards,
  playCard,
  STAGES,
  startRun,
  xpForRun,
  type GameEvent,
  type GameState,
} from './engine'
import CardView from './CardView'
import Scene from './Scene'
import { useSpeech } from './speech'
import './game.css'

const THEME: Record<CourseId, { title: string; subtitle: string; hero: string; place: string }> = {
  ja: { title: 'Lantern Night Market', subtitle: '日本語 · 夜市の言霊', hero: '🧑‍🎓', place: 'the night market' },
  ai: { title: 'Gradient Depths', subtitle: 'Foundations of AI · neon dungeon', hero: '🧙', place: 'the dungeon' },
}

const INTENT_ICON = { attack: '🗡️', guard: '🛡️', buff: '💢' } as const

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

interface Floater {
  id: number
  kind: 'enemy-hit' | 'player-hit' | 'block' | 'fizzle'
  big: string
  lines: string[]
}

interface RunEnd {
  xp: number
  newNodes: number
  mastered: string[]
  failed: string[]
}

export default function GamePage() {
  const params = useParams()
  const course: CourseId | null = params.course === 'ja' || params.course === 'ai' ? params.course : null
  if (!course) {
    return (
      <div className="game-missing">
        Unknown course. Try <Link to="/play/ja">Japanese</Link> or <Link to="/play/ai">Foundations of AI</Link>.
      </div>
    )
  }
  return <Game key={course} course={course} />
}

function Game({ course }: { course: CourseId }) {
  const [search] = useSearchParams()
  const focusParam = useMemo(() => (search.get('focus') ?? '').split(',').map((s) => s.trim()).filter(Boolean), [search])
  const jlptLevel = useStore((s) => s.jlptLevel)
  const setJlptLevel = useStore((s) => s.setJlptLevel)
  const content = useMemo(() => buildContent(course, decks[course], jlptLevel), [course, jlptLevel])
  const theme = THEME[course]

  const [game, setGame] = useState<GameState | null>(null)
  const [paused, setPaused] = useState(false)
  const [busy, setBusy] = useState(false) // enemy turn animating
  const [selected, setSelected] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [castStart, setCastStart] = useState(0)
  const [floaters, setFloaters] = useState<Floater[]>([])
  const [lesson, setLesson] = useState<GameEvent | null>(null)
  const [shake, setShake] = useState<'enemy' | 'player' | null>(null)
  const [hint, setHint] = useState(false)
  const [speechMsg, setSpeechMsg] = useState('')
  const [runEnd, setRunEnd] = useState<RunEnd | null>(null)
  const [lessonOpen, setLessonOpen] = useState(false)
  const endTurnTimer = useRef<number | null>(null)
  const lastSeq = useRef(0)
  const floaterId = useRef(0)
  const endedSeed = useRef<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const speech = useSpeech(course === 'ja' ? 'ja-JP' : 'en-US')

  // ------------------------------------------------------------ run control
  const start = useCallback(() => {
    if (endTurnTimer.current !== null) window.clearTimeout(endTurnTimer.current)
    endTurnTimer.current = null
    setBusy(false)
    setHint(false)
    const weak = useStore.getState().weakCardIds(course, 8)
    const g = startRun(content, { seed: (Date.now() ^ (Math.random() * 1e9)) | 0, focus: focusParam, weak })
    lastSeq.current = g.seq
    endedSeed.current = null
    setRunEnd(null)
    setFloaters([])
    setLesson(null)
    setSelected(null)
    setPaused(false)
    setGame(g)
  }, [content, course, focusParam])

  // ------------------------------------------------------------ feedback from engine events
  useEffect(() => {
    if (!game) return
    const fresh = game.log.filter((e) => e.seq > lastSeq.current)
    lastSeq.current = game.seq
    if (!fresh.length) return
    const add: Floater[] = []
    for (const e of fresh) {
      if (e.type === 'cast') {
        const isBlock = (e.block ?? 0) > 0 && !e.damage
        add.push({
          id: ++floaterId.current,
          kind: isBlock ? 'block' : 'enemy-hit',
          big: isBlock ? `+${e.block} 🛡` : `-${e.damage}`,
          lines: e.reasons.map((r) => r.label),
        })
        if (!isBlock) setShake('enemy')
        setLesson(e)
        setLessonOpen(false)
      } else if (e.type === 'fizzle') {
        add.push({ id: ++floaterId.current, kind: 'fizzle', big: 'Fizzled', lines: [`needed: ${e.answer}${e.reading && e.reading !== e.answer ? ` · ${e.reading}` : ''}`] })
        setLesson(e)
        setLessonOpen(false)
      } else if (e.type === 'enemy') {
        if (e.damage && e.damage > 0) {
          add.push({ id: ++floaterId.current, kind: 'player-hit', big: `-${e.damage}`, lines: e.reasons.map((r) => r.label) })
          setShake('player')
        } else {
          const big = /guards/.test(e.text) ? `🛡 +${e.block ?? 0}` : /powers up/.test(e.text) ? '💢 Power up' : 'Blocked!'
          add.push({ id: ++floaterId.current, kind: 'block', big, lines: e.reasons.map((r) => r.label) })
        }
      }
    }
    if (add.length) {
      setFloaters((f) => [...f, ...add].slice(-6))
      const ids = add.map((a) => a.id)
      window.setTimeout(() => setFloaters((f) => f.filter((x) => !ids.includes(x.id))), 2600)
    }
    const t = window.setTimeout(() => setShake(null), 420)
    return () => window.clearTimeout(t)
  }, [game])

  // ------------------------------------------------------------ run end bookkeeping (store + knowledge map)
  useEffect(() => {
    if (!game || (game.phase !== 'won' && game.phase !== 'lost') || endedSeed.current === game.seed) return
    endedSeed.current = game.seed
    const st = useStore.getState()
    const failed = failedCards(game)
    st.recordRun({ course, won: game.phase === 'won', floor: game.floor, at: Date.now(), weakCards: failed })
    const xp = xpForRun(game)
    st.addXp(xp)
    const mastered = masteredCards(game, 2)
    let newNodes = 0
    for (const id of mastered) {
      const c = cardOf(content, id)
      const had = Object.values(useStore.getState().nodes).some((n) => n.cardId === id)
      st.unlockCardNode({ id: c.id, name: c.name, course: c.course, meaning: c.meaning, example: c.example })
      if (!had) newNodes++
    }
    const delay = reducedMotion() ? 0 : 900
    const t = window.setTimeout(() => setRunEnd({ xp, newNodes, mastered, failed }), delay)
    return () => window.clearTimeout(t)
  }, [game, content, course])

  // ------------------------------------------------------------ casting
  const openCast = useCallback(
    (uid: string) => {
      if (!game || busy || paused || !canPlay(content, game, uid)) return
      speech.stop()
      setSelected(uid)
      setInput('')
      setSpeechMsg('')
      setCastStart(performance.now())
      window.setTimeout(() => inputRef.current?.focus(), 0)
    },
    [game, busy, paused, content, speech],
  )
  const cancelCast = useCallback(() => {
    speech.stop()
    setSelected(null)
    setInput('')
  }, [speech])

  const submitCast = useCallback(
    (text: string) => {
      if (!game || !selected) return
      const inst = game.hand.find((h) => h.uid === selected)
      if (!inst) return
      speech.stop()
      const ms = performance.now() - castStart
      const next = playCard(content, game, selected, text, ms)
      const last = next.log[next.log.length - 1]
      useStore.getState().recordCast(inst.cardId, last?.type !== 'fizzle')
      setSelected(null)
      setInput('')
      setGame(next)
    },
    [game, selected, castStart, content, speech],
  )

  const listen = useCallback(() => {
    if (!game || !selected) return
    const inst = game.hand.find((h) => h.uid === selected)
    if (!inst) return
    const card = cardOf(content, inst.cardId)
    setSpeechMsg('Listening…')
    speech.start({
      onInterim: (t) => setInput(t),
      onFinal: (alts) => {
        const hit = alts.find((a) => matches(a, acceptedAnswers(card)))
        const said = hit ?? alts[0] ?? ''
        setInput(said)
        setSpeechMsg(`Heard: "${said}"`)
        submitCast(said)
      },
      onError: (m) => setSpeechMsg(m),
    })
  }, [game, selected, content, speech, submitCast])

  const doEndTurn = useCallback(() => {
    if (!game || game.phase !== 'fight' || busy || paused) return
    cancelCast()
    setBusy(true)
    const seed = game.seed
    endTurnTimer.current = window.setTimeout(() => {
      endTurnTimer.current = null
      // only the run that scheduled this enemy turn may receive it (a restart in between starts a new run)
      setGame((g) => (g && g.seed === seed ? endTurn(content, g) : g))
      setBusy(false)
      setHint(false)
    }, reducedMotion() ? 0 : 520)
  }, [game, busy, paused, content, cancelCast])
  useEffect(() => () => {
    if (endTurnTimer.current !== null) window.clearTimeout(endTurnTimer.current)
  }, [])

  const pickReward = useCallback(
    (cardId: string | null) => {
      setGame((g) => (g ? chooseReward(content, g, cardId) : g))
      setHint(false)
    },
    [content],
  )

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
      if (e.key === 'Escape') {
        if (selected) cancelCast()
        else if (game && game.phase === 'fight' && !busy) setPaused((p) => !p)
        e.preventDefault()
        return
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return
      if (!game) {
        if (e.key === 'Enter') start()
        return
      }
      if (runEnd) {
        if (e.key === 'Enter') start()
        return
      }
      if (paused) return
      if (game.phase === 'fight') {
        const n = Number(e.key)
        if (n >= 1 && n <= game.hand.length) openCast(game.hand[n - 1].uid)
        else if (e.key === 'e' || e.key === 'E') doEndTurn()
        else if (e.key === 'h' || e.key === 'H') setHint((h) => !h)
      } else if (game.phase === 'reward') {
        const n = Number(e.key)
        if (n >= 1 && n <= game.rewards.length) pickReward(game.rewards[n - 1].cardId)
        else if (e.key === 's' || e.key === 'S') pickReward(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [game, selected, paused, busy, runEnd, start, openCast, cancelCast, doEndTurn, pickReward])

  // pause on tab blur
  useEffect(() => {
    const onBlur = () => game?.phase === 'fight' && !selected && setPaused(true)
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [game, selected])

  // ------------------------------------------------------------ render
  if (!game) {
    return (
      <div className={`game theme-${course}`}>
        <Scene course={course} />
        <ReadyScreen course={course} sample={content.sample} speech={speech.supported} level={jlptLevel} setLevel={setJlptLevel} focus={focusParam} onStart={start} cardCount={content.cards.length} />
      </div>
    )
  }

  const enemyDef = enemyOf(content, game.enemy.id)
  const intent = currentIntent(content, game)
  const intentNum = intentValue(game, intent)
  const selectedCard = selected ? cardOf(content, game.hand.find((h) => h.uid === selected)?.cardId ?? game.hand[0].cardId) : null
  const hiddenWeak = enemyDef.weakTo.filter((t) => !game.enemy.revealed.includes(t)).length
  const hiddenRes = enemyDef.resist.filter((t) => !game.enemy.revealed.includes(t)).length
  const demandCard = (uid: string) => !!intent.demand && cardOf(content, game.hand.find((h) => h.uid === uid)!.cardId).tags.includes(intent.demand)
  const hintHasCard = hint && game.hand.some((h) => demandCard(h.uid))
  const castSpell = selectedCard ? incantation(selectedCard) : null

  return (
    <div className={`game theme-${course}${selectedCard ? ' casting' : ''}`}>
      <Scene course={course} />

      {/* ---------------- HUD */}
      <header className="hud">
        <div className="hud-title">{theme.title}</div>
        <div className="route" aria-label={`Floor ${game.floor}, fight ${game.stage + 1} of ${STAGES.length}`}>
          {STAGES.map((st, i) => (
            <span key={i} className={`pip${i < game.stage ? ' done' : ''}${i === game.stage ? ' now' : ''}${st.boss ? ' boss' : ''}`} title={`Floor ${st.floor}${st.boss ? ' boss' : ''}`}>
              {st.boss ? '☠' : i < game.stage ? '✓' : st.floor}
            </span>
          ))}
        </div>
        <div className="hud-right">
          <span>Turn {game.turn}</span>
          <button type="button" className="btn ghost" onClick={() => setPaused(true)} aria-label="Pause">
            Pause <kbd>Esc</kbd>
          </button>
        </div>
      </header>

      {/* ---------------- arena */}
      <section className="arena">
        <div className={`fighter player${shake === 'player' ? ' shake' : ''}`}>
          <div className="avatar">{theme.hero}</div>
          <Bar label="HP" value={game.player.hp} max={game.player.maxHp} tone="hp" />
          {game.player.block > 0 && <div className="block-chip">🛡 {game.player.block}</div>}
          {floaters
            .filter((f) => f.kind === 'player-hit')
            .map((f) => (
              <FloatText key={f.id} f={f} />
            ))}
        </div>

        <div className={`fighter enemy${enemyDef.boss ? ' boss' : ''}${shake === 'enemy' ? ' shake' : ''}${busy ? ' lunge' : ''}`}>
          <div className={`intent intent-${intent.kind}`} title="What the enemy will do when you end your turn">
            <div className="intent-top">
              <span className="intent-icon">{INTENT_ICON[intent.kind]}</span>
              <span className="intent-val">
                {intent.kind === 'buff' ? `+${Math.ceil((game.demandMet ? Math.floor(intentNum / 2) : intentNum) / 2)} atk` : game.demandMet ? (
                  <>
                    <s>{intentNum}</s> {Math.floor(intentNum / 2)}
                  </>
                ) : (
                  intentNum
                )}
              </span>
            </div>
            <div className="intent-label">{intent.label}</div>
            {intent.demand && (
              <div className={`intent-demand${game.demandMet ? ' met' : ''}`}>
                🎯{' '}
                {game.demandMet ? (
                  <>
                    <b>{intent.demand}</b> — interrupted!
                  </>
                ) : hint ? (
                  <span className="muted">{hintHasCard ? 'a glowing spell in your hand answers this' : 'nothing in this hand answers it — guard up'}</span>
                ) : (
                  <span className="muted">counter it: cast what answers this (H = hint)</span>
                )}
              </div>
            )}
            {hint && enemyDef.hint && <div className="intent-demand muted">💡 {enemyDef.hint}</div>}
          </div>
          <div className="avatar enemy-art">{enemyDef.art}</div>
          <div className="enemy-name">
            {enemyDef.name} {enemyDef.boss && <span className="boss-tag">BOSS</span>}
          </div>
          <Bar label="HP" value={game.enemy.hp} max={game.enemy.maxHp} tone="enemy" />
          <div className="enemy-status">
            {game.enemy.block > 0 && <span className="block-chip">🛡 {game.enemy.block}</span>}
            {game.enemy.strength > 0 && <span className="str-chip">💢 +{game.enemy.strength}</span>}
          </div>
          <div className="weak-row" title="Weaknesses and resistances are revealed when you hit them">
            {enemyDef.weakTo
              .filter((t) => game.enemy.revealed.includes(t))
              .map((t) => (
                <span key={t} className="chip weak">
                  weak: {t}
                </span>
              ))}
            {enemyDef.resist
              .filter((t) => game.enemy.revealed.includes(t))
              .map((t) => (
                <span key={t} className="chip resist">
                  resists: {t}
                </span>
              ))}
            {hiddenWeak > 0 && <span className="chip unknown">? weak ×{hiddenWeak}</span>}
            {hiddenRes > 0 && <span className="chip unknown">? resist ×{hiddenRes}</span>}
          </div>
          {floaters
            .filter((f) => f.kind === 'enemy-hit' || f.kind === 'block' || f.kind === 'fizzle')
            .map((f) => (
              <FloatText key={f.id} f={f} />
            ))}
        </div>
      </section>

      {/* ---------------- lesson strip: why the last thing happened */}
      <div
        className={`lesson${lesson ? ` lesson-${lesson.type}` : ''}${lessonOpen ? ' open' : ''}`}
        aria-live="polite"
        hidden={!!selectedCard}
        role="button"
        tabIndex={0}
        title={lessonOpen ? 'Tap to fold' : 'Tap for the full ruling'}
        onClick={() => setLessonOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setLessonOpen((o) => !o)
          }
        }}
      >
        {lesson ? (
          <>
            <strong>{lesson.type === 'fizzle' ? `✗ ${lesson.text}.` : `✓ ${lesson.text}.`}</strong>{' '}
            {lessonOpen
              ? lesson.reasons.length
                ? lesson.reasons.map((r) => r.why).join(' ')
                : 'No weakness hit: this enemy needs a different kind of spell.'
              : lesson.reasons.length
                ? lesson.reasons.map((r) => r.label).join(' · ')
                : 'No weakness hit.'}
            {!lessonOpen && lesson.reasons.length > 0 && <span className="more"> · why? ▸</span>}
          </>
        ) : (
          <>
            <strong>Read the intent.</strong> Pick the spell that answers it, then complete its incantation by voice or keyboard.
          </>
        )}
      </div>

      {/* ---------------- cast bar */}
      {selectedCard && (
        <form
          className="castbar"
          onSubmit={(e) => {
            e.preventDefault()
            submitCast(input)
          }}
        >
          <div className="cast-card">
            <span className="cast-prompt">{castPrompt(selectedCard, !!castSpell?.line)}</span>
            {castSpell?.line && (
              <span className="cast-line" lang={course === 'ja' ? 'ja' : undefined}>
                {castSpell.line}
              </span>
            )}
            <span className="cast-gloss">{castSpell?.gloss}</span>
            {hint && <span className="cast-hint">💡 starts with “{[...(selectedCard.reading ?? selectedCard.answers[0] ?? '')][0]}…”</span>}
          </div>
          <div className="crit-track" title="Cast within 4 seconds for a quick-cast ×1.25">
            <div key={selected} className="crit-fill" style={{ animationDuration: `${CRIT_MS}ms` }} />
          </div>
          <div className="cast-row">
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={course === 'ja' ? 'type it (かな / 漢字)…' : 'type it…'}
              aria-label="Cast answer"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              lang={course === 'ja' ? 'ja' : 'en'}
            />
            {speech.supported ? (
              <button type="button" className={`btn mic${speech.listening ? ' on' : ''}`} onClick={listen} aria-label="Speak the card">
                🎤
              </button>
            ) : null}
            <button type="submit" className="btn primary">
              Cast <kbd>Enter</kbd>
            </button>
            <button type="button" className="btn ghost" onClick={cancelCast}>
              Cancel <kbd>Esc</kbd>
            </button>
          </div>
          <div className="cast-note">{speechMsg || (speech.supported ? 'Press 🎤 and say it, or type it.' : 'Voice not supported in this browser — typing only.')}</div>
        </form>
      )}

      {/* ---------------- player tray */}
      <footer className="tray">
        <div className="tray-left">
          <div className="energy" aria-label={`Energy ${game.player.energy} of ${game.player.maxEnergy}`}>
            {Array.from({ length: game.player.maxEnergy }, (_, i) => (
              <span key={i} className={`orb${i < game.player.energy ? ' full' : ''}`} />
            ))}
            <span className="energy-num">
              {game.player.energy}/{game.player.maxEnergy}
            </span>
          </div>
          <div className="piles">
            <span title="Draw pile">📚 {game.draw.length}</span>
            <span title="Discard pile">🗑 {game.discard.length}</span>
            <span title="Deck size">🂠 {game.deck.length}</span>
          </div>
        </div>
        <div className="hand">
          {game.hand.map((h, i) => {
            const c = cardOf(content, h.cardId)
            return (
              <CardView
                key={h.uid}
                card={c}
                hotkey={i + 1}
                selected={selected === h.uid}
                disabled={c.cost > game.player.energy || busy}
                highlight={hint && demandCard(h.uid)}
                revealedTags={game.enemy.revealed}
                onClick={() => (selected === h.uid ? cancelCast() : openCast(h.uid))}
              />
            )
          })}
          {game.hand.length === 0 && game.phase === 'fight' && <div className="hand-empty">Hand empty — end your turn.</div>}
        </div>
        <div className="tray-right">
          <button type="button" className={`btn end-turn${game.player.energy === 0 || !game.hand.some((h) => canPlay(content, game, h.uid)) ? ' pulse' : ''}`} onClick={doEndTurn} disabled={busy || game.phase !== 'fight'}>
            End turn <kbd>E</kbd>
          </button>
          <button type="button" className={`btn ghost small${hint ? ' on' : ''}`} onClick={() => setHint((h) => !h)}>
            Hint <kbd>H</kbd>
          </button>
        </div>
      </footer>

      {/* ---------------- reward */}
      {game.phase === 'reward' && (
        <div className="overlay">
          <div className="panel reward">
            <h2>Victory! Choose a card</h2>
            <p className="muted">
              Next: <b>{enemyOf(content, game.route[game.stage + 1]).name}</b> {enemyOf(content, game.route[game.stage + 1]).art} — healed to {game.player.hp}/{game.player.maxHp} HP.
            </p>
            <div className="reward-cards">
              {game.rewards.map((r, i) => (
                <CardView
                  key={r.cardId}
                  card={cardOf(content, r.cardId)}
                  hotkey={i + 1}
                  badge={r.why === 'focus' ? 'Echo' : r.why === 'counter' ? 'Counter' : undefined}
                  onClick={() => pickReward(r.cardId)}
                />
              ))}
            </div>
            <p className="muted small">
              <b>Echo</b> = a spell that misfired, back for a rematch. <b>Counter</b> = fits what the next enemy fears.
            </p>
            <button type="button" className="btn ghost" onClick={() => pickReward(null)}>
              Skip — keep my deck lean <kbd>S</kbd>
            </button>
          </div>
        </div>
      )}

      {/* ---------------- pause */}
      {paused && game.phase === 'fight' && (
        <div className="overlay">
          <div className="panel pause">
            <h2>Paused</h2>
            <button type="button" className="btn primary" onClick={() => setPaused(false)} autoFocus>
              Resume <kbd>Esc</kbd>
            </button>
            <button type="button" className="btn" onClick={start}>
              Restart run
            </button>
            <Link className="btn ghost" to="/">
              Quit to home
            </Link>
            <p className="muted small">Keys: 1–5 pick a card · Enter cast · E end turn · H hint · Esc pause</p>
          </div>
        </div>
      )}

      {/* ---------------- result */}
      {runEnd && (
        <ResultScreen game={game} course={course} end={runEnd} cardName={(id) => cardOf(content, id)} onAgain={start} />
      )}
    </div>
  )
}

function castPrompt(card: Card, hasLine: boolean): string {
  if (card.course === 'ja') return hasLine ? 'Complete the incantation: say or type the missing words' : 'Speak the words that carry this meaning'
  return 'Name the technique to release the spell'
}

function Bar({ label, value, max, tone }: { label: string; value: number; max: number; tone: 'hp' | 'enemy' }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100))
  return (
    <div className={`bar bar-${tone}${pct <= 30 ? ' low' : ''}`} role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <div className="bar-fill" style={{ width: `${pct}%` }} />
      <span className="bar-text">
        {value} / {max}
      </span>
    </div>
  )
}

function FloatText({ f }: { f: Floater }) {
  return (
    <div className={`floater floater-${f.kind}`} style={{ marginLeft: `${((f.id % 3) - 1) * 70}px`, marginTop: `${((f.id % 2) * 2 - 1) * 18}px` }}>
      <div className="floater-big">{f.big}</div>
      {f.lines.map((l, i) => (
        <div key={i} className="floater-line" style={{ animationDelay: `${0.12 * (i + 1)}s` }}>
          {l}
        </div>
      ))}
    </div>
  )
}

function ReadyScreen(props: {
  course: CourseId
  sample: boolean
  speech: boolean
  level: 'N3' | 'N2'
  setLevel: (l: 'N3' | 'N2') => void
  focus: string[]
  cardCount: number
  onStart: () => void
}) {
  const { course, sample, speech, level, setLevel, focus, onStart, cardCount } = props
  const t = THEME[course]
  return (
    <div className="ready">
      <div className="course-tabs">
        <Link to="/play/ja" className={course === 'ja' ? 'on' : ''}>
          🏮 日本語
        </Link>
        <Link to="/play/ai" className={course === 'ai' ? 'on' : ''}>
          🧠 Foundations of AI
        </Link>
      </div>
      <div className="ready-hero">{course === 'ja' ? '🏮' : '🔮'}</div>
      <h1 className="ready-title">{t.title}</h1>
      <div className="ready-sub">{t.subtitle}</div>
      <div className="panel ready-panel">
        <p className="goal">
          <b>Goal:</b> clear 3 floors of {t.place} — four fights, then the boss — with a deck of {cardCount > 0 ? 'cards you cast with your voice' : 'cards'}.
        </p>
        <p className="hook">
          <b>The twist:</b> cards are sealed spells. One lands only if you <em>speak or type its incantation</em>, and every enemy is weak to the right
          {course === 'ja' ? ' kind of Japanese' : ' technique for its problem'}: hit that and you deal <b>double damage</b>.
        </p>
        <ul className="rules-mini">
          <li>🎯 Answer the enemy's intent for +50% and halve its next move.</li>
          {course === 'ja' ? <li>🔗 Vocab then grammar in one turn builds a sentence: +3.</li> : <li>🔗 A combo card played after another card chains: +3.</li>}
          <li>⚡ Cast within 4 s for a quick-cast ×1.25.</li>
        </ul>
        {course === 'ja' && (
          <div className="level-pick">
            Market district:
            {(['N3', 'N2'] as const).map((l) => (
              <button key={l} type="button" className={`btn small${level === l ? ' primary' : ''}`} onClick={() => setLevel(l)}>
                {l}
              </button>
            ))}
          </div>
        )}
        {focus.length > 0 && <p className="muted small">🎓 Oato-sensei slipped {focus.length} spell(s) into your starting deck.</p>}
        <button type="button" className="btn primary big" onClick={onStart} autoFocus>
          Start run <kbd>Enter</kbd>
        </button>
        <p className="muted small">
          {speech ? '🎤 Voice casting available (allow the microphone).' : '⌨️ Voice not supported in this browser — typing only.'} Keys: 1–5 card · Enter cast · E end turn · Esc pause.
        </p>
        {sample && <p className="muted small">Using the built-in sample deck while the course deck is being written.</p>}
      </div>
    </div>
  )
}

function ResultScreen({ game, course, end, cardName, onAgain }: { game: GameState; course: CourseId; end: RunEnd; cardName: (id: string) => Card; onAgain: () => void }) {
  const won = game.phase === 'won'
  const total = Object.values(game.casts).reduce((t, v) => t + v.correct + v.wrong, 0)
  const good = Object.values(game.casts).reduce((t, v) => t + v.correct, 0)
  const best = Object.entries(game.casts)
    .filter(([, v]) => v.correct > 0)
    .sort((a, b) => b[1].correct - a[1].correct)
    .slice(0, 4)
  return (
    <div className="overlay">
      <div className={`panel result ${won ? 'won' : 'lost'}`}>
        <div className="result-emoji">{won ? '🏆' : '💀'}</div>
        <h2>{won ? 'Run cleared!' : `Fallen on floor ${game.floor}`}</h2>
        <div className="result-stats">
          <span>
            <b>{game.fightsWon}</b> fights won
          </span>
          <span>
            <b>
              {good}/{total}
            </b>{' '}
            spells landed
          </span>
          <span className="xp-gain">+{end.xp} XP</span>
        </div>
        <div className="result-cols">
          <div>
            <h3>Best spells</h3>
            {best.length ? (
              <ul>
                {best.map(([id, v]) => (
                  <li key={id}>
                    <span lang={course === 'ja' ? 'ja' : undefined}>{cardName(id).name}</span> <span className="muted">×{v.correct}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No spell landed this time.</p>
            )}
          </div>
          <div>
            <h3>Spells that misfired</h3>
            {end.failed.length ? (
              <ul>
                {end.failed.map((id) => {
                  const c = cardName(id)
                  return (
                    <li key={id}>
                      <span lang={course === 'ja' ? 'ja' : undefined}>{c.name}</span> · needed <b>{c.answers[0]}</b>
                      {c.reading && c.reading !== c.answers[0] ? <span className="muted"> ({c.reading})</span> : null}
                      <div className="muted small">{c.meaning}</div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="muted">Every spell landed. Flawless!</p>
            )}
          </div>
        </div>
        {end.newNodes > 0 ? (
          <p className="nodes">
            ✨ {end.newNodes} new node{end.newNodes > 1 ? 's' : ''} added to your <Link to="/graph">Knowledge Map</Link>
          </p>
        ) : (
          <p className="muted small">Land the same spell twice in a run to add it to your Knowledge Map.</p>
        )}
        <div className="result-actions">
          <button type="button" className="btn primary big" onClick={onAgain} autoFocus>
            Play again <kbd>Enter</kbd>
          </button>
          <Link className="btn ghost" to="/graph">
            Knowledge Map
          </Link>
        </div>
      </div>
    </div>
  )
}
