// Code-art helpers for authoring sprites procedurally (shaded ellipses, auto outline) and
// emitting the plain Sprite format. Hand-written rows and built rows are interchangeable.
import type { Sprite } from './pixel'

export type Ramp = readonly [string, string, string, string] // palette chars: dark, mid, light, highlight

/** 4x4 Bayer matrix, values 0..15 (ordered dithering). */
export const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
]
export const bayer = (x: number, y: number) => (BAYER4[y & 3][x & 3] + 0.5) / 16

export class Grid {
  px: string[][]
  constructor(
    public w: number,
    public h: number,
  ) {
    this.px = Array.from({ length: h }, () => Array<string>(w).fill('.'))
  }
  get(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y][x] : '.'
  }
  set(x: number, y: number, c: string) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y][x] = c
    return this
  }
  /** Set many pixels: list of [x, y] pairs. */
  dots(c: string, pts: Array<[number, number]>) {
    pts.forEach(([x, y]) => this.set(x, y, c))
    return this
  }
  rect(x: number, y: number, w: number, h: number, c: string) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c)
    return this
  }
  hline(x0: number, x1: number, y: number, c: string) {
    return this.rect(x0, y, x1 - x0 + 1, 1, c)
  }
  vline(x: number, y0: number, y1: number, c: string) {
    return this.rect(x, y0, 1, y1 - y0 + 1, c)
  }
  /**
   * Filled ellipse shaded with a 4-step ramp, lit from the top-left.
   * (cx, cy) may be fractional (.5 centres an even-sized shape).
   */
  ball(cx: number, cy: number, rx: number, ry: number, ramp: Ramp, opts: { flat?: boolean; dither?: boolean } = {}) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const nx = (x + 0.5 - cx) / rx
        const ny = (y + 0.5 - cy) / ry
        const d = nx * nx + ny * ny
        if (d > 1) continue
        if (opts.flat) {
          this.set(x, y, ramp[1])
          continue
        }
        // light from top-left; rim darkens
        let v = -(nx * 0.62 + ny * 0.78) * 0.9 + 0.12 - Math.max(0, d - 0.7) * 0.9
        if (opts.dither) v += (bayer(x, y) - 0.5) * 0.18
        const c = v > 0.62 ? ramp[3] : v > 0.18 ? ramp[2] : v > -0.32 ? ramp[1] : ramp[0]
        this.set(x, y, c)
      }
    return this
  }
  /** Add a 1px outline in `c` around every opaque pixel (4-neighbour), skipping `except` chars. */
  outline(c: string, diagonals = false) {
    const add: Array<[number, number]> = []
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.px[y][x] !== '.') continue
        const n = [this.get(x - 1, y), this.get(x + 1, y), this.get(x, y - 1), this.get(x, y + 1)]
        if (diagonals) n.push(this.get(x - 1, y - 1), this.get(x + 1, y - 1), this.get(x - 1, y + 1), this.get(x + 1, y + 1))
        if (n.some((v) => v !== '.' && v !== c)) add.push([x, y])
      }
    add.forEach(([x, y]) => this.set(x, y, c))
    return this
  }
  /** Replace a char inside a rect (e.g. recolour a region). */
  swap(from: string, to: string, x = 0, y = 0, w = this.w, h = this.h) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (this.get(i, j) === from) this.set(i, j, to)
    return this
  }
  /** Stamp hand-drawn rows ('.' = keep) with the top-left at (x, y). */
  stamp(x: number, y: number, rows: string[]) {
    rows.forEach((r, j) => [...r].forEach((ch, i) => ch !== '.' && this.set(x + i, y + j, ch)))
    return this
  }
  clone() {
    const g = new Grid(this.w, this.h)
    g.px = this.px.map((r) => [...r])
    return g
  }
  rows(): string[] {
    return this.px.map((r) => r.join(''))
  }
}

/** Build a Sprite from one or more grids (each grid = one frame). */
export function toSprite(palette: Record<string, string>, ...frames: Grid[]): Sprite {
  const [f0] = frames
  const s: Sprite = { w: f0.w, h: f0.h, palette, rows: f0.rows() }
  if (frames.length > 1) s.frames = frames.map((g) => g.rows())
  return s
}
