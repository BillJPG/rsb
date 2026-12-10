import type { CourseId } from '../types'

/** Code-drawn themed backdrop: ja = night market lanterns, ai = dark dungeon with neon circuits. */
export default function Scene({ course }: { course: CourseId }) {
  if (course === 'ja') {
    return (
      <div className="scene scene-ja" aria-hidden>
        <div className="moon" />
        <svg className="string" viewBox="0 0 1000 80" preserveAspectRatio="none">
          <path d="M0 10 Q 250 70 500 30 T 1000 20" fill="none" stroke="#3b2f2a" strokeWidth="2" />
        </svg>
        <div className="lanterns">
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className="lantern" style={{ animationDelay: `${(i % 4) * -0.7}s`, top: `${18 + Math.sin(i * 1.3) * 10}px` }}>
              <span className="lantern-glyph">{['祭', '夜', '市', '灯', '縁', '日', '福', '茶', '飴'][i]}</span>
            </span>
          ))}
        </div>
        <div className="stalls">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="stall" style={{ height: `${50 + ((i * 37) % 40)}px` }} />
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className="scene scene-ai" aria-hidden>
      <svg className="circuits" viewBox="0 0 800 400" preserveAspectRatio="xMidYMid slice">
        <defs>
          <filter id="neon">
            <feGaussianBlur stdDeviation="2.5" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g filter="url(#neon)" fill="none" strokeWidth="2">
          <path className="trace t1" d="M0 60 H180 L220 100 H420 L460 60 H800" stroke="#38e8ff" />
          <path className="trace t2" d="M0 340 H120 L160 300 H360 L400 340 H620 L660 300 H800" stroke="#c45bff" />
          <path className="trace t3" d="M90 0 V40 L130 80 V200 L90 240 V400" stroke="#38e8ff" />
          <path className="trace t2" d="M720 0 V120 L680 160 V260 L720 300 V400" stroke="#c45bff" />
          {[
            [220, 100],
            [460, 60],
            [160, 300],
            [400, 340],
            [130, 200],
            [680, 160],
          ].map(([x, y], i) => (
            <circle key={i} className="node" cx={x} cy={y} r="5" fill="#14121c" stroke={i % 2 ? '#c45bff' : '#38e8ff'} />
          ))}
        </g>
      </svg>
      <div className="bricks" />
    </div>
  )
}
