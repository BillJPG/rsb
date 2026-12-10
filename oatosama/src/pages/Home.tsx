import { Link, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore'
import { decks } from '../content'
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

/** Oato, the mascot: an oat bun with glasses and a moustache. Drawn in SVG, no assets. */
export function Oato({ size = 150 }: { size?: number }) {
  return (
    <svg className="oato" width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="Oato, the oat bun mascot">
      <defs>
        <radialGradient id="oato-bun" cx="45%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#ffe2a8" />
          <stop offset="70%" stopColor="#f0b766" />
          <stop offset="100%" stopColor="#c98a3d" />
        </radialGradient>
      </defs>
      <ellipse cx="60" cy="108" rx="34" ry="6" fill="#000" opacity=".35" />
      <g className="oato-body">
        <path d="M18 70 C18 36 38 18 60 18 C82 18 102 36 102 70 C102 92 84 102 60 102 C36 102 18 92 18 70Z" fill="url(#oato-bun)" stroke="#8a5a22" strokeWidth="2" />
        {/* oat flakes */}
        <ellipse cx="44" cy="32" rx="5" ry="2.4" fill="#fff3d6" transform="rotate(-25 44 32)" />
        <ellipse cx="62" cy="26" rx="5" ry="2.4" fill="#fff3d6" transform="rotate(8 62 26)" />
        <ellipse cx="79" cy="34" rx="5" ry="2.4" fill="#fff3d6" transform="rotate(30 79 34)" />
        {/* glasses */}
        <g fill="#1d1a28" fillOpacity=".15" stroke="#2a2238" strokeWidth="2.5">
          <circle cx="45" cy="60" r="11" />
          <circle cx="75" cy="60" r="11" />
        </g>
        <path d="M56 60 L64 60" stroke="#2a2238" strokeWidth="2.5" />
        <g className="oato-eyes" fill="#2a2238">
          <circle cx="45" cy="61" r="3.4" />
          <circle cx="75" cy="61" r="3.4" />
        </g>
        <circle cx="34" cy="76" r="5" fill="#ff8a7a" opacity=".45" />
        <circle cx="86" cy="76" r="5" fill="#ff8a7a" opacity=".45" />
        {/* moustache */}
        <path d="M60 76 C54 70 44 72 40 80 C46 78 52 80 60 79 C68 80 74 78 80 80 C76 72 66 70 60 76Z" fill="#5b3a1a" />
        <path d="M54 86 Q60 90 66 86" stroke="#5b3a1a" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      </g>
      {/* sparkle */}
      <path className="oato-spark" d="M104 20 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3z" fill="#f5b14c" />
    </svg>
  )
}

interface CourseInfo {
  id: CourseId
  title: string
  sub: string
  blurb: string
  icon: string
}

const COURSES: CourseInfo[] = [
  {
    id: 'ja',
    title: '日本語 Japanese',
    sub: 'Kotodama Night Market',
    blurb: 'Yokai customers make demands. Answer with the right grammar: keigo for the shrine elder, hearsay for the gossip cat.',
    icon: '🏮',
  },
  {
    id: 'ai',
    title: 'Foundations of AI',
    sub: 'Gradient Depths',
    blurb: 'Dungeon monsters are ML failure modes. Beat the Overfit Slime with regularisation, the Maze Golem with A*.',
    icon: '🧠',
  },
]

export default function Home() {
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

  return (
    <section className="home">
      <header className="home-hero">
        <Oato />
        <div className="hero-text">
          <h1>
            Oatosama <span className="jp">おーとさま</span>
          </h1>
          <p className="tagline">Draw cards. Speak them. What you know decides who wins.</p>
          <p className="muted">{greeting}</p>
        </div>
        <div className="player-card" aria-label="Player progress">
          <div className="pc-rank">
            <span className="pc-lv">Lv {rank.level}</span> {rank.name}
          </div>
          <div className="xpbar" aria-label={`${rank.pct}% to next rank`}>
            <div style={{ width: `${rank.pct}%` }} />
          </div>
          <div className="pc-xp">
            ✦ {xp} XP{rank.next ? <span className="muted"> / {rank.next}</span> : null}
          </div>
          <div className="pc-stats">
            <div>
              <b>{runs.length}</b>
              <span>runs</span>
            </div>
            <div>
              <b>{allStats.filter(isMastered).length}</b>
              <span>cards mastered</span>
            </div>
            <div>
              <b>{nodeList.length}</b>
              <span>map nodes</span>
            </div>
          </div>
        </div>
      </header>

      <div className="home-courses">
        {COURSES.map((c) => {
          const s = perCourse(c.id)
          return (
            <article key={c.id} className={`hcourse hcourse-${c.id}${lastCourse === c.id ? ' current' : ''}`} onClick={() => setLastCourse(c.id)}>
              <div className="hcourse-head">
                <span className="hcourse-icon" aria-hidden>
                  {c.icon}
                </span>
                <div>
                  <h2>{c.title}</h2>
                  <div className="hcourse-sub">{c.sub}</div>
                </div>
                {lastCourse === c.id && <span className="badge">current</span>}
              </div>
              <p className="hcourse-blurb">{c.blurb}</p>

              {c.id === 'ja' && (
                <div className="level-pick" role="radiogroup" aria-label="JLPT level">
                  <span className="muted">JLPT level</span>
                  {(['N3', 'N2'] as JlptLevel[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      role="radio"
                      aria-checked={jlptLevel === l}
                      className={jlptLevel === l ? 'on' : ''}
                      onClick={(e) => {
                        e.stopPropagation()
                        setJlptLevel(l)
                        setLastCourse('ja')
                      }}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              )}

              <div className="hcourse-stats">
                <span>
                  <b>{s.mastered}</b>/{s.total} mastered
                </span>
                <span>
                  <b>{s.wins}</b>/{s.runs} runs won
                </span>
                <span>
                  <b>{s.accuracy ?? '–'}</b>
                  {s.accuracy !== null && '%'} accuracy
                </span>
                <span>
                  <b>{s.nodes}</b> nodes
                </span>
              </div>
              <div className="mastery-bar">
                <div style={{ width: `${Math.round((s.mastered / Math.max(1, s.total)) * 100)}%` }} />
              </div>

              <div className="hcourse-actions">
                <button type="button" className="big-entry play" onClick={() => go(c.id, `/play/${c.id}`)}>
                  <span className="be-icon">⚔️</span>
                  <span className="be-title">Play</span>
                  <span className="be-sub">Card roguelite: cast by speaking or typing</span>
                </button>
                <button type="button" className="big-entry tutor" onClick={() => go(c.id, tutorLink(c.id))}>
                  <span className="be-icon">🎓</span>
                  <span className="be-title">AI Class</span>
                  <span className="be-sub">{lastMisfires(c.id).length ? `Oato-sensei reviews the ${lastMisfires(c.id).length} spell(s) that misfired last run` : 'Oato-sensei reviews your weak cards'}</span>
                </button>
                <button type="button" className="big-entry map" onClick={() => go(c.id, '/graph')}>
                  <span className="be-icon">🕸️</span>
                  <span className="be-title">Knowledge Map</span>
                  <span className="be-sub">Notes, cards and mind maps you unlocked</span>
                </button>
              </div>
            </article>
          )
        })}
      </div>

      <footer className="home-foot muted">
        Learning loop: <b>Play</b> to find what you don't know → <b>AI Class</b> to fix it → <b>Knowledge Map</b> to keep it. Progress lives in this browser
        (localStorage). <Link to="/graph">Open the map</Link>
      </footer>
    </section>
  )
}
