import { useEffect, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PixelBackdrop, PixelCard, PixelSprite, getEnemySprite, linkIcon, mascotSprite, starIcon, swordIcon, type Sprite } from '../art'
import { logoSprite } from './pixelLogo'
import { useStore } from '../store/useStore'
import { decks } from '../content'
import { WORLDS } from '../game/worlds'
import type { CourseId, JlptLevel } from '../types'
import './home.css'

/** A card counts as mastered once it has been cast correctly at least twice and more often right than wrong. */
const isMastered = (st: { correct: number; wrong: number }) => st.correct >= 2 && st.correct > st.wrong

const RANKS: [number, string][] = [
  [0, 'Oat Sprout'],
  [100, 'Apprentice'],
  [300, 'Spellcaster'],
  [700, 'Lantern Keeper'],
  [1500, 'Grand Sage'],
]

function rankOf(xp: number) {
  let i = 0
  while (i + 1 < RANKS.length && xp >= RANKS[i + 1][0]) i++
  const [floor, name] = RANKS[i]
  const next = RANKS[i + 1]?.[0]
  const pct = next ? Math.round(((xp - floor) / (next - floor)) * 100) : 100
  return { name, level: i + 1, next, pct }
}

interface CourseInfo {
  id: CourseId
  title: string
  sub: string
  blurb: string
  /** Portrait figure for the course card: one of the course's own monsters. */
  sprite: Sprite
}

const COURSES: CourseInfo[] = [
  {
    id: 'ja',
    title: '日本語 Japanese',
    sub: WORLDS.ja.title,
    blurb: 'Yokai customers make demands. Answer with the right grammar: keigo for the shrine elder, hearsay for the gossip cat.',
    sprite: getEnemySprite('ja-n3-chochin-obake', 'ja'),
  },
  {
    id: 'ai',
    title: 'Foundations of AI',
    sub: WORLDS.ai.title,
    blurb: 'Dungeon monsters are ML failure modes. Beat the Overfit Slime with regularisation, the Maze Golem with A*.',
    sprite: getEnemySprite('ai-enemy-overfit-slime', 'ai'),
  },
]

/** Whole-number logo scale that fits the screen: 6 on desktop, 3 on phones (never a blurry fractional scale). */
function useLogoScale(): number {
  const q = '(max-width: 600px)'
  const get = () => (typeof window !== 'undefined' && window.matchMedia?.(q).matches ? 3 : 6)
  const [k, setK] = useState(get)
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return
    const on = () => setK(m.matches ? 3 : 6)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return k
}

export default function Home() {
  const logoScale = useLogoScale()
  const navigate = useNavigate()
  const xp = useStore((s) => s.xp)
  const stats = useStore((s) => s.stats)
  const runs = useStore((s) => s.runs)
  const nodes = useStore((s) => s.nodes)
  const jlptLevel = useStore((s) => s.jlptLevel)
  const setJlptLevel = useStore((s) => s.setJlptLevel)
  const lastCourse = useStore((s) => s.lastCourse)
  const setLastCourse = useStore((s) => s.setLastCourse)
  const playerName = useStore((s) => s.playerName)

  const rank = rankOf(xp)
  const allStats = Object.values(stats)
  const nodeList = Object.values(nodes)
  const perCourse = (c: CourseId) => {
    const cs = allStats.filter((s) => s.cardId.startsWith(c + '-'))
    const cr = runs.filter((r) => r.course === c)
    const seen = cs.reduce((a, s) => a + s.seen, 0)
    const right = cs.reduce((a, s) => a + s.correct, 0)
    return {
      runs: cr.length,
      wins: cr.filter((r) => r.won).length,
      mastered: cs.filter(isMastered).length,
      total: decks[c].cards.length,
      nodes: nodeList.filter((n) => n.course === c).length,
      accuracy: seen ? Math.round((right / seen) * 100) : null,
    }
  }

  /** Card ids that misfired in the latest run of a course: the tutor puts them first (?focus=). */
  const lastMisfires = (c: CourseId) => [...runs].reverse().find((r) => r.course === c)?.weakCards ?? []
  const tutorLink = (c: CourseId) => {
    const ids = lastMisfires(c).slice(0, 5)
    return ids.length ? `/tutor/${c}?focus=${encodeURIComponent(ids.join(','))}` : `/tutor/${c}`
  }

  const go = (c: CourseId, to: string) => {
    setLastCourse(c)
    navigate(to)
  }

  const greeting = runs.length === 0 ? 'Pick a course and play your first run. Every card you master grows your Knowledge Map.' : `Welcome back, ${playerName}. Your weak cards are waiting in AI Class.`

  const bar = (pct: number) => ({ '--value': `${Math.max(0, Math.min(100, pct))}%` }) as CSSProperties

  return (
    <section className="home">
      <header className={`home-title course-${lastCourse}`}>
        <PixelBackdrop course={lastCourse} variant="menu" seed={7} />
        <div className="home-title-shade" aria-hidden />
        <div className="home-mascot">
          <PixelSprite sprite={mascotSprite} scale={logoScale === 3 ? 4 : 5} title="Oato-sensei, the oat bun mascot" />
          <span className="home-mascot-shadow" aria-hidden />
        </div>
        <div className="hero-text">
          <h1 className="home-logo">
            <PixelSprite sprite={logoSprite} scale={logoScale} frameMs={900} className="home-logo-img" />
            <span className="sr-only">Oatosama</span>
            <span className="jp">おーとさま</span>
          </h1>
          <p className="tagline">Draw cards. Speak them. What you know decides who wins.</p>
          <p className="home-greet">
            <span className="home-blink" aria-hidden>
              ▶
            </span>{' '}
            {greeting}
          </p>
        </div>
        <div className="player-card px-panel px-panel--dark" aria-label="Player progress">
          <div className="pc-rank">
            <span className="px-badge px-badge--num">LV{rank.level}</span> <span className="pc-rankname">{rank.name}</span>
          </div>
          <div className="pc-xprow">
            <span className="pc-xplabel px-num">XP</span>
            <span
              className="px-bar px-bar--xp px-bar--lg"
              role="meter"
              aria-label={`${rank.pct}% to next rank`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={rank.pct}
              style={bar(rank.pct)}
            />
          </div>
          <div className="pc-xp">
            <PixelSprite sprite={starIcon} scale={2} /> <span className="px-num">{xp}</span>
            {rank.next ? <span className="muted"> / {rank.next} XP</span> : <span className="muted"> XP</span>}
          </div>
          <div className="pc-stats">
            <div>
              <b className="px-num">{runs.length}</b>
              <span>runs</span>
            </div>
            <div>
              <b className="px-num">{allStats.filter(isMastered).length}</b>
              <span>mastered</span>
            </div>
            <div>
              <b className="px-num">{nodeList.length}</b>
              <span>map nodes</span>
            </div>
          </div>
        </div>
      </header>

      <div className="home-courses">
        {COURSES.map((c) => {
          const s = perCourse(c.id)
          const current = lastCourse === c.id
          const masteredPct = Math.round((s.mastered / Math.max(1, s.total)) * 100)
          const winPct = s.runs ? Math.round((s.wins / s.runs) * 100) : 0
          return (
            <article key={c.id} className={`hcourse px-panel px-panel--${c.id} course-${c.id}${current ? ' current' : ''}`} onClick={() => setLastCourse(c.id)}>
              <button
                type="button"
                className="hcourse-pick"
                aria-pressed={current}
                aria-label={`Choose course: ${c.title}${current ? ' (current)' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setLastCourse(c.id)
                }}
              >
                <PixelCard
                  cost={c.id === 'ja' ? (jlptLevel === 'N3' ? 3 : 2) : 3}
                  title={c.sub}
                  subtitle={c.id === 'ja' ? `JLPT ${jlptLevel}` : 'Search · ML · RL'}
                  kind={c.id === 'ja' ? 'combo' : 'skill'}
                  power={0}
                  course={c.id}
                  sprite={c.sprite}
                  state={current ? 'selected' : 'normal'}
                  seed={c.id === 'ja' ? 3 : 5}
                  className="hcard"
                />
              </button>

              <div className="hcourse-info">
                <div className="hcourse-head">
                  <h2>{c.title}</h2>
                  {current && <span className="px-badge">current</span>}
                </div>
                <div className={`px-banner ${c.id === 'ai' ? 'px-banner--teal' : ''} hcourse-sub`}>{c.sub}</div>
                <p className="hcourse-blurb">{c.blurb}</p>

                {c.id === 'ja' && (
                  <div className="level-pick" role="radiogroup" aria-label="JLPT level">
                    <span className="lp-label">JLPT</span>
                    {(['N3', 'N2'] as JlptLevel[]).map((l) => (
                      <button
                        key={l}
                        type="button"
                        role="radio"
                        aria-checked={jlptLevel === l}
                        className={`px-btn px-btn--sm ${jlptLevel === l ? 'on' : 'px-btn--ghost'}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          setJlptLevel(l)
                          setLastCourse('ja')
                        }}
                      >
                        <span className="px-num">{l}</span>
                      </button>
                    ))}
                  </div>
                )}

                <dl className="hcourse-stats">
                  <dt>Mastered</dt>
                  <dd>
                    <span className="px-bar px-bar--xp" role="meter" aria-label={`${s.mastered} of ${s.total} cards mastered`} aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.mastered} style={bar(masteredPct)} />
                    <b className="px-num">
                      {s.mastered}/{s.total}
                    </b>
                  </dd>
                  <dt>Runs won</dt>
                  <dd>
                    <span className="px-bar px-bar--hp" role="meter" aria-label={`${s.wins} of ${s.runs} runs won`} aria-valuemin={0} aria-valuemax={Math.max(1, s.runs)} aria-valuenow={s.wins} style={bar(winPct)} />
                    <b className="px-num">
                      {s.wins}/{s.runs}
                    </b>
                  </dd>
                  <dt>Accuracy</dt>
                  <dd>
                    <span className="px-bar px-bar--sp" role="meter" aria-label={`Accuracy ${s.accuracy ?? 0}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.accuracy ?? 0} style={bar(s.accuracy ?? 0)} />
                    <b className="px-num">{s.accuracy === null ? '--' : `${s.accuracy}%`}</b>
                  </dd>
                </dl>
                <div className="hcourse-nodes muted">
                  <PixelSprite sprite={linkIcon} scale={2} /> {s.nodes} map nodes
                </div>
              </div>

              <div className="hcourse-actions">
                <button type="button" className="px-btn px-btn--lg big-entry" onClick={(e) => { e.stopPropagation(); go(c.id, `/play/${c.id}`) }}>
                  <PixelSprite sprite={swordIcon} scale={3} />
                  <span className="be-text">
                    <span className="be-title">Play</span>
                    <span className="be-sub">Cast spells by voice or keys</span>
                  </span>
                </button>
                <button type="button" className="px-btn px-btn--lg px-btn--teal big-entry" onClick={(e) => { e.stopPropagation(); go(c.id, tutorLink(c.id)) }}>
                  <PixelSprite sprite={mascotSprite} scale={1} animate={false} />
                  <span className="be-text">
                    <span className="be-title">AI Class</span>
                    <span className="be-sub">{lastMisfires(c.id).length ? `Review ${lastMisfires(c.id).length} misfired spell(s)` : 'Sensei fixes weak cards'}</span>
                  </span>
                </button>
                <button type="button" className="px-btn px-btn--lg px-btn--ghost big-entry" onClick={(e) => { e.stopPropagation(); go(c.id, '/graph') }}>
                  <PixelSprite sprite={linkIcon} scale={3} />
                  <span className="be-text">
                    <span className="be-title">Knowledge Map</span>
                    <span className="be-sub">Notes & mind maps</span>
                  </span>
                </button>
              </div>
            </article>
          )
        })}
      </div>

      <footer className="home-foot px-panel px-panel--dark">
        Learning loop: <b>Play</b> to find what you don't know → <b>AI Class</b> to fix it → <b>Knowledge Map</b> to keep it. Progress lives in this browser
        (localStorage). <Link to="/graph">Open the map</Link>
      </footer>
    </section>
  )
}
