import { Link } from 'react-router-dom'
import { useStore } from '../store/useStore'

export default function Home() {
  const { jlptLevel, setJlptLevel } = useStore()
  return (
    <section className="home">
      <h1>Oatosama</h1>
      <p>Draw cards. Speak them. Learn by winning.</p>
      <div className="courses">
        <div className="course-card">
          <h2>日本語 Japanese</h2>
          <label>
            Level{' '}
            <select value={jlptLevel} onChange={(e) => setJlptLevel(e.target.value as 'N3' | 'N2')}>
              <option>N3</option>
              <option>N2</option>
            </select>
          </label>
          <Link to="/play/ja">Play</Link> · <Link to="/tutor/ja">AI Class</Link>
        </div>
        <div className="course-card">
          <h2>Foundations of AI</h2>
          <Link to="/play/ai">Play</Link> · <Link to="/tutor/ai">AI Class</Link>
        </div>
      </div>
    </section>
  )
}
