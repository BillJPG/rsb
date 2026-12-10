import { NavLink, Route, Routes } from 'react-router-dom'
import Home from './pages/Home'
import GamePage from './game/GamePage'
import TutorPage from './tutor/TutorPage'
import GraphPage from './graph/GraphPage'
import { useStore } from './store/useStore'

export default function App() {
  const xp = useStore((s) => s.xp)
  return (
    <div className="app">
      <nav className="topnav">
        <NavLink to="/" className="brand">Oatosama</NavLink>
        <NavLink to="/play/ja">Play</NavLink>
        <NavLink to="/tutor/ja">AI Class</NavLink>
        <NavLink to="/graph">Knowledge Map</NavLink>
        <span className="xp">✦ {xp} XP</span>
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/play/:course" element={<GamePage />} />
          <Route path="/tutor/:course" element={<TutorPage />} />
          <Route path="/graph" element={<GraphPage />} />
        </Routes>
      </main>
    </div>
  )
}
