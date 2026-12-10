import { Suspense, lazy, useEffect } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import Home from './pages/Home'
import GamePage from './game/GamePage'
import TutorPage from './tutor/TutorPage'
import { useStore } from './store/useStore'

// The force-graph bundle is large; load it only when the map is opened.
const GraphPage = lazy(() => import('./graph/GraphPage'))

/** Remember the course of the last /play/:course or /tutor/:course visit so the nav follows it. */
function useTrackCourse() {
  const { pathname } = useLocation()
  const setLastCourse = useStore((s) => s.setLastCourse)
  useEffect(() => {
    const m = /^\/(?:play|tutor)\/(ja|ai)\b/.exec(pathname)
    if (m) setLastCourse(m[1] as 'ja' | 'ai')
  }, [pathname, setLastCourse])
}

export default function App() {
  useTrackCourse()
  const xp = useStore((s) => s.xp)
  const course = useStore((s) => s.lastCourse)
  return (
    <div className="app">
      <nav className="topnav">
        <NavLink to="/" className="brand">
          Oatosama
        </NavLink>
        <NavLink to={`/play/${course}`}>Play</NavLink>
        <NavLink to={`/tutor/${course}`}>AI Class</NavLink>
        <NavLink to="/graph">Knowledge Map</NavLink>
        <span className="nav-course" title="Current course (switch on Home)">
          {course === 'ja' ? '日本語' : 'AI'}
        </span>
        <span className="xp">✦ {xp} XP</span>
      </nav>
      <main>
        <Suspense fallback={<p className="muted">Loading…</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/play/:course" element={<GamePage />} />
          <Route path="/tutor/:course" element={<TutorPage />} />
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/play" element={<Navigate to={`/play/${course}`} replace />} />
          <Route path="/tutor" element={<Navigate to={`/tutor/${course}`} replace />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
      </main>
    </div>
  )
}

function NotFound() {
  return (
    <section style={{ padding: '3rem 1rem', textAlign: 'center' }}>
      <h2>Nothing here</h2>
      <p className="muted">This path leads nowhere in the market.</p>
      <p>
        <Link to="/">Back to home</Link> · <Link to="/play/ja">Play 日本語</Link> · <Link to="/play/ai">Play AI</Link> · <Link to="/graph">Knowledge Map</Link>
      </p>
    </section>
  )
}
