import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { Card, CourseId } from '../types'
import { decks } from '../content'
import { useStore } from '../store/useStore'
import { useAgentStore } from '../agent/agentStore'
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
  maskAnswer,
  masteredCards,
  playCard,
  STAGES,
  startRun,
  xpForRun,
  type GameEvent,
  type GameState,
} from './engine'
import {
  PixelSprite,
  getEnemySprite,
  getPlayerSprite,
  heartIcon,
  linkIcon,
  mascotSprite,
  orbIcon,
  shieldIcon,
  skullIcon,
  starIcon,
  swordIcon,
  type Sprite,
} from '../art'
import CardView from './CardView'
import Scene from './Scene'
import { useSpeech } from './speech'
import { WORLDS } from './worlds'
import { refundFizzle, startTutorial, TUTORIAL_XP, tutorialContent, tutorialSteps, type TutorialStep } from './tutorial'
import TutorialCoach from './TutorialCoach'
import { sfx, trackForCourse, useDuck, useMusic } from '../audio'
import './game.css'

const THEME = WORLDS

const INTENT_SPRITE: Record<'attack' | 'guard' | 'buff', Sprite> = { attack: swordIcon, guard: shieldIcon, buff: starIcon }

/** Floaters shown on each fighter at once; older ones drop off so numbers never pile over the sprites. */
const FLOATERS_PER_SIDE = 2
const PLAYER_SIDE: ReadonlyArray<Floater['kind']> = ['player-hit', 'guard']
const onPlayerSide = (f: Floater) => PLAYER_SIDE.includes(f.kind)
function capFloaters(list: Floater[]): Floater[] {
  const mine = list.filter(onPlayerSide).slice(-FLOATERS_PER_SIDE)
  const theirs = list.filter((f) => !onPlayerSide(f)).slice(-FLOATERS_PER_SIDE)
  return list.filter((f) => mine.includes(f) || theirs.includes(f))
}

/** Tall enough for the big fighters (desktop layout, ≥720px viewport height). */
function useTallViewport(): boolean {
  const q = '(min-width: 761px) and (min-height: 720px)'
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches
  const [tall, setTall] = useState(get)
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return
    const on = () => setTall(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return tall
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

interface Floater {
  id: number
  /** 'guard' = block you raised (shown on you); 'block' = the enemy's guard / power-up / blocked hit (shown on it). */
  kind: 'enemy-hit' | 'player-hit' | 'guard' | 'block' | 'fizzle'
  big: string
  /** Pixel icon drawn before the big text. */
  icon?: 'shield' | 'buff'
  lines: string[]
}

/** Where the learner is in the scripted tutorial fight (null = a normal run). */
interface TutState {
  step: number
  /** The last cast of this step fizzled (energy was refunded). */
  fizzled: boolean
  /** The "skip the tutorial?" confirm is open. */
  confirmSkip: boolean
  /** XP granted at the end (0 on a replay). */
  xp: number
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
  const urlFocus = useMemo(() => (search.get('focus') ?? '').split(',').map((s) => s.trim()).filter(Boolean), [search])
  // No ?focus= in the URL (Play started from the nav or Home): use the focus deck the AI tutor saved.
  const savedDeck = useAgentStore((s) => s.focusDeck[course])
  const focusParam = urlFocus.length ? urlFocus : savedDeck
  const jlptLevel = useStore((s) => s.jlptLevel)
  const setJlptLevel = useStore((s) => s.setJlptLevel)
  const baseContent = useMemo(() => buildContent(course, decks[course], jlptLevel), [course, jlptLevel])
  const tutorialDone = useStore((s) => s.tutorialDone[course])
  const [tut, setTut] = useState<TutState | null>(null)
  const tutContent = useMemo(() => tutorialContent(course), [course])
  const steps = useMemo(() => tutorialSteps(course), [course])
  const tStep: TutorialStep | null = tut ? steps[tut.step] : null
  const content = tut ? tutContent : baseContent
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
  const tutSeq = useRef(0)
  const wrapped = useRef(false) // tutorial end bookkeeping done
  const speech = useSpeech(course === 'ja' ? 'ja-JP' : 'en-US')
  const tall = useTallViewport()

  // ------------------------------------------------------------ sound: world music (calmer on the ready screen),
  // paused with the game and at the run's end (so the fanfare is heard); ducked while the mic listens
  const over = game?.phase === 'won' || game?.phase === 'lost'
  useMusic(trackForCourse(course), { variant: game ? 'battle' : 'menu', paused: paused || over })
  useDuck('mic', speech.listening)
  const wasPaused = useRef(false)
  useEffect(() => {
    if (paused !== wasPaused.current) sfx(paused ? 'open' : 'close')
    wasPaused.current = paused
  }, [paused])

  // ------------------------------------------------------------ run control
  const start = useCallback(() => {
    if (endTurnTimer.current !== null) window.clearTimeout(endTurnTimer.current)
    endTurnTimer.current = null
    setBusy(false)
    setHint(false)
    const weak = useStore.getState().weakCardIds(course, 8)
    const g = startRun(baseContent, { seed: (Date.now() ^ (Math.random() * 1e9)) | 0, focus: focusParam, weak })
    // The tutor's saved focus deck is used once: clear it after it has been dealt into a run.
    const saved = useAgentStore.getState().focusDeck[course]
    if (saved.length && saved.some((id) => focusParam.includes(id))) useAgentStore.getState().setFocusDeck(course, [])
    lastSeq.current = g.seq
    endedSeed.current = null
    setTut(null)
    setRunEnd(null)
    setFloaters([])
    setLesson(null)
    setSelected(null)
    setPaused(false)
    setGame(g)
  }, [baseContent, course, focusParam])

  // ------------------------------------------------------------ tutorial control
  const beginTutorial = useCallback(() => {
    if (endTurnTimer.current !== null) window.clearTimeout(endTurnTimer.current)
    endTurnTimer.current = null
    setBusy(false)
    setHint(false)
    const { state } = startTutorial(course)
    lastSeq.current = state.seq
    tutSeq.current = state.seq
    endedSeed.current = null
    setRunEnd(null)
    setFloaters([])
    setLesson(null)
    setSelected(null)
    setPaused(false)
    wrapped.current = false
    setTut({ step: 0, fizzled: false, confirmSkip: false, xp: 0 })
    setGame(state)
  }, [course])
  const advanceTut = useCallback(() => setTut((t) => (t ? { ...t, step: Math.min(t.step + 1, steps.length - 1), fizzled: false } : t)), [steps.length])
  const askSkip = useCallback((open: boolean) => setTut((t) => (t ? { ...t, confirmSkip: open } : t)), [])
  const skipTutorial = useCallback(() => {
    if (endTurnTimer.current !== null) window.clearTimeout(endTurnTimer.current)
    endTurnTimer.current = null
    useStore.getState().setTutorialDone(course, true)
    setBusy(false)
    setHint(false)
    setSelected(null)
    setTut(null)
    setGame(null)
  }, [course])

  // advance action steps on what actually happened in the fight
  useEffect(() => {
    if (!tut || !game) return
    const fresh = game.log.filter((e) => e.seq > tutSeq.current)
    tutSeq.current = game.seq
    const st = steps[tut.step]
    if (st.kind === 'play' && fresh.some((e) => e.type === 'cast' && e.cardId === st.cardId)) advanceTut()
    else if (st.kind === 'end-turn' && fresh.some((e) => e.type === 'enemy')) advanceTut()
  }, [game, tut, steps, advanceTut])
  useEffect(() => {
    if (tStep?.kind === 'hint' && hint) advanceTut()
  }, [tStep, hint, advanceTut])
  // finishing: mark the course's tutorial done; small XP the first time only (no stats / runs / nodes recorded)
  useEffect(() => {
    if (tStep?.kind !== 'wrap' || wrapped.current) return
    wrapped.current = true
    const st = useStore.getState()
    const first = !st.tutorialDone[course]
    if (first) st.addXp(TUTORIAL_XP)
    st.setTutorialDone(course, true)
    if (first) setTut((t) => (t ? { ...t, xp: TUTORIAL_XP } : t))
  }, [tStep, course])

  /** Tutorial gating: only the step's action is allowed. */
  const tutAllowsCard = useCallback((cardId: string) => !tStep || (tStep.kind === 'play' && tStep.cardId === cardId && !tut?.confirmSkip), [tStep, tut])
  const tutAllowsEnd = !tStep || (tStep.kind === 'end-turn' && !tut?.confirmSkip)
  const tutAllowsHint = !tStep || ((tStep.kind === 'hint' || tStep.kind === 'play') && !tut?.confirmSkip)
  const toggleHint = useCallback(() => {
    if (!tutAllowsHint) return
    if (!hint) sfx('hint')
    setHint((h) => !h)
  }, [tutAllowsHint, hint])

  // ------------------------------------------------------------ feedback from engine events
  useEffect(() => {
    if (!game) return
    const fresh = game.log.filter((e) => e.seq > lastSeq.current)
    lastSeq.current = game.seq
    if (!fresh.length) return
    const add: Floater[] = []
    let at = 0 // seconds: one action can produce several events (hit, enemy defeated, run won); space their sounds
    for (const e of fresh) {
      playEventSound(e, at)
      at += EVENT_GAP[e.type] ?? 0
      if (e.type === 'cast') {
        const isBlock = (e.block ?? 0) > 0 && !e.damage
        add.push({
          id: ++floaterId.current,
          kind: isBlock ? 'guard' : 'enemy-hit',
          big: isBlock ? `+${e.block}` : `-${e.damage}`,
          icon: isBlock ? 'shield' : undefined,
          lines: e.reasons.slice(0, 1).map((r) => r.label),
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
          add.push({ id: ++floaterId.current, kind: 'player-hit', big: `-${e.damage}`, lines: e.reasons.slice(0, 1).map((r) => r.label) })
          setShake('player')
        } else {
          const guards = /guards/.test(e.text)
          const buff = /powers up/.test(e.text)
          const big = guards ? `+${e.block ?? 0}` : buff ? 'Power up' : 'Blocked!'
          add.push({ id: ++floaterId.current, kind: 'block', big, icon: buff ? 'buff' : 'shield', lines: e.reasons.slice(0, 1).map((r) => r.label) })
        }
      }
    }
    if (add.length) {
      setFloaters((f) => capFloaters([...f, ...add]))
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
    if (newNodes > 0) sfx('node', { delay: game.phase === 'won' ? 1.9 : 1.6 })
    const t = window.setTimeout(() => setRunEnd({ xp, newNodes, mastered, failed }), delay)
    return () => window.clearTimeout(t)
  }, [game, content, course])

  // ------------------------------------------------------------ casting
  const openCast = useCallback(
    (uid: string) => {
      if (!game || busy || paused || !canPlay(content, game, uid)) return
      const h = game.hand.find((x) => x.uid === uid)
      if (!h || !tutAllowsCard(h.cardId)) return
      speech.stop()
      if (selected !== uid) sfx('select')
      setSelected(uid)
      setInput('')
      setSpeechMsg('')
      setCastStart(performance.now())
      window.setTimeout(() => inputRef.current?.focus(), 0)
    },
    [game, busy, paused, content, speech, tutAllowsCard, selected],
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
      setSelected(null)
      setInput('')
      if (tut) {
        // practice: casts are not recorded in learning stats, and a fizzle refunds its energy
        if (last?.type === 'fizzle') {
          setTut((t) => (t ? { ...t, fizzled: true } : t))
          setGame(refundFizzle(game, next))
        } else setGame(next)
        return
      }
      useStore.getState().recordCast(inst.cardId, last?.type !== 'fizzle')
      setGame(next)
    },
    [game, selected, castStart, content, speech, tut],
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
    if (!game || game.phase !== 'fight' || busy || paused || !tutAllowsEnd) return
    cancelCast()
    sfx('endTurn')
    setBusy(true)
    const seed = game.seed
    endTurnTimer.current = window.setTimeout(() => {
      endTurnTimer.current = null
      // only the run that scheduled this enemy turn may receive it (a restart in between starts a new run)
      setGame((g) => (g && g.seed === seed ? endTurn(content, g) : g))
      setBusy(false)
      setHint(false)
    }, reducedMotion() ? 0 : 520)
  }, [game, busy, paused, content, cancelCast, tutAllowsEnd])
  useEffect(() => () => {
    if (endTurnTimer.current !== null) window.clearTimeout(endTurnTimer.current)
  }, [])

  const pickReward = useCallback(
    (cardId: string | null) => {
      if (cardId) sfx('reward')
      if (tut) {
        // the practice fight ends at the reward pick: nothing is added to a deck
        if (tStep?.kind === 'reward' && !tut.confirmSkip) advanceTut()
        return
      }
      setGame((g) => (g ? chooseReward(content, g, cardId) : g))
      setFloaters([]) // last fight's numbers must not climb over the next enemy
      setHint(false)
    },
    [content, tut, tStep, advanceTut],
  )

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
      const onControl = e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement
      if (e.key === 'Escape') {
        if (selected) cancelCast()
        else if (tut) {
          if (tStep?.kind !== 'wrap') askSkip(!tut.confirmSkip)
        } else if (game && game.phase === 'fight' && !busy) setPaused((p) => !p)
        e.preventDefault()
        return
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return
      if (!game) {
        if (e.key === 'Enter' && !onControl) (tutorialDone ? start() : beginTutorial())
        return
      }
      if (tut) {
        if (tut.confirmSkip || tStep?.kind === 'wrap') return
        // info steps: Enter / Space = Next (a focused button handles its own click)
        if (tStep?.kind === 'info' && (e.key === 'Enter' || e.key === ' ') && !onControl) {
          e.preventDefault()
          advanceTut()
          return
        }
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
        else if (e.key === 'h' || e.key === 'H') toggleHint()
      } else if (game.phase === 'reward') {
        const n = Number(e.key)
        if (n >= 1 && n <= game.rewards.length) pickReward(game.rewards[n - 1].cardId)
        else if (e.key === 's' || e.key === 'S') pickReward(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [game, selected, paused, busy, runEnd, start, openCast, cancelCast, doEndTurn, pickReward, tut, tStep, askSkip, tutorialDone, beginTutorial, advanceTut, toggleHint])

  // pause on tab blur
  useEffect(() => {
    const onBlur = () => !tut && game?.phase === 'fight' && !selected && setPaused(true)
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [game, selected, tut])

  // ------------------------------------------------------------ render
  if (!game) {
    return (
      <div className={`game theme-${course} course-${course} game-ready`}>
        <Scene course={course} variant="menu" />
        <ReadyScreen
          course={course}
          sample={content.sample}
          speech={speech.supported}
          level={jlptLevel}
          setLevel={setJlptLevel}
          focus={focusParam}
          onStart={start}
          cardCount={content.cards.length}
          tutorialDone={tutorialDone}
          onTutorial={beginTutorial}
          onSkipTutorial={() => {
            useStore.getState().setTutorialDone(course, true)
            start()
          }}
        />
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
  // integer scales only: big fighters on a tall desktop, one step smaller while the cast window is open
  const spriteScale = (tall ? 5 : 4) - (selectedCard ? 1 : 0)
  const enemyScale = enemyDef.boss && tall ? spriteScale - 1 : spriteScale
  const nextEnemy = game.phase === 'reward' ? enemyOf(content, game.route[game.stage + 1]) : null
  const mid = (game.hand.length - 1) / 2

  return (
    <div className={`game theme-${course} course-${course}${selectedCard ? ' casting' : ''}`}>
      <Scene course={course} />

      {/* ---------------- HUD: title banner, floor path, turn, pause */}
      <header className="hud" data-coach-avoid>
        <div className={`hud-title px-banner${course === 'ai' ? ' px-banner--teal' : ''}`}>{theme.title}</div>
        {tut ? (
          <div className="route tut-route">
            <span className="px-badge px-badge--dark">Practice fight</span>
          </div>
        ) : (
        <ol className="route" aria-label={`Floor ${game.floor}, fight ${game.stage + 1} of ${STAGES.length}`}>
          {STAGES.map((st, i) => (
            <li
              key={i}
              className={`route-node${i < game.stage ? ' done' : ''}${i === game.stage ? ' now' : ''}${st.boss ? ' boss' : ''}${i > 0 && STAGES[i - 1].floor !== st.floor ? ' new-floor' : ''}`}
              title={`Floor ${st.floor}${st.boss ? ' boss' : ''}`}
            >
              {st.boss ? <PixelSprite sprite={skullIcon} scale={2} /> : <span className="px-num">{i < game.stage ? '✓' : st.floor}</span>}
            </li>
          ))}
        </ol>
        )}
        <div className="hud-right">
          <span className="hud-turn">
            TURN <b className="px-num">{game.turn}</b>
          </span>
          {tut ? (
            <button type="button" className="px-btn px-btn--ghost px-btn--sm" onClick={() => askSkip(true)}>
              Skip tutorial <kbd>Esc</kbd>
            </button>
          ) : (
            <button type="button" className="px-btn px-btn--ghost px-btn--sm" onClick={() => setPaused(true)} aria-label="Pause" data-sfx="off">
              Pause <kbd>Esc</kbd>
            </button>
          )}
        </div>
      </header>

      {/* ---------------- arena: player left, enemy right, both on ground tiles */}
      <section className={`arena${shake ? ' arena-hit' : ''}`}>
        <div className={`fighter player${shake === 'player' ? ' shake' : ''}`}>
          <div className="fighter-top" />
          <div className="sprite-box">
            <PixelSprite sprite={getPlayerSprite(course)} scale={spriteScale} title="You" className="fighter-sprite" />
            <span className="ground" aria-hidden />
            <Floaters list={floaters.filter((f) => f.kind === 'player-hit' || f.kind === 'guard')} />
          </div>
          <div className="plate plate-player" data-tutorial="hp-player">
            <div className="plate-name">
              <PixelSprite sprite={heartIcon} scale={2} />
              <span>You</span>
              {game.player.block > 0 && (
                <span className="px-badge px-badge--teal block-chip" title="Block">
                  <PixelSprite sprite={shieldIcon} scale={2} /> <b className="px-num">{game.player.block}</b>
                </span>
              )}
            </div>
            <Bar label="HP" value={game.player.hp} max={game.player.maxHp} tone="hp" />
          </div>
        </div>

        <div className={`fighter enemy${enemyDef.boss ? ' boss' : ''}${shake === 'enemy' ? ' shake' : ''}${busy ? ' lunge' : ''}`}>
          <div className="fighter-top">
            <div className={`intent intent-${intent.kind}`} title="What the enemy will do when you end your turn" data-tutorial="intent">
              <div className="intent-top">
                <PixelSprite sprite={INTENT_SPRITE[intent.kind]} scale={3} />
                <span className="intent-val px-num">
                  {intent.kind === 'buff' ? `+${Math.ceil((game.demandMet ? Math.floor(intentNum / 2) : intentNum) / 2)} ATK` : game.demandMet ? (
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
                  <span className="intent-mark" aria-hidden />
                  {game.demandMet ? (
                    <>
                      <b>{intent.demand}</b> — interrupted!
                    </>
                  ) : hint ? (
                    <span>{hintHasCard ? 'a glowing spell in your hand answers this' : 'nothing in this hand answers it — guard up'}</span>
                  ) : (
                    <span>counter it: cast what answers this (H = hint)</span>
                  )}
                </div>
              )}
              {hint && enemyDef.hint && <div className="intent-demand intent-hint">Hint: {enemyDef.hint}</div>}
            </div>
          </div>
          <div className="sprite-box">
            <PixelSprite sprite={getEnemySprite(enemyDef.id, course)} scale={enemyScale} title={enemyDef.name} className="fighter-sprite enemy-art" />
            <span className="ground" aria-hidden />
            <Floaters list={floaters.filter((f) => f.kind === 'enemy-hit' || f.kind === 'block' || f.kind === 'fizzle')} />
          </div>
          <div className="plate plate-enemy" data-tutorial="hp-enemy">
            <div className="plate-name">
              <span className={`enemy-name px-banner${course === 'ai' ? ' px-banner--teal' : ''}`}>{enemyDef.name}</span>
              {enemyDef.boss && <span className="px-badge px-badge--red boss-tag">BOSS</span>}
              {game.enemy.block > 0 && (
                <span className="px-badge px-badge--teal block-chip" title="Enemy block">
                  <PixelSprite sprite={shieldIcon} scale={2} /> <b className="px-num">{game.enemy.block}</b>
                </span>
              )}
              {game.enemy.strength > 0 && (
                <span className="px-badge px-badge--red str-chip" title="Enemy strength">
                  <PixelSprite sprite={starIcon} scale={2} /> <b className="px-num">+{game.enemy.strength}</b>
                </span>
              )}
            </div>
            <Bar label="Enemy HP" value={game.enemy.hp} max={game.enemy.maxHp} tone="enemy" />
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
          </div>
        </div>
      </section>

      {/* ---------------- lesson strip: why the last thing happened */}
      <div
        className={`lesson${lesson ? ` lesson-${lesson.type}` : ''}${lessonOpen ? ' open' : ''}`}
        aria-live="polite"
        hidden={!!selectedCard}
        data-tutorial="lesson"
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

      {/* ---------------- cast bar: a JRPG-style text window with the incantation */}
      {selectedCard && (
        <form
          className="castbar"
          data-sfx="off"
          data-tutorial="castbar"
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
            {/* the card face may clamp a long description: the full (masked) text is always readable here */}
            {castSpell && !castSpell.gloss.includes(maskAnswer(selectedCard, selectedCard.meaning)) && (
              <span className="cast-meaning">Card: {maskAnswer(selectedCard, selectedCard.meaning)}</span>
            )}
            {hint && <span className="cast-hint">Hint: starts with “{[...(selectedCard.reading ?? selectedCard.answers[0] ?? '')][0]}…”</span>}
          </div>
          <div className="crit-track" title="Cast within 4 seconds for a quick-cast ×1.25">
            <div key={selected} className="crit-fill" style={{ animationDuration: `${CRIT_MS}ms` }} />
          </div>
          <div className="cast-row">
            <input
              ref={inputRef}
              className="px-inset"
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
              <button type="button" className={`px-btn px-btn--ghost mic${speech.listening ? ' on' : ''}`} onClick={listen} aria-label="Speak the card">
                <span className="mic-icon" aria-hidden />
                Speak
              </button>
            ) : null}
            <button type="submit" className={`px-btn${course === 'ai' ? ' px-btn--teal' : ''}`}>
              Cast <kbd>Enter</kbd>
            </button>
            <button type="button" className="px-btn px-btn--ghost" onClick={cancelCast}>
              Cancel <kbd>Esc</kbd>
            </button>
          </div>
          <div className="cast-note">{speechMsg || (speech.supported ? 'Press Speak and say it, or type it.' : 'Voice not supported in this browser — typing only.')}</div>
          <span className="cast-cursor" aria-hidden />
        </form>
      )}

      {/* ---------------- player tray */}
      <footer className="tray">
        <div className="tray-left">
          <div className="energy" data-tutorial="energy" aria-label={`Energy ${game.player.energy} of ${game.player.maxEnergy}`}>
            {Array.from({ length: game.player.maxEnergy }, (_, i) => (
              <PixelSprite key={i} sprite={orbIcon} scale={3} className={`orb${i < game.player.energy ? ' full' : ''}`} />
            ))}
            <span className="energy-num px-num">
              {game.player.energy}/{game.player.maxEnergy}
            </span>
          </div>
          <div className="piles">
            <Pile label="Draw" title="Draw pile" n={game.draw.length} />
            <Pile label="Discard" title="Discard pile" n={game.discard.length} />
            <Pile label="Deck" title="Deck size" n={game.deck.length} />
          </div>
        </div>
        <div className="hand">
          {game.hand.map((h, i) => {
            const c = cardOf(content, h.cardId)
            const d = Math.abs(i - mid)
            return (
              <CardView
                key={h.uid}
                card={c}
                hotkey={i + 1}
                selected={selected === h.uid}
                disabled={c.cost > game.player.energy || busy || !tutAllowsCard(c.id)}
                highlight={(hint && demandCard(h.uid)) || (tStep?.kind === 'play' && tStep.cardId === c.id && !tut?.confirmSkip)}
                tutorialId={`card-${c.id}`}
                revealedTags={game.enemy.revealed}
                onClick={() => (selected === h.uid ? cancelCast() : openCast(h.uid))}
                style={{ '--fan-y': `${Math.round(d * d * 6)}px`, zIndex: 10 - Math.round(d) } as CSSProperties}
              />
            )
          })}
          {game.hand.length === 0 && game.phase === 'fight' && <div className="hand-empty px-panel px-panel--dark">Hand empty — end your turn.</div>}
        </div>
        <div className="tray-right">
          <button
            type="button"
            className={`px-btn px-btn--lg px-btn--red end-turn${game.player.energy === 0 || !game.hand.some((h) => canPlay(content, game, h.uid)) ? ' pulse' : ''}`}
            onClick={doEndTurn}
            disabled={busy || game.phase !== 'fight' || !tutAllowsEnd}
            data-tutorial="end-turn"
          >
            End turn <kbd>E</kbd>
          </button>
          <button
            type="button"
            className={`px-btn px-btn--sm ${hint ? 'px-btn--teal on' : 'px-btn--ghost'}`}
            onClick={toggleHint}
            aria-pressed={hint}
            disabled={!tutAllowsHint}
            data-tutorial="hint-btn"
          >
            Hint <kbd>H</kbd>
          </button>
        </div>
      </footer>

      {/* ---------------- reward */}
      {game.phase === 'reward' && nextEnemy && tStep?.kind !== 'wrap' && (
        <div className="overlay">
          <div className="px-panel panel reward">
            <h2 className="px-title">Victory!</h2>
            <p className="reward-sub">Choose a spell to add to your deck</p>
            {!tut && (
            <div className="reward-next px-inset">
              <PixelSprite sprite={getEnemySprite(nextEnemy.id, course)} scale={2} />
              <span>
                Next: <b>{nextEnemy.name}</b>
                <br />
                <span className="muted">
                  Healed to <b className="px-num">{game.player.hp}/{game.player.maxHp}</b> HP
                </span>
              </span>
            </div>
            )}
            <div className="reward-cards" data-tutorial="reward-cards">
              {game.rewards.map((r, i) => (
                <CardView
                  key={r.cardId}
                  size="full"
                  card={cardOf(content, r.cardId)}
                  hotkey={i + 1}
                  badge={r.why === 'focus' ? 'Echo' : r.why === 'counter' ? 'Counter' : undefined}
                  tutorialId="reward-card"
                  onClick={() => pickReward(r.cardId)}
                />
              ))}
            </div>
            <p className="muted small">
              <b>Echo</b> = a spell that misfired, back for a rematch. <b>Counter</b> = fits what the next enemy fears.
            </p>
            <button type="button" className="px-btn px-btn--ghost" onClick={() => pickReward(null)}>
              Skip — keep my deck lean <kbd>S</kbd>
            </button>
          </div>
        </div>
      )}

      {/* ---------------- pause */}
      {paused && game.phase === 'fight' && (
        <div className="overlay">
          <div className="px-panel panel pause">
            <h2 className="px-title">Paused</h2>
            <button type="button" className={`px-btn${course === 'ai' ? ' px-btn--teal' : ''}`} onClick={() => setPaused(false)} autoFocus data-sfx="off">
              Resume <kbd>Esc</kbd>
            </button>
            <button type="button" className="px-btn px-btn--ghost" onClick={start}>
              Restart run
            </button>
            <Link className="px-btn px-btn--ghost" to="/">
              Quit to home
            </Link>
            <p className="muted small">Keys: 1–5 pick a card · Enter cast · E end turn · H hint · Esc pause · M mute</p>
          </div>
        </div>
      )}

      {/* ---------------- result */}
      {tut && tStep && game && <TutorialCoach course={course} game={game} content={content} tut={tut} step={tStep} index={tut.step} total={steps.length - 1} selectedCardId={selectedCard?.id ?? null} onNext={advanceTut} onAskSkip={askSkip} onSkip={skipTutorial} onReplay={beginTutorial} onStartRun={start} level={jlptLevel} />}

      {runEnd && <ResultScreen game={game} course={course} end={runEnd} cardName={(id) => cardOf(content, id)} onAgain={start} />}
    </div>
  )
}

/** Seconds to wait after an event before the next one's sound (so a killing blow, the defeat and the fanfare don't overlap). */
const EVENT_GAP: Partial<Record<GameEvent['type'], number>> = { cast: 0.18, fizzle: 0.15, enemy: 0.12, 'fight-won': 0.55 }

/** The sound for one engine event (the sounds follow the same events as the floaters / lesson strip). */
function playEventSound(e: GameEvent, delay: number) {
  const has = (re: RegExp) => e.reasons.some((r) => re.test(r.label))
  if (e.type === 'cast') {
    const weak = has(/^Weak!/)
    const resist = has(/^Resisted/)
    if ((e.block ?? 0) > 0 && !e.damage) sfx('guard', { weak, delay })
    else {
      sfx('cast', { delay })
      sfx('hit', { weak: weak && !resist, resist: resist && !weak, crit: !!e.crit, delay: delay + 0.06 })
    }
    if (has(/^(Sentence!|Chain)/)) sfx('combo', { delay: delay + 0.2 })
  } else if (e.type === 'fizzle') sfx('fizzle', { delay })
  else if (e.type === 'enemy') {
    if (e.damage && e.damage > 0) sfx('enemyAttack', { delay })
    else if (/guards/.test(e.text)) sfx('enemyGuard', { delay })
    else if (/powers up/.test(e.text)) sfx('enemyBuff', { delay })
    else sfx('blocked', { delay })
  } else if (e.type === 'fight-won') sfx('enemyDefeated', { delay: delay + 0.05 })
  else if (e.type === 'run-won') sfx('victory', { delay: delay + 0.15 })
  else if (e.type === 'run-lost') sfx('playerDefeated', { delay: delay + 0.2 })
  else if (e.type === 'fight-start') sfx('nextEnemy', { delay })
}

function castPrompt(card: Card, hasLine: boolean): string {
  if (card.course === 'ja') return hasLine ? 'Complete the incantation: say or type the missing words' : 'Speak the words that carry this meaning'
  return 'Name the technique to release the spell'
}

/** Segmented pixel HP bar with the numbers in the pixel number font. */
function Bar({ label, value, max, tone }: { label: string; value: number; max: number; tone: 'hp' | 'enemy' }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100))
  return (
    <div className={`hpbar hpbar-${tone}${pct <= 30 ? ' low' : ''}`} role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <span className="hpbar-tag px-num" aria-hidden>
        HP
      </span>
      <span className={`px-bar px-bar--lg ${tone === 'hp' ? 'px-bar--xp' : 'px-bar--hp'}`} style={{ '--value': `${pct}%`, '--px-seg': '10px' } as CSSProperties} />
      <span className="hpbar-num px-num">
        {value}/{max}
      </span>
    </div>
  )
}

/** A small pixel card stack with a count (draw / discard / deck). */
function Pile({ label, title, n }: { label: string; title: string; n: number }) {
  return (
    <span className={`pile pile-${label.toLowerCase()}${n === 0 ? ' empty' : ''}`} title={title} aria-label={`${title}: ${n}`}>
      <span className="pile-stack" aria-hidden>
        <span className="pile-n px-num">{n}</span>
      </span>
      <span className="pile-label" aria-hidden>
        {label}
      </span>
    </span>
  )
}

/** Floating numbers stack in a column above the sprite's head (newest nearest the head), never across the sprite or the name plate. */
function Floaters({ list }: { list: Floater[] }) {
  const ref = useRef<HTMLDivElement>(null)
  // Keep the stack clear of what sits above the head (the HUD's TURN / Pause on desktop, the intent panel on a
  // phone): if it would reach into one, slide it down (over the sprite), but never down onto the name plate.
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const place = () => {
      box.style.transform = ''
      const kids = Array.from(box.children) as HTMLElement[]
      if (!kids.length) return
      const r = box.getBoundingClientRect()
      const left = r.left + Math.min(...kids.map((k) => k.offsetLeft))
      const right = r.left + Math.max(...kids.map((k) => k.offsetLeft + k.offsetWidth))
      const top = r.top + Math.min(...kids.map((k) => k.offsetTop))
      let clear = top
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('.hud, .intent'))) {
        const o = el.getBoundingClientRect()
        if (o.height < 1 || o.right <= left || o.left >= right || o.bottom <= top || o.top >= r.bottom) continue
        clear = Math.max(clear, o.bottom + 16) // + the 12px the float-out drifts up
      }
      const spriteBottom = box.parentElement?.getBoundingClientRect().bottom ?? r.bottom
      const shift = Math.max(0, Math.min(clear - top, spriteBottom - 8 - r.bottom))
      if (shift > 0) box.style.transform = `translateY(${Math.round(shift)}px)`
    }
    // the fighters move when the cast window closes (sprites step back up a scale): follow the sprite box while shown
    let raf = 0
    let last = ''
    const tick = () => {
      const p = box.parentElement?.getBoundingClientRect()
      const key = p ? `${Math.round(p.left)},${Math.round(p.top)},${Math.round(p.width)},${Math.round(p.height)},${window.innerWidth},${window.innerHeight}` : ''
      if (key !== last) {
        last = key
        place()
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [list])
  if (!list.length) return null
  return (
    <div className="floaters" aria-hidden ref={ref}>
      {list.map((f) => (
        <FloatText key={f.id} f={f} />
      ))}
    </div>
  )
}

function FloatText({ f }: { f: Floater }) {
  return (
    <div className={`floater floater-${f.kind}`}>
      <div className="floater-big">
        {f.icon && <PixelSprite sprite={f.icon === 'shield' ? shieldIcon : starIcon} scale={3} />}
        {f.big}
      </div>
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
  tutorialDone: boolean
  onTutorial: () => void
  onSkipTutorial: () => void
}) {
  const { course, sample, speech, level, setLevel, focus, onStart, cardCount, tutorialDone, onTutorial, onSkipTutorial } = props
  const teal = course === 'ai' ? ' px-btn--teal' : ''
  const t = THEME[course]
  return (
    <div className="ready">
      <nav className="course-tabs" aria-label="Course">
        <Link to="/play/ja" className={`px-btn px-btn--sm ${course === 'ja' ? 'on' : 'px-btn--ghost'}`} aria-current={course === 'ja' ? 'page' : undefined}>
          日本語
        </Link>
        <Link to="/play/ai" className={`px-btn px-btn--sm ${course === 'ai' ? 'px-btn--teal on' : 'px-btn--ghost'}`} aria-current={course === 'ai' ? 'page' : undefined}>
          Foundations of AI
        </Link>
      </nav>
      <div className="ready-hero" aria-hidden>
        <PixelSprite sprite={getPlayerSprite(course)} scale={4} />
        <PixelSprite sprite={mascotSprite} scale={3} />
      </div>
      <h1 className="ready-title px-title">{t.title}</h1>
      <div className="ready-sub">{t.subtitle}</div>
      <div className="px-panel panel ready-panel">
        <p className="goal">
          <b>Goal:</b> clear 3 floors of {t.place} — four fights, then the boss — with a deck of {cardCount > 0 ? 'cards you cast with your voice' : 'cards'}.
        </p>
        <p className="hook">
          <b>The twist:</b> cards are sealed spells. One lands only if you <em>speak or type its incantation</em>, and every enemy is weak to the right
          {course === 'ja' ? ' kind of Japanese' : ' technique for its problem'}: hit that and you deal <b>double damage</b>.
        </p>
        <ul className="rules-mini">
          <li>
            <PixelSprite sprite={swordIcon} scale={2} /> Answer the enemy's intent for +50% and halve its next move.
          </li>
          {course === 'ja' ? (
            <li>
              <PixelSprite sprite={linkIcon} scale={2} /> Vocab then grammar in one turn builds a sentence: +3.
            </li>
          ) : (
            <li>
              <PixelSprite sprite={linkIcon} scale={2} /> A combo card played after another card chains: +3.
            </li>
          )}
          <li>
            <PixelSprite sprite={starIcon} scale={2} /> Cast within 4 s for a quick-cast ×1.25.
          </li>
        </ul>
        {course === 'ja' && (
          <div className="level-pick">
            Market district:
            {(['N3', 'N2'] as const).map((l) => (
              <button key={l} type="button" className={`px-btn px-btn--sm${level === l ? '' : ' px-btn--ghost'}`} aria-pressed={level === l} onClick={() => setLevel(l)}>
                {l}
              </button>
            ))}
          </div>
        )}
        {focus.length > 0 && <p className="muted small">Oato-sensei slipped {focus.length} spell(s) into your starting deck.</p>}
        {tutorialDone ? (
          <div className="ready-actions">
            <button type="button" className={`px-btn px-btn--lg start-btn${teal}`} onClick={onStart} autoFocus>
              Start run <kbd>Enter</kbd>
            </button>
            <button type="button" className="px-btn px-btn--ghost" onClick={onTutorial}>
              How to play
            </button>
          </div>
        ) : (
          <div className="ready-actions">
            <button type="button" className={`px-btn px-btn--lg start-btn${teal}`} onClick={onTutorial} autoFocus>
              Tutorial (2 min) <kbd>Enter</kbd>
            </button>
            <button type="button" className="px-btn px-btn--ghost" onClick={onSkipTutorial}>
              Skip to run
            </button>
          </div>
        )}
        <p className="ready-foot">
          {speech ? 'Voice casting available (allow the microphone).' : 'Voice not supported in this browser — typing only.'} Keys: 1–5 card · Enter cast · E end turn · Esc pause · M mute.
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
      <div className={`px-panel panel result ${won ? 'won' : 'lost'}`}>
        <div className="result-art" aria-hidden>
          {won ? <PixelSprite sprite={mascotSprite} scale={4} /> : <PixelSprite sprite={skullIcon} scale={8} animate={false} />}
        </div>
        <h2 className="px-title">{won ? 'Run cleared!' : `Fallen on floor ${game.floor}`}</h2>
        <div className="result-stats">
          <span className="result-stat">
            <b className="px-num">{game.fightsWon}</b> fights won
          </span>
          <span className="result-stat">
            <b className="px-num">
              {good}/{total}
            </b>{' '}
            spells landed
          </span>
          <span className="result-stat xp-gain">
            <b className="px-num">+{end.xp}</b> XP
          </span>
        </div>
        <div className="result-cols">
          <div className="px-inset result-col">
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
              <p className="muted">{total > 0 ? 'No spell landed this time.' : 'No spells cast this run.'}</p>
            )}
          </div>
          <div className="px-inset result-col">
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
            ) : good > 0 ? (
              <p className="muted">Every spell landed. Flawless!</p>
            ) : (
              <p className="muted">No spells cast this run.</p>
            )}
          </div>
        </div>
        {end.newNodes > 0 ? (
          <p className="nodes">
            +{end.newNodes} new node{end.newNodes > 1 ? 's' : ''} added to your <Link to="/graph">Knowledge Map</Link>
          </p>
        ) : (
          <p className="muted small">Land the same spell twice in a run to add it to your Knowledge Map.</p>
        )}
        <div className="result-actions">
          <button type="button" className={`px-btn px-btn--lg${course === 'ai' ? ' px-btn--teal' : ''}`} onClick={onAgain} autoFocus>
            Play again <kbd>Enter</kbd>
          </button>
          <Link className="px-btn px-btn--ghost px-btn--lg" to="/graph">
            Knowledge Map
          </Link>
        </div>
      </div>
    </div>
  )
}
