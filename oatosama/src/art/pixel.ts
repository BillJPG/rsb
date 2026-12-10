// Sprite format + rasteriser. A sprite is a tiny character grid: one char per pixel, '.' is transparent.
// Rendering happens once per sprite/frame/flip into a data URL (cached), and is then shown as an <img>
// with image-rendering: pixelated at an integer scale, so pixels stay crisp at every size.

export interface Sprite {
  w: number
  h: number
  /** char → CSS colour. '.' is always transparent and must not be a key. */
  palette: Record<string, string>
  /** h strings of exactly w chars each. Frame 0. */
  rows: string[]
  /** Optional extra frames (same w/h/palette) for a 2-frame idle. If present, frames[0] should equal rows. */
  frames?: string[][]
}

export class SpriteError extends Error {}

/** Throws SpriteError when a sprite's rows don't match its size or use a char missing from its palette. */
export function validateSprite(s: Sprite, name = 'sprite'): void {
  if (!Number.isInteger(s.w) || !Number.isInteger(s.h) || s.w <= 0 || s.h <= 0) throw new SpriteError(`${name}: bad size ${s.w}x${s.h}`)
  if ('.' in s.palette) throw new SpriteError(`${name}: '.' is reserved for transparent`)
  const all: Array<[string, string[]]> = [['rows', s.rows], ...(s.frames ?? []).map((f, i): [string, string[]] => [`frame ${i}`, f])]
  all.forEach(([label, rows]) => {
    if (rows.length !== s.h) throw new SpriteError(`${name} ${label}: ${rows.length} rows, expected ${s.h}`)
    rows.forEach((r, y) => {
      if (r.length !== s.w) throw new SpriteError(`${name} ${label} row ${y}: ${r.length} chars, expected ${s.w}`)
      for (const ch of r) if (ch !== '.' && !(ch in s.palette)) throw new SpriteError(`${name} ${label} row ${y}: char '${ch}' not in palette`)
    })
  })
}

/** Frame list of a sprite (always at least one). */
export function spriteFrames(s: Sprite): string[][] {
  return s.frames && s.frames.length > 0 ? s.frames : [s.rows]
}

const cache = new WeakMap<Sprite, Map<string, string>>()
const validated = new WeakSet<Sprite>()

/** Minimal 2D surface the painters need; a real CanvasRenderingContext2D satisfies it. */
export interface PixelSurface {
  fillStyle: string | CanvasGradient | CanvasPattern
  fillRect(x: number, y: number, w: number, h: number): void
}

/** Paint one frame of a sprite at 1:1 onto a surface (merges horizontal runs into one fillRect). */
export function paintSprite(ctx: PixelSurface, s: Sprite, frame = 0, x0 = 0, y0 = 0, flip = false): void {
  const rows = spriteFrames(s)[frame] ?? s.rows
  for (let y = 0; y < s.h; y++) {
    const row = flip ? [...rows[y]].reverse().join('') : rows[y]
    let x = 0
    while (x < s.w) {
      const ch = row[x]
      let run = 1
      while (x + run < s.w && row[x + run] === ch) run++
      if (ch !== '.') {
        ctx.fillStyle = s.palette[ch]
        ctx.fillRect(x0 + x, y0 + y, run, 1)
      }
      x += run
    }
  }
}

/**
 * Render a sprite frame to a PNG data URL at 1:1 (scale with CSS + image-rendering: pixelated).
 * Cached per sprite object, frame and flip. Returns '' where there is no canvas (SSR, node tests).
 */
export function spriteToDataUrl(s: Sprite, frame = 0, flip = false): string {
  if (import.meta.env?.DEV && !validated.has(s)) {
    validateSprite(s)
    validated.add(s)
  }
  let m = cache.get(s)
  if (!m) cache.set(s, (m = new Map()))
  const key = `${frame}:${flip ? 1 : 0}`
  const hit = m.get(key)
  if (hit !== undefined) return hit
  if (typeof document === 'undefined') return ''
  const c = document.createElement('canvas')
  c.width = s.w
  c.height = s.h
  const ctx = c.getContext('2d')
  if (!ctx) return ''
  paintSprite(ctx, s, frame, 0, 0, flip)
  let url = ''
  try {
    url = c.toDataURL('image/png')
  } catch {
    url = ''
  }
  m.set(key, url)
  return url
}
