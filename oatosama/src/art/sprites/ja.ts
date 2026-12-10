// Japanese course enemy sprites (yokai-style spirits, our own designs), keyed by Enemy.id.
// Built with the Grid code-art helpers: shapes are filled as masks, bevel-shaded with a 3-4 tone ramp
// (light from the top-left), detailed by hand, then outlined in ink. Enemies 32x32, bosses 48x48.
// Every sprite has a 2-frame idle: frame 1 bobs or sways by 1px and changes one small feature.
import { Grid, toSprite } from '../build'
import { R, STD } from '../chars'
import type { Sprite } from '../pixel'

type Ramp = readonly [string, string, string, string]
type Pt = [number, number]
type F = 0 | 1

// ---------------------------------------------------------------- mask helpers

/** A set of pixels built from simple shapes, painted later with bevel shading. */
class Mask {
  on: boolean[][]
  constructor(public w: number, public h: number) {
    this.on = Array.from({ length: h }, () => Array<boolean>(w).fill(false))
  }
  has(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h && this.on[y][x]
  }
  put(x: number, y: number, v = true) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.on[y][x] = v
    return this
  }
  ell(cx: number, cy: number, rx: number, ry: number, v = true) {
    for (let y = Math.floor(cy - ry - 1); y <= cy + ry + 1; y++)
      for (let x = Math.floor(cx - rx - 1); x <= cx + rx + 1; x++) {
        const nx = (x + 0.5 - cx) / rx
        const ny = (y + 0.5 - cy) / ry
        if (nx * nx + ny * ny <= 1) this.put(x, y, v)
      }
    return this
  }
  rect(x: number, y: number, w: number, h: number, v = true) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.put(i, j, v)
    return this
  }
  poly(pts: Pt[], v = true) {
    const ys = pts.map((p) => p[1])
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++)
      for (let x = 0; x < this.w; x++) if (inPoly(x + 0.5, y + 0.5, pts)) this.put(x, y, v)
    return this
  }
  /** Thick stroke: discs of radius r along a polyline. */
  path(pts: Pt[], r: number, v = true) {
    for (let k = 0; k < pts.length - 1; k++) {
      const [x0, y0] = pts[k]
      const [x1, y1] = pts[k + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2))
      for (let s = 0; s <= n; s++) this.ell(x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n, r, r, v)
    }
    return this
  }
  /** Paint into g: top/left edges light, bottom/right edges dark, a few highlight pixels. */
  paint(g: Grid, ramp: Ramp, opts: { hi?: number; flat?: boolean; deep?: number } = {}) {
    const deep = opts.deep ?? 1
    const pts: Array<[number, number, string]> = []
    let hiLeft = opts.hi ?? 2
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (!this.on[y][x]) continue
        if (opts.flat) {
          pts.push([x, y, ramp[1]])
          continue
        }
        const lightEdge = !this.has(x - 1, y) || !this.has(x, y - 1)
        let darkEdge = false
        for (let d = 1; d <= deep; d++) if (!this.has(x + d, y) || !this.has(x, y + d)) darkEdge = true
        let c = ramp[1]
        if (darkEdge && !lightEdge) c = ramp[0]
        else if (lightEdge && !darkEdge) {
          c = ramp[2]
          if (hiLeft > 0 && !this.has(x - 1, y) && !this.has(x, y - 1) && this.has(x + 1, y) && this.has(x, y + 1)) {
            c = ramp[3]
            hiLeft--
          }
        } else if (lightEdge && darkEdge) c = ramp[1]
        pts.push([x, y, c])
      }
    pts.forEach(([x, y, c]) => g.set(x, y, c))
    return g
  }
}

function inPoly(x: number, y: number, pts: Pt[]) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const M = (g: Grid) => new Mask(g.w, g.h)

/** 1px line (Bresenham). */
function line(g: Grid, x0: number, y0: number, x1: number, y1: number, c: string) {
  const dx = Math.abs(x1 - x0)
  const dy = -Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx + dy
  for (;;) {
    g.set(x0, y0, c)
    if (x0 === x1 && y0 === y1) break
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      x0 += sx
    }
    if (e2 <= dx) {
      err += dx
      y0 += sy
    }
  }
  return g
}

const frames = (build: (f: F) => Grid): Sprite => toSprite(STD, build(0), build(1))

// Extra ramps in STD chars.
const FUR: Ramp = ['a', 'A', 'y', 'w'] // fox fur
const STONE: Ramp = ['j', 'l', 'f', 'p']
const SKIN: Ramp = ['o', 'O', 'c', 'w']
const PALE: Ramp = ['f', 'p', 'w', 'w']
const KAPPA: Ramp = ['t', 'T', 'g', 'Q']
const BROWN: Ramp = ['a', 'o', 'O', 'c']
const RED: Ramp = ['r', 'R', 'e', 'y']
const INDIGO: Ramp = ['n', 'i', 'j', 'l']
const SNOW: Ramp = ['q', 'Q', 'p', 'w']
const TEAL: Ramp = [...R.teal] as unknown as Ramp

// ---------------------------------------------------------------- 1. kitsune moneychanger

function kitsune(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f // bob
  // tail: big brush curling up behind on the right, white tip flicks in frame 1
  M(g).path([[20, 27], [25, 24], [27, 18], [26 + f, 12]], 3.4).paint(g, FUR)
  M(g).ell(26.5 + f, 9.5, 3, 3.2).paint(g, PALE)
  // kimono body (indigo haori, sitting)
  M(g).poly([[7, 31], [9, 20 + b], [21, 20 + b], [24, 31]]).paint(g, INDIGO, { deep: 2 })
  g.dots('p', [[13, 20 + b], [14, 21 + b], [17, 20 + b], [16, 21 + b], [15, 22 + b]]) // collar
  // head
  const hy = b
  M(g).ell(15.5, 13 + hy, 6.5, 5.2).poly([[8, 12 + hy], [11, 3 + hy], [13, 9 + hy]]).poly([[17, 9 + hy], [20, 3 + hy], [23, 12 + hy]]).paint(g, FUR)
  g.dots('r', [[11, 6 + hy], [11, 7 + hy], [12, 8 + hy], [20, 6 + hy], [20, 7 + hy], [19, 8 + hy]]) // inner ears
  // white cheeks + muzzle
  M(g).ell(15.5, 16.5 + hy, 4.5, 2.4).paint(g, PALE, { hi: 0 })
  g.rect(15, 15 + hy, 2, 1, 'k') // nose
  // sly eyes: slanted lines, closed in frame 1
  if (f === 0) {
    g.dots('k', [[11, 12 + hy], [12, 12 + hy], [13, 13 + hy], [20, 12 + hy], [19, 12 + hy], [18, 13 + hy]])
    g.dots('y', [[12, 13 + hy], [19, 13 + hy]])
  } else {
    g.dots('k', [[11, 13 + hy], [12, 13 + hy], [13, 13 + hy], [18, 13 + hy], [19, 13 + hy], [20, 13 + hy]])
  }
  g.dots('R', [[10, 14 + hy], [21, 14 + hy]]) // red face marks
  g.dots('k', [[14, 17 + hy], [17, 17 + hy]]).hline(15, 16, 18 + hy, 'k') // smirk
  // abacus held in front: wood frame, dark bed, 5 rods with red beads
  const ax = 5
  const ay = 22
  g.rect(ax, ay, 22, 8, 'a').rect(ax + 1, ay + 1, 20, 6, 'n').hline(ax, ax + 21, ay, 'O')
  g.hline(ax + 1, ax + 20, ay + 2, 'o') // beam
  for (let i = 0; i < 6; i++) {
    const x = ax + 2 + i * 3
    g.vline(x + 1, ay + 1, ay + 6, 'j')
    const top = i === 2 && f === 1 ? 0 : 1 // one bead clicks in frame 1
    g.set(x + 1, ay + top, 'e').set(x, ay + top, 'R')
    g.rect(x, ay + 4 + (i % 2), 2, 1, 'R').set(x, ay + 4 + (i % 2), 'e')
    g.set(x + 1, ay + 5 + (i % 2) - 0, 'r')
  }
  // paws on the frame
  g.rect(4, 23, 2, 2, 'A').set(4, 23, 'y').rect(26, 23, 2, 2, 'A').set(27, 24, 'a')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 2. komainu elder

function komainu(f: F): Grid {
  const g = new Grid(32, 32)
  // pedestal
  g.rect(3, 28, 26, 3, 'S').hline(3, 28, 28, 'j').hline(3, 28, 30, 's')
  // curly tail flame (behind, right)
  M(g).ell(25, 13, 3.5, 4.5).ell(27.5, 9 + f, 2.5, 3).ell(23.5, 18, 3, 3).paint(g, BROWN)
  g.dots('a', [[25, 13], [24, 14], [26, 9 + f], [23, 18]])
  // body + haunch
  M(g).ell(18, 22, 9, 6).ell(23, 23, 5, 5).paint(g, STONE, { deep: 2 })
  // mane: ring of curls around the head
  M(g).ell(12, 12, 9, 8.5).paint(g, BROWN)
  for (const [x, y] of [[5, 8], [8, 5], [12, 4], [16, 5], [19, 8], [20, 13], [19, 17], [5, 15]] as Pt[])
    g.set(x, y, 'a').set(x + 1, y, 'c')
  // front legs
  M(g).rect(7, 20, 4, 8).rect(13, 21, 4, 7).paint(g, STONE)
  g.hline(7, 10, 27, 'i').hline(13, 16, 27, 'i').dots('k', [[8, 27], [9, 27], [14, 27], [15, 27]])
  // head
  M(g).ell(11, 12, 6, 5.5).paint(g, STONE)
  // big bulging gold eyes, blink in frame 1
  if (f === 0) {
    g.rect(7, 10, 3, 3, 'y').rect(12, 10, 3, 3, 'y').set(7, 10, 'w').set(12, 10, 'w')
    g.rect(8, 11, 2, 2, 'k').rect(13, 11, 2, 2, 'k')
  } else {
    g.hline(7, 9, 12, 'k').hline(12, 14, 12, 'k')
  }
  // long white elder brows
  g.hline(5, 9, 9, 'w').hline(12, 16, 9, 'p').set(4, 10, 'p').set(17, 10, 'f')
  // nose + open "a" mouth with fangs
  g.rect(10, 13, 2, 1, 'n')
  g.rect(8, 15, 6, 2, 'r').hline(8, 13, 15, 'k').dots('w', [[8, 15], [13, 15]])
  // long flowing beard (sways in frame 1)
  M(g).poly([[7, 17], [14, 17], [12 + f, 24], [10 + f, 25], [8, 21]]).paint(g, PALE)
  g.vline(10 + f, 19, 23, 'f')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 3. ame-onna

function ameOnna(f: F): Grid {
  const g = new Grid(32, 32)
  // wagasa umbrella: red canopy with dark ribs
  M(g).poly([[2, 11], [8, 5], [16, 2], [24, 5], [30, 11]]).paint(g, RED, { hi: 3 })
  for (const x of [6, 11, 16, 21, 26]) line(g, 16, 3, x, 10, 'r')
  g.hline(3, 29, 11, 'r').rect(15, 1, 2, 2, 'a')
  // shaft
  g.vline(16, 12, 21, 'O').set(17, 12, 'o')
  // long black hair falling past the shoulders
  M(g).ell(13, 16.5, 4.5, 4.5).rect(9, 16, 9, 11).paint(g, INDIGO, { hi: 0 })
  // kimono: teal, widening to the hem
  M(g).poly([[9, 22], [18, 21], [20, 31], [7, 31]]).paint(g, TEAL, { deep: 2 })
  g.hline(8, 19, 26, 'e').hline(8, 19, 27, 'R') // obi
  // face (pale, downcast)
  M(g).ell(13, 17.5, 3, 3.3).paint(g, PALE, { hi: 0 })
  g.rect(10, 14, 7, 2, 'n').set(10, 16, 'n') // fringe
  g.dots('k', [[11, 18], [12, 18], [14, 18], [15, 18]])
  if (f === 1)
    g.dots('f', [[11, 19], [15, 19]]) // a tear
  g.set(13, 20, 'R')
  // hand on the shaft
  g.rect(15, 20, 2, 2, 'p').set(16, 21, 'f')
  g.outline('k')
  // rain (after outline so drops stay light): falls 2px between frames, plus umbrella drips
  const drops: Pt[] = [[2, 14], [5, 20], [3, 26], [26, 15], [29, 21], [25, 25], [22, 13], [28, 29], [6, 13]]
  for (const [x, y] of drops) {
    const yy = (y + f * 3) % 32
    if (g.get(x, yy) === '.' && g.get(x, yy + 1) === '.') g.set(x, yy, 'Q').set(x, yy + 1, 'q')
  }
  g.set(3, 13 + f, 'q').set(29, 13 + f, 'q')
  return g
}

// ---------------------------------------------------------------- 4. gossiping bakeneko

function bakeneko(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // two tails, forked, flicking
  M(g).path([[20, 26], [26, 22], [28, 15], [27 - f, 10]], 1.4).paint(g, PALE)
  M(g).path([[21, 27], [28, 26], [30, 20], [30, 15 + f]], 1.4).paint(g, BROWN)
  g.set(27 - f, 9, 'n').set(30, 14 + f, 'n')
  // body: upright calico
  M(g).ell(16, 23, 6.5, 7).paint(g, PALE, { deep: 2 })
  M(g).ell(19, 20, 3, 3).paint(g, BROWN, { hi: 0 })
  g.rect(12, 29, 3, 2, 'p').rect(18, 29, 3, 2, 'f') // feet
  // head
  M(g).ell(15.5, 12 + b, 7, 5.5).poly([[8, 10 + b], [9, 3 + b], [13, 8 + b]]).poly([[18, 8 + b], [22, 3 + b], [23, 10 + b]]).paint(g, PALE)
  // patches: black over one ear+eye, amber on the other
  M(g).poly([[8, 10 + b], [9, 3 + b], [13, 8 + b], [14, 11 + b], [9, 13 + b]]).paint(g, INDIGO, { hi: 1 })
  M(g).poly([[18, 8 + b], [22, 3 + b], [23, 10 + b], [19, 10 + b]]).paint(g, BROWN, { hi: 1 })
  g.set(10, 6 + b, 'e').set(21, 6 + b, 'e')
  // tenugui towel knotted on the head
  g.hline(10, 21, 7 + b, 'q').hline(11, 20, 8 + b, 'T').dots('Q', [[11, 7 + b], [12, 7 + b]]).dots('q', [[22, 7 + b], [23, 6 + b]])
  // eyes: gold with slit pupils; frame 1 is a wink
  g.rect(10, 11 + b, 3, 2, 'y').set(11, 11 + b, 'k').set(11, 12 + b, 'k')
  if (f === 0)
    g.rect(18, 11 + b, 3, 2, 'y').set(19, 11 + b, 'k').set(19, 12 + b, 'k')
  else
    g.dots('k', [[18, 12 + b], [19, 11 + b], [20, 12 + b]])
  // nose, sly grin, whiskers
  g.set(15, 14 + b, 'e').set(16, 14 + b, 'e')
  g.dots('k', [[13, 15 + b], [14, 16 + b], [15, 15 + b], [16, 15 + b], [17, 16 + b], [18, 15 + b]])
  g.dots('f', [[6, 13 + b], [7, 14 + b], [24, 13 + b], [25, 12 + b]])
  // paw raised to the mouth (whispering) + red collar with bell
  M(g).ell(21, 16 + b, 2, 2).paint(g, PALE, { hi: 0 })
  g.dots('e', [[20, 17 + b]])
  g.hline(11, 20, 18, 'R').set(15, 19, 'y').set(16, 19, 'A')
  // the other paw on the hip
  g.rect(9, 22, 2, 3, 'p').set(9, 22, 'w')
  g.outline('k')
  // speech squiggle (gossip) outside the outline
  g.dots(f ? 'y' : 'A', [[25, 16 + b], [26, 15 + b], [27, 16 + b], [28, 15 + b]])
  return g
}

// ---------------------------------------------------------------- 5. kappa head clerk

function kappa(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // shell on the back
  M(g).ell(21, 19, 6, 7).paint(g, BROWN, { deep: 2 })
  g.dots('a', [[20, 15], [21, 16], [22, 15], [23, 18], [20, 21], [22, 22]])
  // body + legs
  M(g).ell(15, 21, 6.5, 6.5).rect(10, 26, 3, 4).rect(16, 26, 3, 4).paint(g, KAPPA, { deep: 2 })
  g.hline(9, 13, 30, 'T').hline(15, 19, 30, 'T')
  // indigo clerk's apron (maekake) with a white mark
  M(g).rect(10, 21, 10, 6).paint(g, INDIGO, { hi: 0 })
  g.rect(14, 23, 2, 2, 'p')
  // head
  M(g).ell(14.5, 11 + b, 7.5, 6).paint(g, KAPPA)
  // hair fringe + dish on top with water
  g.hline(7, 22, 8 + b, 't').dots('t', [[7, 9 + b], [8, 10 + b], [22, 9 + b], [21, 10 + b], [10, 9 + b], [13, 9 + b], [16, 9 + b], [19, 9 + b]])
  M(g).ell(14.5, 5 + b, 5, 1.8).paint(g, PALE, { hi: 0 })
  g.hline(12, 17, 5 + b, 'q').set(f ? 15 : 13, 5 + b, 'Q')
  // eyes: round, half-lidded clerk's look; blink in frame 1
  g.rect(10, 11 + b, 3, 2, 'w').rect(17, 11 + b, 3, 2, 'w')
  if (f === 0) g.set(11, 12 + b, 'k').set(18, 12 + b, 'k')
  else g.hline(10, 12, 12 + b, 'k').hline(17, 19, 12 + b, 'k')
  g.hline(10, 12, 10 + b, 'T').hline(17, 19, 10 + b, 'T')
  // beak
  M(g).poly([[11, 14 + b], [19, 14 + b], [17, 17 + b], [13, 17 + b]]).paint(g, ['a', 'A', 'y', 'w'], { hi: 1 })
  g.hline(12, 17, 15 + b, 'a')
  // ledger held out on the left, with a brush
  M(g).rect(2, 17, 9, 7).paint(g, PALE, { hi: 0 })
  g.vline(6, 17, 23, 'f')
  for (let y = 18; y <= 22; y += 2) g.hline(3, 5, y, 'j').hline(7, 9, y, 'j')
  g.set(8, 20, 'e')
  g.rect(10, 20, 2, 2, 'T') // hand
  line(g, 23, 21, 27, 15, 'o')
  g.set(27, 14, 'n').set(28, 13, 'n')
  g.rect(21, 21, 2, 2, 'g')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 6. chōchin-obake

function chochin(f: F): Grid {
  const g = new Grid(32, 32)
  const sway = f
  // hanging bamboo hook
  g.vline(16, 0, 3, 'O').set(17, 1, 'o')
  // tall paper body, bulged
  M(g).ell(16 + sway * 0.5, 16, 10, 11).rect(9 + sway, 5, 14, 22).paint(g, PALE, { deep: 2 })
  // ribs
  for (let y = 7; y <= 25; y += 3) for (let x = 0; x < 32; x++) if ('pwf'.includes(g.get(x, y))) g.set(x, y, g.get(x, y) === 'f' ? 'j' : 'f')
  // caps
  M(g).rect(10 + sway, 3, 12, 2).paint(g, INDIGO)
  M(g).rect(10 + sway, 27, 12, 2).paint(g, INDIGO)
  g.rect(14 + sway, 29, 4, 1, 'n')
  // red painted band
  g.hline(7 + sway, 25 + sway, 9, 'R').hline(7 + sway, 25 + sway, 10, 'r')
  // one huge eye
  M(g).ell(13 + sway, 14.5, 3.5, 3).paint(g, PALE, { flat: true })
  g.set(11 + sway, 13, 'w')
  if (f === 0) g.rect(13 + sway, 14, 2, 2, 'k')
  else g.hline(11 + sway, 16 + sway, 15, 'k')
  g.hline(9 + sway, 15 + sway, 11, 'k')
  // tear-open mouth: glowing inside, long red tongue
  M(g).poly([[9 + sway, 19], [24 + sway, 18], [22 + sway, 23], [11 + sway, 23]]).paint(g, ['a', 'A', 'y', 'w'], { hi: 1 })
  g.hline(9 + sway, 24 + sway, 18, 'k').hline(10 + sway, 23 + sway, 19, 'k')
  g.dots('w', [[12 + sway, 20], [20 + sway, 20]])
  // tongue lolls and swings
  M(g).path([[17 + sway, 22], [19 + sway, 26], [20 + sway + f, 30]], 1.3).paint(g, RED, { hi: 1 })
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 7. zashiki-warashi

function warashi(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // red kimono, sleeves wide
  M(g).poly([[9, 31], [11, 17], [21, 17], [23, 31]]).poly([[8, 18], [11, 17], [11, 25], [7, 25]]).poly([[21, 17], [24, 18], [25, 25], [21, 25]])
    .paint(g, RED, { deep: 2 })
  g.dots('A', [[13, 21], [18, 27], [10, 28], [21, 22], [15, 29]]) // kasuri pattern
  g.hline(11, 21, 24, 'A').hline(11, 21, 25, 'a') // obi
  g.dots('p', [[14, 17], [15, 18], [17, 17], [16, 18]]) // collar
  // okappa bob haircut + face
  M(g).ell(16, 10, 7.5, 7).rect(9, 10, 15, 6).paint(g, INDIGO, { hi: 2 })
  M(g).ell(16, 12.5, 4.5, 4).paint(g, PALE, { hi: 0 })
  g.hline(11, 20, 9, 'n').hline(11, 20, 10, 'n') // straight fringe
  g.dots('j', [[12, 5], [13, 4], [14, 4]])
  if (f === 0) g.rect(13, 12, 1, 2, 'k').rect(18, 12, 1, 2, 'k')
  else g.hline(12, 13, 13, 'k').hline(18, 19, 13, 'k')
  g.dots('e', [[12, 14], [19, 14]]).set(15, 15, 'R').set(16, 15, 'R')
  // temari ball held low, bouncing a pixel
  M(g).ell(16, 23 - b, 3.5, 3.5).paint(g, PALE, { hi: 1 })
  g.hline(13, 19, 22 - b, 'R').hline(13, 19, 24 - b, 'q').vline(16, 20 - b, 26 - b, 'A').set(16, 23 - b, 'y')
  // little hands
  g.rect(11, 22, 2, 2, 'c').rect(20, 22, 2, 2, 'c')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 8. tengu

function tengu(f: F): Grid {
  const g = new Grid(32, 32)
  const flap = f
  // wings spread behind (feather rows), flap 1px
  for (const side of [-1, 1]) {
    const cx = 16 + side * 9
    const m = M(g).poly([[16, 14], [cx + side * 6, 6 - flap], [cx + side * 6, 12 - flap], [cx + side * 4, 20], [16, 22]])
    m.paint(g, INDIGO, { hi: 1 })
    for (let k = 0; k < 3; k++) line(g, 16 + side * 3, 15 + k * 2, cx + side * (5 - k), 8 + k * 4 - flap, 'l')
  }
  // body: white yamabushi robe with orange pom-poms
  M(g).poly([[10, 31], [12, 17], [20, 17], [22, 31]]).paint(g, PALE, { deep: 2 })
  g.rect(11, 20, 2, 2, 'A').rect(19, 20, 2, 2, 'A').set(11, 20, 'y').set(19, 20, 'y')
  g.hline(11, 21, 25, 'n')
  // head: red face, shaggy white hair
  M(g).ell(16, 10, 5.5, 5.5).paint(g, PALE)
  M(g).ell(15.5, 11, 4, 4).paint(g, RED, { hi: 1 })
  // tokin cap
  g.rect(14, 3, 4, 3, 'n').set(14, 3, 'j').set(15, 6, 'n').set(16, 6, 'n')
  // fierce eyes + brows
  g.dots('k', [[12, 8], [13, 9], [18, 9], [19, 8]])
  g.dots('y', [[13, 10], [18, 10]])
  // long nose jutting left
  M(g).path([[14, 12], [10, 13], [6 + flap, 13]], 1).paint(g, RED, { hi: 1 })
  g.set(15, 15, 'k').set(16, 15, 'k')
  // feather fan in the right hand
  M(g).ell(26, 21 - flap, 3.5, 4).paint(g, ['T', 'g', 'y', 'w'], { hi: 1 })
  g.vline(26, 19 - flap, 24 - flap, 'T')
  g.vline(24, 24, 27, 'o').rect(21, 22, 2, 2, 'e')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 9. BOSS nurarihyon (48x48)

function nurarihyon(f: F): Grid {
  const g = new Grid(48, 48)
  const b = f
  // seated body: plum haori over violet kimono, cross-legged
  M(g).poly([[6, 46], [10, 28], [34, 28], [42, 46]]).paint(g, TEAL, { deep: 2, hi: 1 })
  M(g).poly([[17, 28], [27, 28], [26, 46], [19, 46]]).paint(g, ['i', 'v', 'l', 'p'], { hi: 0 })
  // gold crest pattern on the haori
  for (const [x, y] of [[11, 34], [34, 36], [14, 42], [36, 43], [9, 41]] as Pt[])
    g.set(x, y, 'A').set(x + 1, y, 'y').set(x, y + 1, 'a')
  g.hline(7, 41, 46, 'n')
  // collar
  line(g, 17, 28, 22, 36, 'p')
  line(g, 27, 28, 23, 36, 'p')
  // huge elongated bald head: a gourd stretching up and back
  M(g).ell(26, 13 + b * 0.5, 12, 11).ell(20, 22 + b * 0.5, 8, 6.5).paint(g, SKIN, { hi: 3, deep: 2 })
  g.dots('c', [[22, 5], [23, 4], [24, 4]])
  g.dots('o', [[31, 18 + b], [32, 17 + b], [33, 15 + b]]) // wrinkle on the dome
  // ear
  M(g).ell(27, 21 + b, 2, 2.5).paint(g, SKIN, { hi: 0 })
  g.set(27, 21 + b, 'o')
  // face on the low front of the head
  const fy = 20 + b
  g.hline(13, 17, fy - 1, 'w').hline(19, 22, fy - 1, 'w').set(12, fy, 'p') // white brows
  if (f === 0)
    g.rect(14, fy, 2, 2, 'k').rect(20, fy, 2, 2, 'k').dots('y', [[14, fy], [20, fy]])
  else g.hline(14, 16, fy + 1, 'k').hline(19, 21, fy + 1, 'k')
  g.dots('o', [[17, fy + 2], [18, fy + 2], [17, fy + 3]]) // nose
  // white moustache + wispy beard
  M(g).poly([[13, fy + 4], [23, fy + 4], [21, fy + 10], [18, fy + 12], [15, fy + 9]]).paint(g, PALE, { hi: 1 })
  g.vline(18, fy + 7, fy + 11, 'f')
  g.hline(16, 20, fy + 5, 'k')
  // kiseru pipe from the mouth, gold bowl
  line(g, 15, fy + 5, 6, fy + 9, 'R')
  line(g, 15, fy + 6, 7, fy + 9, 'r')
  g.rect(4, fy + 7, 3, 3, 'A').set(4, fy + 7, 'y').hline(4, 6, fy + 7, 'y')
  // hand holding the pipe
  M(g).ell(10.5, fy + 9, 2, 1.8).paint(g, SKIN, { hi: 0 })
  g.outline('k')
  // smoke curling up from the bowl (light, no outline), drifts between frames
  const smoke: Pt[] =
    f === 0
      ? [[5, 25], [4, 24], [4, 23], [5, 22], [6, 21], [6, 20], [5, 19], [4, 18], [4, 17], [5, 16], [7, 15], [8, 14]]
      : [[5, 25], [6, 24], [6, 23], [5, 22], [4, 21], [4, 20], [5, 19], [6, 18], [6, 17], [5, 16], [4, 15], [3, 14], [3, 13]]
  smoke.forEach(([x, y], i) => g.get(x, y) === '.' && g.set(x, y, i < 6 ? 'p' : 'f'))
  return g
}

// ---------------------------------------------------------------- 10. binbōgami

function binbougami(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // ragged robe, fading into tatters (floating, no feet)
  M(g).poly([[9, 15 + b], [23, 15 + b], [26, 27], [23, 30], [21, 27], [18, 31], [15, 27], [12, 30], [10, 26], [6, 28]]).paint(g, BROWN, { deep: 2 })
  g.dots('a', [[12, 20 + b], [19, 22 + b], [16, 25], [22, 19 + b]]) // patches
  g.rect(18, 19 + b, 3, 3, 'j').set(18, 19 + b, 'l') // a sewn-on patch
  // gaunt head with wild white hair
  M(g).ell(16, 9 + b, 7.5, 6).paint(g, PALE, { hi: 2 })
  for (const [x, y] of [[8, 4], [11, 2], [15, 1], [20, 2], [24, 4], [25, 8], [7, 9]] as Pt[])
    g.set(x, y + b, 'p')
  M(g).ell(15.5, 11 + b, 4, 4.5).paint(g, ['j', 'l', 'f', 'p'], { hi: 1 })
  // hollow eyes with tiny lights, sunken cheeks
  g.rect(13, 10 + b, 2, 2, 'n').rect(17, 10 + b, 2, 2, 'n')
  g.set(f ? 13 : 14, 11 + b, 'q').set(f ? 17 : 18, 11 + b, 'q')
  g.dots('i', [[12, 13 + b], [19, 13 + b]])
  g.hline(14, 17, 14 + b, 'n')
  // bony arm holding out a holed coin
  line(g, 9, 17 + b, 5, 20 + b, 'l')
  line(g, 9, 18 + b, 5, 21 + b, 'j')
  M(g).ell(4.5, 22.5 + b, 3.5, 3.5).paint(g, ['a', 'A', 'y', 'w'], { hi: 1 })
  g.rect(4, 22 + b, 2, 2, 'k')
  // the other hand: a tattered fan
  M(g).poly([[22, 15 + b], [28, 11 + b], [29, 17 + b]]).paint(g, ['j', 'l', 'f', 'p'], { hi: 0 })
  g.set(27, 13 + b, '.').set(28, 16 + b, '.')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 11. yuki-onna

function yukiOnna(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // long black hair flowing behind, wind-blown to the right
  M(g).poly([[11, 6], [20, 5], [26 + f, 14], [28 + f, 24], [22, 22], [19, 14], [12, 14]]).paint(g, INDIGO, { hi: 2 })
  // white kimono flaring into a snowdrift
  M(g).poly([[11, 15], [20, 15], [24, 27], [28, 31], [4, 31], [8, 27]]).paint(g, SNOW, { deep: 2 })
  line(g, 13, 15, 16, 22, 'q') // overlap seam
  g.hline(10, 21, 21, 'f').hline(10, 21, 22, 'q') // pale obi
  // face, pale blue-white
  M(g).ell(15, 10 + b * 0.5, 4, 4.5).paint(g, ['q', 'Q', 'w', 'w'], { hi: 0 })
  g.hline(11, 18, 6, 'n').dots('n', [[11, 7], [11, 8], [18, 7]]) // centre-parted fringe
  g.set(15, 6, 'j')
  // calm narrow eyes + red lips (focal)
  g.dots('k', [[12, 10], [13, 10], [16, 10], [17, 10]])
  if (f === 0)
    g.dots('q', [[13, 9], [16, 9]])
  g.set(14, 13, 'R').set(15, 13, 'e')
  // sleeve + hand raised, blowing frost
  M(g).poly([[18, 16], [24, 18], [23, 21], [18, 20]]).paint(g, SNOW, { hi: 0 })
  g.rect(23, 17, 2, 2, 'w')
  g.outline('k')
  // icy breath + snowflakes (no outline)
  const breath: Pt[] =
    f === 0
      ? [[10, 13], [8, 13], [7, 12], [5, 12], [4, 11]]
      : [[10, 13], [9, 14], [7, 14], [6, 13], [4, 13], [3, 12]]
  breath.forEach(([x, y], i) => g.get(x, y) === '.' && g.set(x, y, i < 2 ? 'Q' : 'q'))
  const flakes: Pt[] =
    f === 0
      ? [[3, 4], [27, 4], [29, 10], [2, 19], [6, 24]]
      : [[4, 5], [26, 5], [29, 12], [3, 21], [5, 25]]
  flakes.forEach(([x, y]) => {
    if (g.get(x, y) !== '.') return
    g.set(x, y, 'w')
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Pt[])
      if (g.get(x + dx, y + dy) === '.') g.set(x + dx, y + dy, 'q')
  })
  return g
}

// ---------------------------------------------------------------- 12. nue

function nue(f: F): Grid {
  const g = new Grid(32, 32)
  // snake tail rising from the rump, head sways
  M(g).path([[23, 19], [27, 16], [28, 11], [26 + f, 7]], 1.6).paint(g, KAPPA)
  M(g).ell(25.5 + f, 5, 2.6, 2).paint(g, KAPPA, { hi: 1 })
  g.set(25 + f, 4, 'y').set(25 + f, 5, 'k')
  if (f === 1)
    g.dots('e', [[23, 5], [22, 4], [22, 6]])
  // tanuki-brown body
  M(g).ell(17, 20, 8.5, 5).paint(g, BROWN, { deep: 2 })
  // tiger legs: amber with ink stripes
  for (const lx of [9, 13, 19, 23]) {
    M(g).rect(lx, 22, 3, 7).paint(g, ['a', 'A', 'y', 'w'], { hi: 0 })
    g.hline(lx, lx + 2, 24, 'k').hline(lx, lx + 1, 26, 'k').hline(lx, lx + 2, 28, 'a')
  }
  // monkey head: brown fur ruff, red face
  M(g).ell(8, 13, 6, 5.5).paint(g, BROWN, { hi: 2 })
  M(g).ell(7.5, 14, 3.8, 3.5).paint(g, RED, { hi: 1 })
  g.set(14, 9, 'O').set(13, 8, 'c') // ear
  // eyes (blink in frame 1), nostrils, grimace with fangs
  if (f === 0)
    g.dots('y', [[5, 13], [9, 13]]).dots('k', [[6, 13], [10, 13]])
  else g.hline(5, 6, 13, 'k').hline(9, 10, 13, 'k')
  g.hline(4, 11, 12, 'r')
  g.dots('k', [[7, 15], [8, 15]])
  g.hline(5, 10, 17, 'k').dots('w', [[5, 16], [10, 16]])
  g.outline('k')
  // eerie cry (nue's call) as a faint violet arc
  g.dots(f ? 'v' : 'l', [[2, 6], [3, 5], [4, 4]])
  return g
}

// ---------------------------------------------------------------- 13. tanuki grand merchant

function tanuki(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // striped tail behind
  M(g).ell(26, 24, 3.5, 4.5).paint(g, BROWN)
  g.hline(24, 28, 23, 'n').hline(24, 28, 26, 'n')
  // round body + cream belly
  M(g).ell(16, 21 + b * 0.5, 10, 9 - b * 0.5).paint(g, BROWN, { deep: 2 })
  M(g).ell(15, 23 + b, 6, 5.5).paint(g, ['O', 'c', 'w', 'w'], { hi: 1 })
  g.rect(9, 29, 4, 2, 'n').rect(19, 29, 4, 2, 'n') // feet
  // head
  M(g).ell(16, 12, 7, 5.5).ell(10, 8, 2, 2).ell(22, 8, 2, 2).paint(g, BROWN)
  // raccoon mask + eyes
  M(g).ell(12.5, 12, 3, 2).ell(19.5, 12, 3, 2).paint(g, INDIGO, { hi: 0 })
  if (f === 0)
    g.dots('w', [[12, 11], [19, 11]]).dots('y', [[13, 12], [20, 12]])
  else g.hline(11, 13, 12, 'l').hline(18, 20, 12, 'l')
  M(g).ell(16, 15, 2.5, 1.6).paint(g, ['O', 'c', 'w', 'w'], { hi: 0 })
  g.rect(15, 14, 2, 1, 'k')
  // wide straw kasa hat
  M(g).poly([[4, 9], [16, 1], [28, 9], [26, 10], [6, 10]]).paint(g, ['a', 'A', 'y', 'w'], { hi: 2 })
  for (const x of [9, 13, 19, 23]) line(g, 16, 2, x, 9, 'a')
  // big gold koban coin held in the left paw, glints in frame 1
  M(g).ell(6, 22, 3.5, 5).paint(g, ['a', 'A', 'y', 'w'], { hi: 1 })
  g.vline(6, 19, 25, 'a').set(5, 19, f ? 'w' : 'y')
  g.rect(8, 21, 2, 2, 'O')
  // promissory slip tucked in the right paw
  g.rect(24, 16, 3, 5, 'p').vline(26, 16, 20, 'f').set(25, 18, 'R')
  g.rect(23, 19, 2, 2, 'O')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- 14. BOSS kyūbi no kitsune (48x48)

function kyuubi(f: F): Grid {
  const g = new Grid(48, 48)
  // nine tails fanned behind, each a cream brush with an amber root; sway 1px between frames
  // one fur mass with nine scalloped white tips; dark creases between the brushes keep them countable
  const base: Pt = [32, 37]
  const at = (deg: number, r: number): Pt => {
    const a = deg * (Math.PI / 180)
    return [Math.round(base[0] + Math.cos(a) * 13 * r), Math.round(base[1] + Math.sin(a) * 25 * r)]
  }
  const degs = Array.from({ length: 9 }, (_, k) => -100 + k * 13 + (k % 2 ? f * 3 : -f * 2))
  const mass = M(g)
  degs.forEach((d) => mass.path([base, at(d - 8, 0.5), at(d, 0.88)], 3.2))
  mass.paint(g, FUR, { hi: 0, deep: 2 })
  for (let k = 0; k < 8; k++) {
    const d = (degs[k] + degs[k + 1]) / 2
    const [x0, y0] = at(d - 6, 0.45)
    const [x1, y1] = at(d, 0.86)
    line(g, x0, y0, x1, y1, 'a')
  }
  degs.forEach((d) => {
    const [x, y] = at(d, 0.95)
    M(g).ell(x + 0.5, y + 0.5, 2.3, 2.3).paint(g, PALE, { hi: 1 })
  })
  g.outline('k')
  // body: sitting, white fur with amber shading
  M(g).poly([[14, 46], [17, 28], [29, 26], [34, 46]]).paint(g, PALE, { deep: 2 })
  M(g).ell(30, 40, 6, 6).paint(g, PALE, { deep: 2 }) // haunch
  g.rect(16, 43, 4, 3, 'p').rect(22, 43, 4, 3, 'f') // forepaws
  g.vline(20, 31, 42, 'f')
  // red ceremonial collar with gold bell
  g.hline(16, 29, 29, 'R').hline(16, 29, 30, 'r').rect(21, 31, 3, 2, 'A').set(21, 31, 'y')
  // head: narrow fox face looking left, tall ears (own layer + ink rim so it stands off the white tail tips)
  const h = new Grid(48, 48)
  M(h).ell(21, 19, 7.5, 6).poly([[15, 18], [8, 22], [9, 24], [16, 24]]).poly([[15, 16], [16, 4], [21, 13]]).poly([[22, 13], [27, 3], [28, 17]]).paint(h, PALE, { hi: 2 })
  h.dots('e', [[17, 9], [17, 10], [18, 12], [26, 8], [26, 9], [25, 11]]) // inner ears
  h.set(8, 22, 'k').set(9, 22, 'k') // nose
  // red kumadori markings + gold eye
  line(h, 13, 17, 18, 15, 'R')
  line(h, 24, 15, 27, 18, 'R')
  if (f === 0)
    h.dots('k', [[15, 19], [16, 19], [17, 19], [18, 18]]).dots('y', [[16, 20], [17, 20]]).set(16, 20, 'A')
  else
    h.dots('k', [[15, 20], [16, 20], [17, 20], [18, 20]])
  h.dots('R', [[20, 23], [21, 24]])
  h.hline(10, 14, 23, 'f') // jaw line
  // forehead jewel
  h.set(20, 15, 'q').set(20, 14, 'Q')
  h.outline('k')
  g.stamp(0, 0, h.rows())
  g.outline('k')
  // kitsune-bi: three foxfire wisps that flicker
  const wisps: Pt[] = [[5, 12], [9, 4], [42, 6]]
  wisps.forEach(([x, y], i) => {
    const up = (i + f) % 2
    g.rect(x, y + 1, 3, 3, 'q').rect(x + 1, y - up, 1, 2, 'Q').set(x + 1, y + 2, 'w')
    g.set(x, y + 4, 'T').set(x + 2, y + 4, 'T')
  })
  return g
}

// ---------------------------------------------------------------- registry

export const jaSprites: Record<string, Sprite> = {
  'ja-n3-kitsune-changer': frames(kitsune),
  'ja-n3-komainu-elder': frames(komainu),
  'ja-n3-ame-onna': frames(ameOnna),
  'ja-n3-bakeneko-gossip': frames(bakeneko),
  'ja-n3-kappa-clerk': frames(kappa),
  'ja-n3-chochin-obake': frames(chochin),
  'ja-n3-zashiki-warashi': frames(warashi),
  'ja-n3-tengu': frames(tengu),
  'ja-n3-boss-nurarihyon': frames(nurarihyon),
  'ja-n2-binbougami': frames(binbougami),
  'ja-n2-yuki-onna': frames(yukiOnna),
  'ja-n2-nue': frames(nue),
  'ja-n2-tanuki-merchant': frames(tanuki),
  'ja-n2-boss-kyuubi': frames(kyuubi),
}
