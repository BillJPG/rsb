// Oato-sensei's coach layer: a dimmed screen with pixel-framed spotlights on the elements a step is about
// (found by data-tutorial="name"), plus a JRPG-style dialog box with the mascot portrait.
// The dim is visual only (pointer-events: none): the page that hosts a step decides which actions it allows.
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PixelSprite, mascotSprite } from '../art'
import type { CourseId } from '../types'
import { sfx } from '../audio'
import './coach.css'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

const PAD = 6
const GAP = 12

/** Elements tagged data-tutorial="... name ..." that are rendered and visible. */
export function findTargets(names: string[]): HTMLElement[] {
  if (typeof document === 'undefined' || !names.length) return []
  const out: HTMLElement[] = []
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-tutorial]'))) {
    const tokens = (el.dataset.tutorial ?? '').split(/\s+/)
    if (!names.some((n) => tokens.includes(n))) continue
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || el.closest('[hidden]')) continue
    out.push(el)
  }
  return out
}

const same = (a: Box[], b: Box[]) => a.length === b.length && a.every((r, i) => r.x === b[i].x && r.y === b[i].y && r.w === b[i].w && r.h === b[i].h)

/** Live viewport boxes of the targets (follows layout, resize and scroll every frame while mounted). */
export function useTargetBoxes(names: string[]): Box[] {
  const [boxes, setBoxes] = useState<Box[]>([])
  const key = names.join(' ')
  useEffect(() => {
    let raf = 0
    let prev: Box[] | null = null
    const tick = () => {
      const next = findTargets(key ? key.split(' ') : []).map((el) => {
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
      })
      if (!prev || !same(prev, next)) {
        prev = next
        setBoxes(next)
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [key])
  return boxes
}

/**
 * Bottom edge (viewport px) of the bars tagged data-coach-avoid that sit at the top of the screen (the battle HUD:
 * turn number + its Skip / Pause button). The dialog is kept below it so it never covers those controls.
 */
export function useSafeTop(): number {
  const [top, setTop] = useState(0)
  useEffect(() => {
    let raf = 0
    let prev = -1
    const tick = () => {
      let next = 0
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-coach-avoid]'))) {
        const r = el.getBoundingClientRect()
        if (r.height < 1 || r.bottom <= 0 || r.top > window.innerHeight * 0.3) continue
        // covered by a modal (e.g. the reward screen): nothing there to protect, use the room
        // (the coach's own dialog may sit there itself: look through it)
        const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2))
        const y = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2))
        const hit = (document.elementsFromPoint?.(x, y) ?? []).find((h) => !h.closest('.coach-root'))
        if (hit && !el.contains(hit)) continue
        next = Math.max(next, Math.round(r.bottom))
      }
      if (next !== prev) {
        prev = next
        setTop(next)
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [])
  return top
}

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Bring the first target fully into view (only when it is not already: never nudges a fitted screen). */
export function revealTarget(names: string[]) {
  const el = findTargets(names)[0]
  if (!el) return
  const r = el.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw) return
  el.scrollIntoView({ block: r.height > vh * 0.5 ? 'start' : 'center', inline: 'center', behavior: reduced() ? 'auto' : 'smooth' })
}

/** **bold** in coach lines. */
export function rich(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>,
  )
}

export interface CoachLayerProps {
  /** data-tutorial names to spotlight. Empty: no spotlight, dialog centred. */
  targets: string[]
  title: string
  children: ReactNode
  /** Buttons (mark the main one with data-coach-primary to receive focus). */
  actions?: ReactNode
  course?: CourseId
  /** e.g. "3 / 12". */
  progress?: string
  /** Changing this moves focus into the dialog (and scrolls the target into view). */
  stepKey: string
  /** 'primary' focuses [data-coach-primary]; 'dialog' focuses the box; 'none' leaves focus alone (e.g. a text field is in use). */
  focus?: 'primary' | 'dialog' | 'none'
  /** Dim the page around the spotlight (default true). */
  dim?: boolean
  /** Window-level Escape handler (pages that handle Escape themselves leave this out). */
  onEscape?: () => void
  /** Extra class on the dialog. */
  className?: string
}

export function CoachLayer({ targets, title, children, actions, course, progress, stepKey, focus = 'primary', dim = true, onEscape, className }: CoachLayerProps) {
  const boxes = useTargetBoxes(targets)
  const safeTop = useSafeTop()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [dlgH, setDlgH] = useState(160)
  const [vp, setVp] = useState(() => ({ w: typeof window !== 'undefined' ? window.innerWidth : 1280, h: typeof window !== 'undefined' ? window.innerHeight : 800 }))
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const targetKey = targets.join(' ')

  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])

  useLayoutEffect(() => {
    const el = dialogRef.current
    if (!el) return
    const measure = () => setDlgH(el.offsetHeight)
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [stepKey])

  // a soft chime as each coach dialog (step) opens, and a closing one when the coach goes away
  useEffect(() => {
    sfx('open', { delay: 0.2 })
  }, [stepKey])
  useEffect(() => () => sfx('close'), [])

  // focus + reveal on every new step
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (targetKey) revealTarget(targetKey.split(' '))
      const d = dialogRef.current
      if (!d || focus === 'none') return
      const primary = focus === 'primary' ? d.querySelector<HTMLElement>('[data-coach-primary]') : null
      ;(primary ?? d).focus({ preventScroll: true })
    }, 30)
    return () => window.clearTimeout(t)
  }, [stepKey, targetKey, focus])

  useEffect(() => {
    if (!onEscape) return
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onEscape()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [onEscape])

  // Place the dialog on the side of the spotlight with more room, so it never covers the target.
  let vis = boxes.map((b) => ({ ...b, y2: b.y + b.h })).filter((b) => b.y2 > 0 && b.y < vp.h)
  // a spotlight taller than the screen (stacked cards on a phone): keep the first target clear, the rest can scroll
  if (vis.length > 1 && Math.max(...vis.map((b) => b.y2)) - Math.min(...vis.map((b) => b.y)) > vp.h * 0.6) vis = vis.slice(0, 1)
  let place: 'top' | 'bottom' | 'center' = 'center'
  let maxH: number | undefined
  // never above the HUD: the "top" slot starts just under it
  const topEdge = safeTop > 0 ? safeTop + GAP / 2 : vp.w <= 600 ? 8 : 12
  if (vis.length) {
    const top = Math.min(...vis.map((b) => b.y)) - PAD
    const bottom = Math.max(...vis.map((b) => b.y2)) + PAD
    const above = top - topEdge
    const below = vp.h - bottom - GAP
    if (below >= dlgH + GAP) place = 'bottom'
    else if (above >= dlgH + GAP) place = 'top'
    else place = below >= above ? 'bottom' : 'top'
    maxH = Math.max(120, (place === 'bottom' ? below : above) - GAP)
  }
  const style: CSSProperties | undefined =
    place === 'center'
      ? safeTop > 0
        ? { top: `${Math.round(topEdge + (vp.h - topEdge) / 2)}px`, maxHeight: `${vp.h - topEdge - 12}px` }
        : undefined
      : { maxHeight: maxH ? `${maxH}px` : undefined, ...(place === 'top' ? { top: `${topEdge}px` } : null) }

  return createPortal(
    <div className={`coach-root${course ? ` course-${course}` : ''}`}>
      {dim && (
        <svg className="coach-dim" width={vp.w} height={vp.h} aria-hidden>
          <defs>
            <mask id={`coach-mask-${uid}`}>
              <rect x="0" y="0" width={vp.w} height={vp.h} fill="white" />
              {boxes.map((b, i) => (
                <rect key={i} x={b.x - PAD} y={b.y - PAD} width={b.w + PAD * 2} height={b.h + PAD * 2} fill="black" />
              ))}
            </mask>
          </defs>
          <rect x="0" y="0" width={vp.w} height={vp.h} className="coach-dim-fill" mask={`url(#coach-mask-${uid})`} />
        </svg>
      )}
      {boxes.map((b, i) => (
        <div key={i} className="coach-frame" aria-hidden style={{ left: b.x - PAD, top: b.y - PAD, width: b.w + PAD * 2, height: b.h + PAD * 2 }} />
      ))}
      <div
        ref={dialogRef}
        className={`coach coach--${place}${className ? ' ' + className : ''}`}
        style={style}
        role="dialog"
        aria-modal="false"
        aria-labelledby={`coach-title-${uid}`}
        aria-describedby={`coach-text-${uid}`}
        tabIndex={-1}
      >
        <div className="coach-portrait" aria-hidden>
          <PixelSprite sprite={mascotSprite} scale={vp.w < 600 ? 2 : 3} />
        </div>
        <div className="coach-body">
          <div className="coach-head">
            <span className="coach-name">
              <span className="coach-mini" aria-hidden>
                <PixelSprite sprite={mascotSprite} scale={1} animate={false} />
              </span>
              Oato-sensei
            </span>
            {progress && <span className="coach-progress px-num">{progress}</span>}
          </div>
          <h2 className="coach-title" id={`coach-title-${uid}`}>
            {title}
          </h2>
          <div className="coach-text" id={`coach-text-${uid}`} aria-live="polite">
            {children}
          </div>
          {actions && <div className="coach-actions">{actions}</div>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
