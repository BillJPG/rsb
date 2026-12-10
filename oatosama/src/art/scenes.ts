// Deterministic low-res scene painters for <PixelBackdrop>. Pure functions over a PixelSurface, so they run
// on any canvas (and can be unit-tested with a mock). Static layers are painted once; the dynamic layer
// (lantern flicker, LED blink, data pulses) is repainted at a low frame rate on top.
import { bayer } from './build'
import { PAL } from './palette'
import type { PixelSurface } from './pixel'

export type BackdropVariant = 'battle' | 'portrait' | 'menu'
export type SceneCourse = 'ja' | 'ai'

export const SCENE_SIZE: Record<BackdropVariant, { w: number; h: number }> = {
  battle: { w: 320, h: 180 },
  menu: { w: 320, h: 180 },
  portrait: { w: 48, h: 40 },
}

/** Small seeded PRNG (mulberry32): same seed, same scene. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class Px {
  constructor(
    public c: PixelSurface,
    public w: number,
    public h: number,
  ) {}
  r(x: number, y: number, w: number, h: number, col: string) {
    this.c.fillStyle = col
    this.c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h))
  }
  p(x: number, y: number, col: string) {
    this.r(x, y, 1, 1, col)
  }
  /** Ordered-dither fill: each pixel takes `b` where bayer < t, else `a` (a = null keeps what is there). */
  dith(x: number, y: number, w: number, h: number, a: string | null, b: string, t: number) {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        if (bayer(i, j) < t) this.p(i, j, b)
        else if (a) this.p(i, j, a)
      }
  }
  /** Vertical gradient through colour stops, dithered between neighbours. */
  vgrad(x: number, y: number, w: number, h: number, stops: string[]) {
    const n = stops.length - 1
    for (let j = 0; j < h; j++) {
      const u = (j / Math.max(1, h - 1)) * n
      const k = Math.min(n - 1, Math.floor(u))
      const fr = u - k
      // full rows where the fraction is 0 for speed
      if (fr < 1 / 16) {
        this.r(x, y + j, w, 1, stops[k])
        continue
      }
      for (let i = x; i < x + w; i++) this.p(i, y + j, bayer(i, y + j) < fr ? stops[k + 1] : stops[k])
    }
  }
  /** Shaded ellipse lit from the top-left (ramp: dark, mid, light, highlight). */
  ball(cx: number, cy: number, rx: number, ry: number, ramp: string[]) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const nx = (x + 0.5 - cx) / rx
        const ny = (y + 0.5 - cy) / ry
        const d = nx * nx + ny * ny
        if (d > 1) continue
        const v = -(nx * 0.62 + ny * 0.78) * 0.9 + 0.12 - Math.max(0, d - 0.7) * 0.9
        this.p(x, y, v > 0.62 ? ramp[3] : v > 0.18 ? ramp[2] : v > -0.32 ? ramp[1] : ramp[0])
      }
  }
  /** 1px line (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, col: string) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1)
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1
    let err = dx + dy
    for (;;) {
      this.p(x0, y0, col)
      if (x0 === x1 && y0 === y1) break
      const e2 = 2 * err
      if (e2 >= dy) { err += dy; x0 += sx }
      if (e2 <= dx) { err += dx; y0 += sy }
    }
  }
  /** Hanging cable from (x0,y0) to (x1,y1) with a parabolic sag; returns y at a given x. */
  sag(x0: number, y0: number, x1: number, y1: number, s: number) {
    return (x: number) => {
      const u = (x - x0) / (x1 - x0)
      return Math.round(y0 + (y1 - y0) * u + s * 4 * u * (1 - u))
    }
  }
  cable(x0: number, y0: number, x1: number, y1: number, s: number, col: string, thick = 1) {
    const f = this.sag(x0, y0, x1, y1, s)
    let prev = f(x0)
    for (let x = x0; x <= x1; x++) {
      const y = f(x)
      const top = Math.min(prev, y)
      const bot = Math.max(prev, y)
      this.r(x, top, 1, bot - top + thick, col)
      prev = y
    }
    return f
  }
}

// ------------------------------------------------------------------ night market (ja)

interface Lantern { x: number; y: number; big: boolean; phase: number }

/** Scene-x bands (of the 320-wide battle scene) where the fighters stand: the low lantern string skips them, so sprites get a quiet background. */
const FIGHTER_BANDS: Array<[number, number]> = [
  [48, 100],
  [236, 292],
]

function jaLanterns(w: number, h: number, portrait: boolean, battle = false): Lantern[] {
  const out: Lantern[] = []
  if (portrait) {
    const f = (x: number) => Math.round(4 + 6 * 4 * (x / w) * (1 - x / w))
    for (const x of [8, 24, 40]) out.push({ x, y: f(x) + 2, big: false, phase: x * 0.7 })
    return out
  }
  const rows = [
    { y0: 40, y1: 34, s: 16, step: 26, off: 10 },
    { y0: 70, y1: 76, s: 12, step: 34, off: 22 },
  ]
  rows.forEach((r, ri) => {
    for (let x = r.off; x < w; x += r.step) {
      if (battle && ri === 1 && FIGHTER_BANDS.some(([a, b]) => x >= a && x <= b)) continue
      const u = x / w
      const y = Math.round(r.y0 + (r.y1 - r.y0) * u + r.s * 4 * u * (1 - u))
      out.push({ x, y: y + 2, big: ri === 1, phase: x * 0.37 + ri })
    }
  })
  void h
  return out
}

function paintLantern(px: Px, l: Lantern) {
  const rx = l.big ? 3.5 : 2.5
  const ry = l.big ? 4.5 : 3.5
  const cy = l.y + ry + 1
  px.ball(l.x + 0.5, cy, rx, ry, [PAL.red0, PAL.red1, PAL.red2, PAL.amb2])
  px.r(l.x - Math.floor(rx) + 1, l.y, Math.floor(rx * 2) - 1, 1, PAL.ink0)
  px.r(l.x - Math.floor(rx) + 1, Math.round(cy + ry), Math.floor(rx * 2) - 1, 1, PAL.ink0)
  if (l.big) px.r(l.x, Math.round(cy + ry) + 1, 1, 2, PAL.amb1) // tassel
}

function jaStatic(px: Px, variant: BackdropVariant, seed: number) {
  const { w, h } = px
  const R = rng(seed)
  if (variant === 'portrait') {
    px.vgrad(0, 0, w, 30, [PAL.ink1, PAL.ink2, PAL.plum, PAL.red0])
    for (let i = 0; i < 10; i++) px.p(Math.floor(R() * w), Math.floor(R() * 16), R() < 0.3 ? PAL.bone : PAL.fog)
    px.ball(37.5, 9.5, 4.5, 4.5, [PAL.fog, PAL.paper, PAL.bone, PAL.bone])
    px.p(36, 10, PAL.fog)
    // roofline
    px.r(0, 26, w, 6, PAL.ink1)
    for (let x = 0; x < w; x += 12) {
      px.r(x + 1, 22, 10, 4, PAL.ink1)
      px.r(x, 21, 12, 1, PAL.ink1)
      px.p(x, 20, PAL.ink1)
      px.p(x + 11, 20, PAL.ink1)
      px.r(x + 4, 24, 2, 2, PAL.amb1)
    }
    // street
    px.r(0, 32, w, 8, PAL.ink2)
    for (let x = 0; x < w; x += 6) px.r(x, 32 + ((x / 6) % 2) * 3, 1, 3, PAL.ink1)
    px.r(0, 32, w, 1, PAL.ink3)
    px.dith(14, 34, 20, 6, null, PAL.amb0, 0.2)
    px.cable(0, 4, w, 4, 6, PAL.ink0)
    jaLanterns(w, h, true).forEach((l) => paintLantern(px, l))
    return
  }
  // sky: indigo night → plum dusk at the horizon
  px.vgrad(0, 0, w, 124, [PAL.ink1, PAL.ink1, PAL.ink2, PAL.ink2, PAL.plum, PAL.red0])
  // stars
  for (let i = 0; i < 70; i++) {
    const x = Math.floor(R() * w)
    const y = Math.floor(R() * 70)
    px.p(x, y, R() < 0.25 ? PAL.bone : R() < 0.5 ? PAL.fog : PAL.ink4)
  }
  // moon with dithered halo
  const mx = 262
  const my = 30
  for (let y = my - 22; y <= my + 22; y++)
    for (let x = mx - 22; x <= mx + 22; x++) {
      const d = Math.hypot(x - mx, y - my)
      if (d > 13 && d < 22 && bayer(x, y) < (22 - d) / 22) px.p(x, y, PAL.ink3)
    }
  px.ball(mx, my, 12.5, 12.5, [PAL.fog, PAL.paper, PAL.bone, PAL.bone])
  ;[[257, 27, 2], [266, 35, 3], [263, 24, 1]].forEach(([x, y, r]) => px.ball(x, y, r, r, [PAL.fog, PAL.fog, PAL.paper, PAL.paper]))
  // far rooftops (silhouettes) with a pagoda
  let x = -6
  while (x < w) {
    const bw = 22 + Math.floor(R() * 26)
    const bh = 18 + Math.floor(R() * 22)
    const top = 122 - bh
    px.r(x + 2, top, bw - 4, bh + 4, PAL.ink1)
    // curved eaves
    px.r(x - 1, top - 2, bw + 2, 2, PAL.ink1)
    px.p(x - 2, top - 3, PAL.ink1)
    px.p(x + bw + 1, top - 3, PAL.ink1)
    px.r(x + 4, top - 5, bw - 8, 3, PAL.ink1)
    for (let k = 0; k < 4; k++) if (R() < 0.6) px.r(x + 5 + Math.floor(R() * (bw - 12)), top + 4 + Math.floor(R() * (bh - 8)), 2, 2, R() < 0.5 ? PAL.amb1 : PAL.amb0)
    x += bw + 4
  }
  // back alley behind the stalls
  px.r(0, 122, w, 22, PAL.ink1)
  px.dith(0, 122, w, 6, null, PAL.plum, 0.25)
  // pagoda
  const pg = 52
  for (let t = 0; t < 4; t++) {
    const y = 60 + t * 15
    const half = 9 + t * 3
    px.r(pg - half + 3, y, half * 2 - 6, 15, PAL.ink1)
    px.r(pg - half, y, half * 2, 2, PAL.ink1)
    px.p(pg - half - 1, y - 1, PAL.ink1)
    px.p(pg + half, y - 1, PAL.ink1)
    px.r(pg - 1, y + 6, 3, 3, PAL.amb0)
  }
  px.r(pg, 48, 1, 12, PAL.ink1)
  // stalls (midground)
  const stalls = [4, 116, 214]
  stalls.forEach((sx, si) => {
    const sw = si === 1 ? 80 : 98
    const top = 102
    // glow behind the counter
    px.vgrad(sx + 4, top + 2, sw - 8, 28, [PAL.red0, PAL.amb0, PAL.amb0, PAL.amb1])
    // posts
    px.r(sx + 2, top, 3, 44, PAL.oat0)
    px.r(sx + sw - 5, top, 3, 44, PAL.oat0)
    px.r(sx + 2, top, 1, 44, PAL.oat1)
    // striped awning with scallops
    for (let ax = sx; ax < sx + sw; ax++) {
      const stripe = Math.floor((ax - sx) / 6) % 2 === 0
      px.r(ax, top - 6, 1, 8, stripe ? PAL.red1 : PAL.paper)
      const scal = (ax - sx) % 6
      if (scal >= 1 && scal <= 4) px.p(ax, top + 2, stripe ? PAL.red1 : PAL.paper)
    }
    px.r(sx, top - 7, sw, 1, PAL.ink0)
    px.r(sx, top - 6, sw, 1, PAL.red2)
    // noren curtain
    for (let k = 0; k < 4; k++) px.r(sx + 10 + k * 8, top + 3, 6, 8, si === 1 ? PAL.tea1 : PAL.ink2)
    // goods on the counter
    for (let gx = sx + 8; gx < sx + sw - 10; gx += 5) {
      const pick = R()
      const col = pick < 0.3 ? PAL.red2 : pick < 0.55 ? PAL.amb2 : pick < 0.8 ? PAL.oat2 : PAL.grn1
      px.r(gx, top + 26, 3, 2, col)
      px.p(gx, top + 26, PAL.bone)
    }
    // counter
    px.r(sx + 4, top + 28, sw - 8, 12, PAL.oat0)
    px.r(sx + 4, top + 28, sw - 8, 2, PAL.oat1)
    px.r(sx + 4, top + 38, sw - 8, 2, PAL.amb0)
    for (let k = sx + 10; k < sx + sw - 8; k += 12) px.r(k, top + 31, 1, 7, PAL.amb0)
  })
  // street: cobbles
  px.r(0, 144, w, h - 144, PAL.ink2)
  for (let y = 144; y < h; y += 6) {
    const off = ((y - 144) / 6) % 2 ? 8 : 0
    px.r(0, y, w, 1, PAL.ink1)
    for (let cx = -off; cx < w; cx += 16) {
      px.r(cx, y, 1, 6, PAL.ink1)
      px.r(cx + 1, y + 1, 14, 1, PAL.ink3)
    }
  }
  px.r(0, 143, w, 1, PAL.ink0)
  // warm reflections from the stalls
  stalls.forEach((sx, si) => px.dith(sx + 8, 146, si === 1 ? 64 : 82, 14, null, PAL.amb0, 0.22))
  // lantern strings
  px.cable(-4, 40, w + 4, 34, 16, PAL.ink0)
  px.cable(-4, 70, w + 4, 76, 12, PAL.ink0)
  if (variant === 'menu') vignette(px, PAL.ink0)
}

function jaDynamic(px: Px, variant: BackdropVariant, t: number) {
  const lanterns = jaLanterns(px.w, px.h, variant === 'portrait', variant === 'battle')
  for (const l of lanterns) {
    const flick = 0.5 + 0.5 * Math.sin(t / 260 + l.phase) * Math.sin(t / 610 + l.phase * 2)
    const r = l.big ? 9 : 6
    const cy = l.y + (l.big ? 5 : 4)
    if (variant !== 'portrait') {
      for (let y = cy - r; y <= cy + r; y++)
        for (let x = l.x - r; x <= l.x + r; x++) {
          const d = Math.hypot(x - l.x, y - cy)
          if (d < r && d > 2 && bayer(x, y) < (1 - d / r) * (0.2 + flick * 0.2)) px.p(x, y, PAL.amb0)
        }
    }
    paintLantern(px, l)
    if (flick > 0.75) px.p(l.x, cy, PAL.bone)
  }
}

// ------------------------------------------------------------------ server dungeon (ai)

interface Rack { x: number; w: number; top: number; base: number }
function aiRacks(w: number, portrait: boolean): Rack[] {
  if (portrait) return [{ x: 1, w: 11, top: 6, base: 32 }, { x: w - 12, w: 11, top: 6, base: 32 }]
  return [
    { x: 8, w: 34, top: 50, base: 142 },
    { x: 48, w: 30, top: 62, base: 142 },
    { x: 242, w: 30, top: 62, base: 142 },
    { x: 278, w: 34, top: 50, base: 142 },
  ]
}

function aiStatic(px: Px, variant: BackdropVariant, seed: number) {
  const { w, h } = px
  const R = rng(seed + 7)
  const portrait = variant === 'portrait'
  const floorY = portrait ? 32 : 142
  // wall panels
  px.r(0, 0, w, floorY, PAL.sla0)
  const pw = portrait ? 16 : 32
  const ph = portrait ? 10 : 24
  for (let y = 0; y < floorY; y += ph) {
    px.r(0, y, w, 1, PAL.ink1)
    for (let x = ((y / ph) % 2) * (pw / 2); x < w; x += pw) {
      px.r(x, y, 1, ph, PAL.ink1)
      px.r(x + 1, y + 1, pw - 2, 1, PAL.sla1)
      if (!portrait) {
        px.p(x + 3, y + 3, PAL.sla1)
        px.p(x + pw - 4, y + 3, PAL.sla1)
      }
    }
  }
  // central archway with dim teal glow (behind the enemy)
  if (!portrait) {
    const ax = 160
    for (let y = 40; y < floorY; y++)
      for (let x = ax - 58; x <= ax + 58; x++) {
        const nx = (x - ax) / 56
        const ny = Math.max(0, (90 - y) / 52)
        const d = nx * nx + ny * ny
        if (d < 1) {
          if (bayer(x, y) < 0.15 + (1 - d) * 0.35) px.p(x, y, PAL.tea0)
          else px.p(x, y, PAL.ink1)
        } else if (d < 1.12) px.p(x, y, PAL.sla1)
      }
    // circuit traces climbing the arch
    for (let k = 0; k < 6; k++) {
      const tx = 112 + k * 19
      const ty = 70 + Math.floor(R() * 30)
      px.r(tx, ty, 1, floorY - ty, PAL.tea0)
      px.r(tx, ty, 6, 1, PAL.tea0)
      px.p(tx + 6, ty, PAL.tea1)
    }
  } else {
    px.dith(14, 8, 20, 24, PAL.ink1, PAL.tea0, 0.3)
  }
  // racks
  for (const r of aiRacks(w, portrait)) {
    px.r(r.x, r.top, r.w, r.base - r.top, PAL.ink0)
    px.r(r.x + 1, r.top + 1, r.w - 2, r.base - r.top - 1, PAL.ink1)
    const uh = portrait ? 4 : 7
    for (let y = r.top + 2; y + uh <= r.base - 1; y += uh) {
      px.r(r.x + 2, y, r.w - 4, uh - 1, PAL.sla1)
      px.r(r.x + 2, y, r.w - 4, 1, PAL.ink3)
      if (!portrait) for (let vx = r.x + 4; vx < r.x + r.w - 12; vx += 2) px.p(vx, y + 3, PAL.sla0)
    }
    px.r(r.x, r.top, 1, r.base - r.top, PAL.ink3) // lit edge (top-left light)
  }
  // ceiling cables
  if (portrait) {
    px.cable(0, 2, w, 3, 5, PAL.tea0, 1)
    px.cable(0, 5, w, 1, 4, PAL.ink0, 1)
  } else {
    const cables: Array<[number, number, number, number, number, string, number]> = [
      [-4, 6, 130, 2, 30, PAL.ink0, 2],
      [90, 0, 240, 8, 34, PAL.tea0, 2],
      [180, 4, 324, 0, 26, PAL.ink0, 3],
      [-4, 18, 324, 12, 46, PAL.ink1, 2],
      [40, 0, 300, 0, 60, PAL.tea0, 1],
    ]
    cables.forEach(([x0, y0, x1, y1, s, c, th]) => {
      const f = px.cable(x0, y0, x1, y1, s, c, th)
      if (c === PAL.tea0) for (let x = x0 + 9; x < x1; x += 23) px.p(x, f(x), PAL.tea1)
    })
    // gloom: dither the top into ink
    for (let y = 0; y < 36; y++) px.dith(0, y, w, 1, null, PAL.ink0, (1 - y / 36) * 0.7)
  }
  // floor: grid tiles + circuit traces
  px.r(0, floorY, w, h - floorY, PAL.sla0)
  px.r(0, floorY, w, 1, PAL.tea0)
  const tile = portrait ? 8 : 20
  for (let y = floorY + 4; y < h; y += portrait ? 4 : 9) px.r(0, y, w, 1, PAL.ink1)
  for (let x = 0; x < w; x += tile) px.r(x, floorY + 1, 1, h - floorY, PAL.ink1)
  const traceY = portrait ? [36] : [152, 166]
  traceY.forEach((ty) => {
    px.r(0, ty, w, 1, PAL.tea0)
    for (let x = 6; x < w; x += portrait ? 14 : 40) {
      px.r(x, ty, 2, 2, PAL.tea1)
      px.r(x + 2, ty, 1, portrait ? 2 : 6, PAL.tea0)
    }
  })
  if (variant === 'menu') vignette(px, PAL.ink0)
}

function aiDynamic(px: Px, variant: BackdropVariant, t: number, seed: number) {
  const portrait = variant === 'portrait'
  const tick = Math.floor(t / 250)
  // LEDs
  for (const r of aiRacks(px.w, portrait)) {
    const uh = portrait ? 4 : 7
    let n = 0
    for (let y = r.top + 2; y + uh <= r.base - 1; y += uh) {
      const ledCount = portrait ? 1 : 3
      for (let k = 0; k < ledCount; k++) {
        n++
        const h = ((n * 2654435761 + seed * 97) >>> 0) % 997
        const on = (h + tick * (k + 1)) % 7 !== 0
        const col = h % 11 === 0 ? PAL.red2 : h % 3 === 0 ? PAL.grn1 : PAL.tea2
        const lx = portrait ? r.x + r.w - 4 : r.x + r.w - 10 + k * 3
        px.p(lx, y + (portrait ? 1 : 3), on ? col : PAL.sla0)
      }
    }
  }
  // data pulses along floor traces
  const traceY = portrait ? [36] : [152, 166]
  traceY.forEach((ty, i) => {
    const span = px.w + 20
    const pos = Math.floor(((t / (portrait ? 60 : 18)) + i * 130) % span) - 10
    for (let k = 0; k < (portrait ? 3 : 8); k++) px.p(pos - k, ty, k < 2 ? PAL.tea3 : PAL.tea2)
  })
  if (!portrait) {
    // core glow breathing in the archway
    const g = 0.5 + 0.5 * Math.sin(t / 700)
    for (let y = 120; y < 142; y++) px.dith(120, y, 80, 1, null, PAL.tea1, ((y - 120) / 22) * (0.08 + g * 0.1))
  }
}

function vignette(px: Px, col: string) {
  const { w, h } = px
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const nx = (x - w / 2) / (w / 2)
      const ny = (y - h / 2) / (h / 2)
      const d = Math.max(0, Math.hypot(nx, ny * 0.9) - 0.85)
      if (d > 0 && bayer(x, y) < d * 1.6) px.p(x, y, col)
    }
}

/** Paint the static layer of a scene (call once per size/seed). */
export function paintSceneStatic(c: PixelSurface, course: SceneCourse, variant: BackdropVariant, seed = 1) {
  const { w, h } = SCENE_SIZE[variant]
  const px = new Px(c, w, h)
  if (course === 'ja') jaStatic(px, variant, seed)
  else aiStatic(px, variant, seed)
}

/** Paint the moving bits on top of the static layer at time t (ms). t = 0 gives the reduced-motion still. */
export function paintSceneDynamic(c: PixelSurface, course: SceneCourse, variant: BackdropVariant, t: number, seed = 1) {
  const { w, h } = SCENE_SIZE[variant]
  const px = new Px(c, w, h)
  if (course === 'ja') jaDynamic(px, variant, t)
  else aiDynamic(px, variant, t, seed)
}
