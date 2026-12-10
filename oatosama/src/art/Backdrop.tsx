import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { paintSceneDynamic, paintSceneStatic, SCENE_SIZE, type BackdropVariant, type SceneCourse } from './scenes'
import { useReducedMotion } from './useReducedMotion'
import './art.css'

export interface PixelBackdropProps {
  course: SceneCourse
  variant?: BackdropVariant
  /**
   * Fixed integer scale. When omitted, 'portrait' uses 3 and 'battle'/'menu' fill their positioned parent
   * (absolute, inset 0) at the smallest integer scale that covers it, cropped from the centre-bottom.
   */
  scale?: number
  seed?: number
  /** Idle animation (lantern flicker / LED blink). Default: on for battle/menu, off for portrait. Off under reduced motion. */
  animate?: boolean
  className?: string
  style?: CSSProperties
}

const FPS_MS = 125 // ~8 fps: enough for flicker, cheap on battery
const staticCache = new Map<string, HTMLCanvasElement>()

function staticLayer(course: SceneCourse, variant: BackdropVariant, seed: number): HTMLCanvasElement | null {
  const key = `${course}:${variant}:${seed}`
  const hit = staticCache.get(key)
  if (hit) return hit
  if (typeof document === 'undefined') return null
  const { w, h } = SCENE_SIZE[variant]
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return null
  paintSceneStatic(ctx, course, variant, seed)
  staticCache.set(key, c)
  return c
}

/** Low-res painted scene (night market for 'ja', server dungeon for 'ai'), scaled up with crisp pixels. */
export default function PixelBackdrop({ course, variant = 'battle', scale, seed = 1, animate, className, style }: PixelBackdropProps) {
  const { w, h } = SCENE_SIZE[variant]
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const moving = (animate ?? variant !== 'portrait') && !reduced
  const fill = scale === undefined && variant !== 'portrait'
  const [k, setK] = useState(Math.max(1, Math.floor(scale ?? (variant === 'portrait' ? 3 : 2))))

  // integer cover-scale for fill mode
  useLayoutEffect(() => {
    if (!fill) {
      setK(Math.max(1, Math.floor(scale ?? 3)))
      return
    }
    const box = boxRef.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const fit = () => {
      const r = box.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setK(Math.max(1, Math.ceil(Math.max(r.width / w, r.height / h))))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(box)
    return () => ro.disconnect()
  }, [fill, scale, w, h])

  useEffect(() => {
    const cv = canvasRef.current
    const ctx = cv?.getContext('2d')
    const base = staticLayer(course, variant, seed)
    if (!cv || !ctx || !base) return
    ctx.imageSmoothingEnabled = false
    const draw = (t: number) => {
      ctx.drawImage(base, 0, 0)
      paintSceneDynamic(ctx, course, variant, t, seed)
    }
    draw(0)
    if (!moving) return
    let raf = 0
    let last = 0
    const loop = (now: number) => {
      if (now - last >= FPS_MS) {
        last = now
        draw(now)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [course, variant, seed, moving])

  const canvas = (
    <canvas
      ref={canvasRef}
      width={w}
      height={h}
      aria-hidden
      className={fill ? 'px-backdrop-canvas' : `px-backdrop px-backdrop-${variant}${className ? ` ${className}` : ''}`}
      style={fill ? { width: w * k, height: h * k } : { width: w * k, height: h * k, imageRendering: 'pixelated', ...style }}
    />
  )
  if (!fill) return canvas
  return (
    <div ref={boxRef} className={`px-backdrop px-backdrop-fill px-backdrop-${variant}${className ? ` ${className}` : ''}`} style={style} aria-hidden>
      {canvas}
    </div>
  )
}
