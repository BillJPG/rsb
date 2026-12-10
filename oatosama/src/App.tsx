import { Suspense, lazy, useEffect } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import Home from './pages/Home'
import GamePage from './game/GamePage'
import TutorPage from './tutor/TutorPage'
import { useStore } from './store/useStore'
import { PixelSprite, mascotSprite, starIcon } from './art'
import { installAudioUnlock, installUiSounds, setAudioSettings, sfx } from './audio'
import SoundControl from './audio/SoundControl'
import './pages/chrome.css'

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

/** Keep the synth in step with the persisted sound settings; M toggles mute (not while typing). */
function useSound() {
  const sound = useStore((s) => s.sound)
  useEffect(() => {
    installAudioUnlock()
    installUiSounds()
  }, [])
  useEffect(() => setAudioSettings(sound), [sound])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'm' && e.key !== 'M') return
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      const t = e.target as HTMLElement | null
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable)) return
      const wasMuted = useStore.getState().sound.muted
      useStore.getState().toggleMute()
      if (wasMuted) window.setTimeout(() => sfx('toggle'), 30)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export default function App() {
  useTrackCourse()
  useSound()
  const xp = useStore((s) => s.xp)
  const course = useStore((s) => s.lastCourse)
  return (
    <div className="app">
      <nav className="topnav px-nav" aria-label="Main">
        <NavLink to="/" className="brand" end>
          <PixelSprite sprite={mascotSprite} scale={1} animate={false} />
          <span>OATOSAMA</span>
        </NavLink>
        <NavLink to={`/play/${course}`} className="px-navlink">Play</NavLink>
        <NavLink to={`/tutor/${course}`} className="px-navlink">AI Class</NavLink>
        <NavLink to="/graph" className="px-navlink">
          <span className="nl-long">Knowledge </span>Map
        </NavLink>
        <span className={`nav-course course-${course}`} title="Current course (switch on Home)">
          {course === 'ja' ? '日本語' : 'AI'}
        </span>
        <span className="xp" aria-label={`${xp} XP`}>
          <PixelSprite sprite={starIcon} scale={2} /> {xp}<span className="xp-unit"> XP</span>
        </span>
        <SoundControl />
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
    <section className="px-panel px-notfound">
      <PixelSprite sprite={mascotSprite} scale={4} />
      <h2>Nothing here</h2>
      <p className="muted">This path leads nowhere in the market.</p>
      <p>
        <Link to="/">Back to home</Link> · <Link to="/play/ja">Play 日本語</Link> · <Link to="/play/ai">Play AI</Link> · <Link to="/graph">Knowledge Map</Link>
      </p>
    </section>
  )
}
