import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { spriteFrames, spriteToDataUrl, type Sprite } from './pixel'
import { useReducedMotion } from './useReducedMotion'
import './art.css'

export interface PixelSpriteProps {
  sprite: Sprite
  /** Integer scale (CSS px per sprite pixel). Non-integers are floored; minimum 1. */
  scale?: number
  /** Mirror horizontally (e.g. enemies face left). */
  flip?: boolean
  /** Accessible name. Without it the sprite is decorative (alt=""). */
  title?: string
  className?: string
  style?: CSSProperties
  /** Animate the sprite's frames (2-frame idle). Default true; always off under prefers-reduced-motion. */
  animate?: boolean
  /** Frame interval in ms (default 500). */
  frameMs?: number
}

/** A crisp pixel sprite: rendered once to a cached data URL, shown as an <img> scaled with nearest-neighbour. */
export default function PixelSprite({ sprite, scale = 3, flip = false, title, className, style, animate = true, frameMs = 500 }: PixelSpriteProps) {
  const k = Math.max(1, Math.floor(scale))
  const frames = spriteFrames(sprite).length
  const urls = useMemo(() => Array.from({ length: frames }, (_, f) => spriteToDataUrl(sprite, f, flip)), [sprite, flip, frames])
  const reduced = useReducedMotion()
  const [f, setF] = useState(0)
  const moving = animate && !reduced && frames > 1
  useEffect(() => {
    if (!moving) {
      setF(0)
      return
    }
    const id = window.setInterval(() => setF((v) => (v + 1) % frames), frameMs)
    return () => window.clearInterval(id)
  }, [moving, frames, frameMs])
  const src = urls[moving ? f : 0]
  return (
    <img
      className={`px-sprite${className ? ` ${className}` : ''}`}
      src={src || undefined}
      width={sprite.w * k}
      height={sprite.h * k}
      alt={title ?? ''}
      title={title}
      aria-hidden={title ? undefined : true}
      draggable={false}
      style={{ imageRendering: 'pixelated', width: sprite.w * k, height: sprite.h * k, ...style }}
    />
  )
}
