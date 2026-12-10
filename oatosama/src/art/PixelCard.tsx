import type { CSSProperties, ReactNode } from 'react'
import type { CardKind, CourseId } from '../types'
import PixelBackdrop from './Backdrop'
import PixelSprite from './PixelSprite'
import type { Sprite } from './pixel'
import { cardIcons, orbIcon } from './sprites/common'
import './art.css'

export type PixelCardState = 'normal' | 'selected' | 'disabled' | 'lit'

export interface PixelCardProps {
  cost: number
  /**
   * Banner text. In the game, cards are sealed spells: pass the MASKED gloss (what the spell does),
   * never the card's name/answer.
   */
  title: string
  subtitle?: string
  kind: CardKind
  power: number
  course: CourseId
  /** Figure in the portrait window. Defaults to the big kind icon. */
  sprite?: Sprite
  state?: PixelCardState
  /** Extra content under the stats (hotkey, revealed tags...). */
  children?: ReactNode
  className?: string
  style?: CSSProperties
  /** Seed for the portrait backdrop, so cards in a hand don't all look identical. */
  seed?: number
}

const KIND_LABEL: Record<CardKind, string> = { attack: 'Attack', guard: 'Guard', skill: 'Skill', combo: 'Combo' }
const POWER_MAX = 12
const COST_MAX = 3

function Bar({ value, max, variant, label }: { value: number; max: number; variant: string; label: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100))
  return (
    <span
      className={`px-bar px-bar--${variant}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      style={{ '--value': `${pct}%`, '--px-seg': `${Math.max(4, Math.floor(96 / max))}px` } as CSSProperties}
    />
  )
}

/** Presentational pixel trading-card face: frame, cost badge, name banner, portrait window, kind icon, stat bars. */
export default function PixelCard({ cost, title, subtitle, kind, power, course, sprite, state = 'normal', children, className, style, seed }: PixelCardProps) {
  const fig = sprite ?? cardIcons[kind]
  const k = Math.max(1, Math.min(6, Math.floor(84 / Math.max(fig.w, fig.h))))
  const powerIcon = kind === 'guard' ? cardIcons.guard : kind === 'attack' ? cardIcons.attack : cardIcons[kind]
  return (
    <div className={`pxc pxc--${course} pxc--${kind} is-${state}${className ? ` ${className}` : ''}`} style={style}>
      <div className="pxc-top">
        <span className="pxc-cost" title={`Energy cost ${cost}`}>
          {cost}
        </span>
        <span className="pxc-kindname">{KIND_LABEL[kind]}</span>
        <span className="pxc-kind" title={KIND_LABEL[kind]}>
          <PixelSprite sprite={cardIcons[kind]} scale={2} />
        </span>
      </div>
      <div className="pxc-portrait">
        <PixelBackdrop course={course} variant="portrait" scale={3} seed={seed ?? 1} />
        <PixelSprite sprite={fig} scale={k} className="pxc-figure" animate={state !== 'disabled'} />
      </div>
      <div className="pxc-banner">{title}</div>
      {subtitle && <div className="pxc-sub">{subtitle}</div>}
      <div className="pxc-stats">
        <span className="pxc-stat">
          <PixelSprite sprite={powerIcon} scale={2} />
          <b>{power}</b>
          <Bar value={power} max={POWER_MAX} variant={kind === 'guard' ? 'sp' : kind === 'attack' ? 'hp' : 'xp'} label={`Power ${power}`} />
        </span>
        <span className="pxc-stat">
          <PixelSprite sprite={orbIcon} scale={2} />
          <b>{cost}</b>
          <Bar value={cost} max={COST_MAX} variant="energy" label={`Cost ${cost}`} />
        </span>
      </div>
      {children && <div className="pxc-extra">{children}</div>}
    </div>
  )
}
