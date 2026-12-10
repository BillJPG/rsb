// First-visit coach tips (3 steps max) for AI Class and the Knowledge Map, plus the "?" button that replays them.
import { useCallback, useEffect, useState } from 'react'
import { useStore, type TipKey } from '../store/useStore'
import type { CourseId } from '../types'
import { CoachLayer, rich } from './Coach'

export interface Tip {
  /** data-tutorial names to spotlight (the first present one wins; none present: no spotlight). */
  targets: string[]
  title: string
  text: string
}

export default function CoachTips({ tipKey, tips, course, label }: { tipKey: TipKey; tips: Tip[]; course?: CourseId; label: string }) {
  const seen = useStore((s) => s.tipsSeen[tipKey])
  const setTipSeen = useStore((s) => s.setTipSeen)
  const [i, setI] = useState<number | null>(null)

  // First visit: open once the page has painted; mark as seen right away so a reload never nags.
  useEffect(() => {
    if (seen) return
    const t = window.setTimeout(() => {
      setI(0)
      setTipSeen(tipKey, true)
    }, 350)
    return () => window.clearTimeout(t)
  }, [seen, tipKey, setTipSeen])

  const close = useCallback(() => setI(null), [])
  const tip = i === null ? null : tips[i]
  const last = i !== null && i >= tips.length - 1
  return (
    <>
      <button type="button" className="coach-help" onClick={() => setI(0)} aria-label={`Show tips: ${label}`} title="Show tips">
        ?
      </button>
      {tip && (
        <CoachLayer
          targets={tip.targets}
          title={tip.title}
          course={course}
          progress={`${i! + 1} / ${tips.length}`}
          stepKey={`${tipKey}-${i}`}
          onEscape={close}
          actions={
            <>
              {i! > 0 && (
                <button type="button" className="px-btn px-btn--ghost px-btn--sm" onClick={() => setI(i! - 1)}>
                  ◂ Back
                </button>
              )}
              <button type="button" className={`px-btn px-btn--sm${course === 'ai' ? ' px-btn--teal' : ''}`} data-coach-primary onClick={() => (last ? close() : setI(i! + 1))}>
                {last ? 'Got it' : 'Next ▸'}
              </button>
              {!last && (
                <button type="button" className="px-btn px-btn--ghost px-btn--sm coach-skip" onClick={close}>
                  Close tips <kbd>Esc</kbd>
                </button>
              )}
            </>
          }
        >
          <p>{rich(tip.text)}</p>
        </CoachLayer>
      )}
    </>
  )
}
