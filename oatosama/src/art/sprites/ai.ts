// AI course enemy sprites (ML-failure monsters), keyed by Enemy.id (see src/content/ai.ts).
// All original designs: dark slate bodies, neon teal (cyan) + violet/red (magenta-ish) accents, 1px ink outline,
// light from the top-left. Enemies 32x32, the boss 48x48, each with a 2-frame idle (1px bob + one small change).
import { bayer, Grid, toSprite, type Ramp } from '../build'
import { R, STD } from '../chars'
import type { Sprite } from '../pixel'

type F = 0 | 1

// ---------------------------------------------------------------- helpers

function disc(g: Grid, cx: number, cy: number, r: number, c: string) {
  for (let y = Math.floor(cy - r); y <= cy + r; y++)
    for (let x = Math.floor(cx - r); x <= cx + r; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) g.set(x, y, c)
}

/** Bresenham line. */
function line(g: Grid, ax: number, ay: number, bx: number, by: number, c: string) {
  let x0 = Math.round(ax)
  let y0 = Math.round(ay)
  const x1 = Math.round(bx)
  const y1 = Math.round(by)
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
}

/** A bevelled block: light top/left edge, dark bottom/right edge, mid fill. ramp = dark, mid, light, highlight. */
function block(g: Grid, x: number, y: number, w: number, h: number, ramp: Ramp) {
  g.rect(x, y, w, h, ramp[1])
  g.hline(x, x + w - 1, y, ramp[2]).vline(x, y, y + h - 1, ramp[2])
  g.hline(x, x + w - 1, y + h - 1, ramp[0]).vline(x + w - 1, y, y + h - 1, ramp[0])
  g.set(x, y, ramp[3])
}

/** Recolour every opaque pixel in a rect through a char map. */
function remap(g: Grid, map: Record<string, string>, x = 0, y = 0, w = g.w, h = g.h) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const v = g.get(i, j)
    if (v in map) g.set(i, j, map[v])
  }
}

const SLATE: Ramp = ['s', 'S', 'j', 'f']
const STONE: Ramp = ['S', 'j', 'l', 'f']
const INK: Ramp = ['n', 'i', 'j', 'l']
const GHOST: Ramp = ['j', 'l', 'f', 'p']
const VIOLET: Ramp = R.violet
const TEAL: Ramp = R.teal

// ---------------------------------------------------------------- Maze Golem (wall blocks, a maze glowing in its chest)

function buildMazeGolem(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // legs
  block(g, 9, 24, 6, 6, STONE)
  block(g, 17, 24, 6, 6, STONE)
  // arms: two stacked blocks each
  block(g, 2, 12 + b, 6, 6, STONE)
  block(g, 3, 18 + b, 5, 5, STONE)
  block(g, 24, 12 + b, 6, 6, STONE)
  block(g, 24, 18 + b, 5, 5, STONE)
  // torso: 2x2 big wall blocks
  block(g, 8, 12 + b, 8, 6, STONE)
  block(g, 16, 12 + b, 8, 6, STONE)
  block(g, 8, 18 + b, 8, 6, STONE)
  block(g, 16, 18 + b, 8, 6, STONE)
  // maze etched in the chest (glowing teal path)
  const y0 = 14 + b
  g.hline(10, 21, y0, 'T').vline(21, y0, y0 + 3, 'T').hline(13, 21, y0 + 3, 'T')
  g.vline(13, y0 + 3, y0 + 6, 'T').hline(13, 18, y0 + 6, 'T').vline(18, y0 + 6, y0 + 8, 'T')
  g.set(10, y0, 'q')
  g.set(f ? 13 : 18, f ? y0 + 5 : y0 + 8, 'Q') // the lost "agent" pixel
  // head: one block with a visor slit
  block(g, 11, 5 + b, 10, 7, STONE)
  g.rect(12, 8 + b, 8, 2, 'n')
  if (f === 0) g.rect(13, 8 + b, 2, 2, 'Q').rect(17, 8 + b, 2, 2, 'Q')
  else g.hline(13, 14, 9 + b, 'q').hline(17, 18, 9 + b, 'q')
  // mossy crack + capstone
  g.dots('j', [[14, 6 + b], [15, 7 + b]])
  block(g, 13, 2 + b, 6, 3, STONE)
  g.set(15, 1 + b, f ? 'v' : 'e')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Endless Corridor Serpent (body of doorways)

function buildCorridorSerpent(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // a receding doorway the tail vanishes into (bottom-left)
  g.rect(1, 18, 12, 13, 'k')
  g.rect(2, 19, 10, 11, 'j').rect(3, 20, 8, 10, 'n')
  g.rect(4, 21, 6, 8, 'i').rect(5, 22, 4, 7, 'n')
  g.rect(6, 23, 2, 5, 'k')
  g.hline(2, 11, 19, 'l').set(2, 19, 'f')
  g.dots('q', [[3, 20], [10, 20], [4, 21], [9, 21]])
  // body: segments along an S-curve, each segment is a little lit doorway frame
  const pts: Array<[number, number]> = []
  for (let i = 0; i <= 9; i++) {
    const t = i / 9
    pts.push([9 + t * 15, 24 - t * 16 + Math.sin(t * Math.PI * 2 + b * 0.6) * 3.2])
  }
  // body one tone lighter than the other slate monsters (STONE ramp) and thicker, so it reads on the dark server room
  pts.forEach(([x, y], i) => {
    const r = 3.5 + i * 0.15
    g.ball(x, y, r, r, STONE)
  })
  pts.forEach(([x, y], i) => {
    if (i % 2 === 1 || i === 0) return
    const cx = Math.round(x)
    const cy = Math.round(y)
    g.set(cx, cy, 'q').set(cx, cy - 1, 'q').set(cx - 1, cy, 'T').set(cx - 1, cy - 1, 'T')
  })
  // head (top-right), facing left
  const hx = 23
  const hy = 7 + b
  g.ball(hx, hy, 5.6, 4.6, STONE)
  g.ball(hx - 4, hy + 1.5, 3.2, 2.4, STONE) // snout
  g.rect(hx - 2, hy - 1, 2, 2, 'v').set(hx - 2, hy - 1, 'p')
  g.hline(hx - 5, hx + 2, hy - 3, 'n') // brow ridge
  g.hline(hx - 6, hx - 2, hy + 2, 'k') // mouth line
  g.set(hx - 5, hy + 3, 'w').set(hx - 3, hy + 3, 'w')
  // flickering tongue
  if (f === 0) g.dots('e', [[hx - 8, hy + 2], [hx - 9, hy + 2], [hx - 10, hy + 1], [hx - 10, hy + 3]])
  else g.dots('e', [[hx - 8, hy + 2]])
  // neon frill
  g.dots('q', [[hx, hy - 5], [hx + 2, hy - 5], [hx + 4, hy - 4]])
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Local Minimum Pit (a bowl with eyes, a ball stuck inside)

function buildLocalMinPit(f: F): Grid {
  const g = new Grid(32, 32)
  // ground mound
  g.ball(16, 22, 15, 8, SLATE, { dither: true })
  // the pit mouth
  g.ball(16, 21, 10.5, 5.5, ['k', 'k', 'k', 'k'], { flat: true })
  g.ball(16, 21.5, 9.5, 4.4, ['n', 'n', 'n', 'n'], { flat: true })
  g.ball(16, 22.5, 7, 3, ['k', 'k', 'k', 'k'], { flat: true })
  // rim teeth
  for (const x of [8, 12, 20, 24]) g.set(x, 17, 'p').set(x, 18, 'f')
  for (const x of [10, 22]) g.set(x, 25, 'f')
  // eyes in the dark
  if (f === 0) {
    g.rect(11, 21, 2, 2, 'e').set(11, 21, 'y')
    g.rect(19, 21, 2, 2, 'e').set(19, 21, 'y')
  } else {
    g.hline(11, 12, 22, 'R').hline(19, 20, 22, 'R')
  }
  // a loss curve hovering above, with the optimizer ball stuck at its bottom
  for (let x = 3; x <= 28; x++) {
    const t = (x - 15.5) / 12.5
    const y = Math.round(12 - 8 * t * t)
    g.set(x, y, x % 2 === 0 ? 'q' : 'T')
  }
  const bx = f ? 16 : 15
  g.ball(bx + 0.5, 10, 1.8, 1.8, R.amber)
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Base-Rate Phantom (a ghost of 1-in-many dots)

function buildBaseRatePhantom(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  g.ball(16, 11 + b, 9, 8, GHOST)
  g.rect(7, 11 + b, 18, 13, 'l')
  g.vline(7, 11 + b, 23, 'f').vline(8, 11 + b, 23, 'f')
  g.vline(23, 11 + b, 23, 'j').vline(24, 11 + b, 23, 'j')
  // wavy hem
  for (let x = 7; x <= 24; x++) {
    const d = (x + f * 2) % 4 < 2 ? 2 : 0
    g.vline(x, 24, 24 + d, x < 9 ? 'f' : x > 22 ? 'j' : 'l')
    if (b === 0 && d === 0) g.set(x, 24, 'l')
  }
  for (let x = 7; x <= 24; x++) if ((x + f * 2) % 4 >= 2) g.set(x, 24 + b, '.')
  // hollow eyes with teal pupils
  g.rect(11, 8 + b, 3, 4, 'k').rect(18, 8 + b, 3, 4, 'k')
  g.set(12, 9 + b, 'Q').set(19, 9 + b, 'Q')
  g.hline(14, 17, 13 + b, 'j')
  // population grid on its chest: many plain dots, one rare red positive
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) g.set(10 + x * 2, 15 + y * 2 + b, 'j')
  g.set(f ? 18 : 20, 19 + b, 'e')
  g.set(4, 6, f ? 'q' : '.').set(27, 10, f ? '.' : 'q')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Underfit Blob (too simple: a flat line through scattered data)

function buildUnderfitBlob(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  g.ball(16, 21 + b * 0.5, 12, 8.5 - b * 0.5, INK)
  for (let x = 0; x < 32; x++) g.set(x, 30, '.')
  // sleepy half-closed eyes
  g.hline(10, 13, 17 + b, 'k').hline(19, 22, 17 + b, 'k')
  g.hline(11, 12, 18 + b, 'f').hline(20, 21, 18 + b, 'f')
  // perfectly straight mouth
  g.hline(13, 19, 21 + b, 'k')
  // a straight fitted line slicing across, missing the data
  line(g, 1, 27, 30, 23, 'q')
  g.dots('v', [[4, 9], [9, 5], [26, 6], [22, 3], [28, 22], [3, 25]])
  g.dots('e', [[15, 7], [6, 15]])
  // a lazy single drop
  g.set(f ? 25 : 24, 12 + b, 'l')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Overfit Slime (tendrils hugging every data point)

function buildOverfitSlime(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  const pts: Array<[number, number]> = [
    [3, 6], [9, 3], [16, 2], [24, 4], [29, 9], [2, 15], [29, 17], [5, 24], [27, 25],
  ]
  // tendrils from the body to each point, wiggling by frame
  pts.forEach(([px, py], i) => {
    const sx = 16
    const sy = 19
    const steps = 10
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      const wig = Math.sin(t * Math.PI * 2 + i + f * 1.6) * 1.3 * (1 - t) * t * 4
      const x = sx + (px - sx) * t + wig * ((py - sy) / 12)
      const y = sy + (py - sy) * t - wig * ((px - sx) / 12)
      g.set(Math.round(x), Math.round(y), 'v')
    }
  })
  // wobbly body
  g.ball(16, 19 + b * 0.5, 9 + b * 0.5, 7.5 - b * 0.5, VIOLET, { dither: true })
  // data points (cyan) tightly hugged
  pts.forEach(([px, py]) => g.set(px, py, 'Q'))
  // anxious eyes and a wavy mouth
  g.rect(12, 17 + b, 2, 3, 'k').rect(18, 17 + b, 2, 3, 'k')
  g.set(12, 17 + b, 'w').set(18, 17 + b, 'w')
  g.dots('k', [[13, 22 + b], [14, 23 + b], [15, 22 + b], [16, 23 + b], [17, 22 + b], [18, 23 + b]])
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Data Leakage Mimic (a chest leaking its labels)

function buildLeakageMimic(f: F): Grid {
  const g = new Grid(32, 32)
  const o = f // lid opens 1px more
  // chest box
  block(g, 4, 16, 24, 11, ['a', 'o', 'O', 'c'])
  g.hline(5, 26, 21, 'a')
  for (const x of [8, 23]) g.rect(x, 16, 2, 11, 'A').vline(x, 16, 26, 'y')
  // lock plate
  g.rect(14, 18, 4, 4, 'A').set(14, 18, 'y').rect(15, 20, 2, 1, 'k')
  // mouth interior + tongue
  g.rect(5, 13 - o, 22, 3 + o, 'n')
  g.rect(12, 14, 9, 2, 'e').hline(13, 15, 14, 'y')
  // teeth
  for (let x = 6; x <= 25; x += 3) g.set(x, 15, 'w').set(x, 13 - o, 'p')
  // lid
  block(g, 3, 7 - o, 26, 6, ['a', 'o', 'O', 'c'])
  for (const x of [8, 23]) g.rect(x, 7 - o, 2, 6, 'A').vline(x, 7 - o, 12 - o, 'y')
  // eyes on the lid
  g.rect(12, 9 - o, 3, 2, 'k').rect(18, 9 - o, 3, 2, 'k')
  g.set(13, 9 - o, 'q').set(19, 9 - o, 'q')
  // leaking labels: cyan drips and little tags dropping out of the bottom seam
  g.vline(11, 27, 28 + f, 'q').set(11, 29 + f, 'Q')
  const tagY = 27 + f
  g.rect(16, tagY, 4, 3, 'p').set(16, tagY, 'w').hline(17, 18, tagY + 1, 'k')
  g.rect(24, 27 + (1 - f), 3, 3, 'p').set(25, 28 + (1 - f), 'e')
  g.vline(15, 27, 27 + f, 'f')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Imbalance Hydra (one huge head, two tiny ones)

function buildImbalanceHydra(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // body
  g.ball(17, 25, 11, 5.5, SLATE, { dither: true })
  // tiny necks + heads (minority classes)
  line(g, 9, 23, 5, 14 + b, 'S')
  line(g, 10, 23, 6, 14 + b, 'S')
  line(g, 13, 22, 11, 17 - b, 'S')
  line(g, 14, 22, 12, 17 - b, 'S')
  g.ball(5, 13 + b, 2.2, 1.8, VIOLET)
  g.set(4, 13 + b, 'Q')
  g.ball(11.5, 16 - b, 1.8, 1.6, VIOLET)
  g.set(11, 16 - b, 'Q')
  // the thick majority neck
  g.ball(21, 19, 4.5, 6, SLATE)
  // huge head (majority class), facing left
  g.ball(20, 9 + b, 9, 6.5, TEAL, { dither: true })
  g.ball(13, 11 + b, 4, 3.4, TEAL) // snout
  // horns
  g.dots('j', [[25, 2 + b], [26, 1 + b], [22, 2 + b], [23, 1 + b]])
  // eye + nostril + teeth
  g.rect(16, 6 + b, 3, 3, 'k').rect(16, 6 + b, 2, 2, 'e').set(16, 6 + b, 'y')
  g.set(11, 10 + b, 'k')
  g.hline(10, 18, 13 + b, 'k')
  g.dots('w', [[11, 14 + b], [14, 14 + b], [17, 14 + b]])
  // feet
  g.rect(8, 29, 4, 2, 'S').rect(22, 29, 4, 2, 'S')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Vanishing Gradient Wraith (fades out toward the bottom)

function buildVanishingWraith(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // cloak
  for (let y = 9; y <= 31; y++) {
    const half = 5 + Math.floor((y - 9) / 2.2)
    for (let x = 16 - half; x <= 15 + half; x++) {
      const edge = x - (16 - half)
      g.set(x, y + b, edge < 2 ? 'l' : x > 15 + half - 2 ? 'i' : 'j')
    }
  }
  // hood
  g.ball(16, 9 + b, 7, 7, ['i', 'j', 'l', 'f'])
  g.ball(16, 10.5 + b, 4.4, 4.2, ['n', 'n', 'n', 'n'], { flat: true })
  g.ball(16, 11 + b, 3.2, 3, ['k', 'k', 'k', 'k'], { flat: true })
  // eyes
  g.rect(13, 10 + b, 2, 1, 'Q').rect(17, 10 + b, 2, 1, 'Q')
  if (f === 0) g.set(13, 10 + b, 'w')
  // reaching arms
  line(g, 9, 15 + b, 3, 20 + b, 'l')
  line(g, 22, 15 + b, 28, 19 + b, 'j')
  g.dots('f', [[2, 21 + b], [3, 21 + b], [29, 20 + b], [28, 20 + b]])
  // gradient arrows on the chest, shrinking downward
  g.vline(16, 15 + b, 18 + b, 'q').dots('q', [[15, 17 + b], [17, 17 + b]])
  g.vline(16, 20 + b, 21 + b, 'T')
  g.set(16, 23 + b, 'T')
  g.outline('k')
  // dither fade: below y=16 pixels drop out more and more
  const fadeStart = 15 + b
  for (let y = fadeStart; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const p = (y - fadeStart) / (31 - fadeStart)
      if (bayer(x + f, y) < p * 1.05) g.set(x, y, '.')
    }
  return g
}

// ---------------------------------------------------------------- Exploding Gradient Drake (spikes that keep growing, a blast)

function buildExplodingDrake(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  const LAVA: Ramp = R.lantern
  // wing (behind)
  for (let i = 0; i < 9; i++) line(g, 17, 14 + b, 22 + i, 3 + i * 0.6 + b, i % 3 === 0 ? 'u' : 'r')
  g.dots('k', [[22, 3 + b], [25, 5 + b], [28, 7 + b]])
  // tail
  for (let x = 20; x <= 29; x++) g.ball(x, 25 - (x - 20) * 0.6, 2.2 - (x - 20) * 0.15, 1.8 - (x - 20) * 0.1, LAVA)
  // body
  g.ball(17, 21, 8, 6, LAVA, { dither: true })
  // belly plates
  for (let y = 21; y <= 25; y += 2) g.hline(12, 17, y, 'A')
  // head facing left
  g.ball(9, 13 + b, 5, 4, LAVA)
  g.ball(5, 15 + b, 3, 2.2, LAVA)
  g.rect(8, 11 + b, 2, 2, 'y').set(8, 11 + b, 'w')
  g.dots('k', [[3, 14 + b]])
  // escalating spikes along the back: 1, 2, 3, 4 px tall (exploding)
  const spikes: Array<[number, number, number]> = [[12, 15, 1], [15, 15, 2], [18, 15, 3], [21, 16, 4]]
  spikes.forEach(([x, y, h]) => {
    const hh = h + (f && h > 2 ? 1 : 0)
    g.vline(x, y - hh, y, 'q').set(x, y - hh, 'Q')
    if (h > 1) g.vline(x + 1, y - hh + 1, y, 'T')
  })
  // legs
  g.rect(12, 26, 3, 3, 'r').rect(19, 26, 3, 3, 'r')
  g.dots('w', [[12, 29], [14, 29], [19, 29], [21, 29]])
  g.outline('k')
  // blast from the mouth (outside the outline, pure light)
  const bx = 1
  const by = 17 + b
  if (f === 0) g.dots('y', [[bx, by], [bx + 1, by], [bx, by + 1]]).set(bx + 1, by + 1, 'w')
  else g.dots('y', [[bx, by - 1], [bx + 2, by + 2], [bx, by + 2], [bx + 1, by], [bx + 1, by + 1]]).dots('e', [[bx + 2, by - 1], [bx + 3, by + 1]]).set(bx, by + 1, 'w')
  return g
}

// ---------------------------------------------------------------- One-Armed Bandit King (a crowned slot machine)

function buildBanditKing(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  // crown
  g.rect(8, 4, 14, 3, 'A').hline(8, 21, 4, 'y')
  g.dots('A', [[8, 3], [8, 2], [12, 3], [15, 2], [15, 1], [18, 3], [21, 3], [21, 2]])
  g.dots('y', [[8, 1], [15, 0], [21, 1]])
  g.set(15, 5, 'e').set(11, 5, 'q').set(19, 5, 'q')
  // cabinet
  block(g, 5, 7, 20, 22, ['r', 'R', 'e', 'y'])
  // marquee with eyes
  g.rect(7, 9, 16, 4, 'n')
  if (f === 0) g.rect(10, 10, 2, 2, 'Q').rect(18, 10, 2, 2, 'Q')
  else g.hline(10, 11, 11, 'q').hline(18, 19, 11, 'q')
  g.set(10, 10, f ? 'n' : 'w')
  // reels
  g.rect(7, 14, 16, 7, 'k')
  const sym = f ? ['y', 'e', 'q'] : ['e', 'q', 'y']
  for (let i = 0; i < 3; i++) {
    const x = 8 + i * 5
    g.rect(x, 15, 4, 5, 'p').vline(x, 15, 19, 'w').hline(x, x + 3, 19, 'f')
    g.rect(x + 1, 16, 2, 3, sym[i])
  }
  // greedy grin (coin slot)
  g.rect(9, 22, 12, 3, 'k').hline(10, 19, 23, 'A')
  // coin tray + coins
  g.rect(7, 26, 16, 2, 'n')
  g.dots('y', [[9, 26], [12, 26], [17, 26]]).dots('A', [[10, 26], [13, 26], [18, 26]])
  // the one arm: lever on the right side
  g.rect(25, 17, 2, 3, 'j')
  const ly = f ? 14 : 8
  g.vline(28, ly, 19, 'f').vline(27, 18, 19, 'j')
  g.ball(28.5, ly - 1, 2, 2, R.lantern)
  // feet
  g.rect(6, 29, 3, 2, 'n').rect(21, 29, 3, 2, 'n')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- Open-Loop Hallucinator (an eye with a broken loop)

function buildHallucinator(f: F): Grid {
  const g = new Grid(32, 32)
  const b = f
  const cx = 15.5
  const cy = 15 + b
  // the open loop: a thick ring with a gap at the right
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      const a = Math.atan2(y + 0.5 - cy, x + 0.5 - cx)
      if (d > 11 && d <= 13.4 && !(a > -0.55 && a < 0.35)) g.set(x, y, d < 12.2 ? 'v' : a < -Math.PI / 2 || a > Math.PI * 0.75 ? 'l' : 'u')
    }
  // arrow head at the loop's open end (pointing nowhere)
  g.dots('Q', [[27, 10 + b], [28, 9 + b], [26, 9 + b], [27, 9 + b], [27, 8 + b]])
  // the eyeball
  g.ball(cx, cy, 8.5, 8, GHOST)
  // iris: swirling violet/teal
  disc(g, cx, cy, 5, 'v')
  disc(g, cx, cy, 3.6, 'T')
  disc(g, cx, cy, 2.2, 'k')
  const sw: Array<[number, number]> = f ? [[-4, -1], [-3, 2], [1, 4], [3, -3]] : [[-3, -3], [-4, 1], [0, 4], [3, 2]]
  sw.forEach(([dx, dy]) => g.set(Math.floor(cx + dx), Math.floor(cy + dy), 'q'))
  g.set(Math.floor(cx) - 1, Math.floor(cy) - 1, 'w')
  // eyelid line + lashes
  g.hline(9, 22, Math.floor(cy) - 7, 'j')
  // hallucinated sparkles and a made-up "fact" bubble
  const sp = f ? [[3, 4], [29, 27]] : [[5, 2], [27, 29]]
  sp.forEach(([x, y]) => g.dots('y', [[x, y], [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]).set(x, y, 'w'))
  g.rect(1, 24 - b, 6, 5, 'p').set(1, 24 - b, 'w')
  g.dots('v', [[3, 25 - b], [4, 25 - b], [4, 26 - b], [3, 27 - b]])
  g.set(7, 29 - b, 'p')
  g.outline('k')
  return g
}

// ---------------------------------------------------------------- The Black Box (boss, 48x48 iso cube with one eye)

function buildBlackBox(f: F): Grid {
  const g = new Grid(48, 48)
  const b = f
  const top = 6 + b
  // iso cube: top rhombus, left and right faces
  const cx = 24
  const hw = 18 // half width
  const th = 9 // top half-height
  const fh = 22 // face height
  // top rhombus
  for (let x = cx - hw; x < cx + hw; x++) {
    const span = Math.round(th * (1 - Math.abs(x + 0.5 - cx) / hw))
    for (let y = top + th - span; y < top + th + span; y++) g.set(x, y, 'j')
  }
  // faces: drawn per column so the bottom follows the iso bottom edge
  for (let x = cx - hw; x < cx + hw; x++) {
    const dx = Math.abs(x + 0.5 - cx)
    const yStart = top + th + Math.round(th * (1 - dx / hw))
    const yEnd = yStart + fh
    for (let y = yStart; y < yEnd; y++) g.set(x, y, x < cx ? 'i' : 'n')
  }
  // edge highlights
  for (let x = cx - hw; x < cx + hw; x++) {
    const dx = Math.abs(x + 0.5 - cx)
    const span = Math.round(th * (1 - dx / hw))
    const yUpper = top + th - span
    const yFront = top + th + span
    g.set(x, yUpper, x < cx ? 'f' : 'l')
    g.set(x, yFront, 'l')
  }
  g.vline(cx - 1, top + 2 * th, top + 2 * th + fh - 1, 'l').vline(cx, top + 2 * th, top + 2 * th + fh - 1, 'j')
  g.set(cx - hw + 2, top + th - 1, 'p')
  // circuit seams on the top (teal) and down the faces
  g.dots('T', [[18, top + 7], [19, top + 7], [20, top + 8], [21, top + 8], [27, top + 6], [28, top + 6], [29, top + 7], [24, top + 4], [25, top + 4]])
  g.set(24, top + 9, f ? 'Q' : 'q')
  const seamC = f ? 'Q' : 'q'
  g.vline(10, top + 16, top + 26, 'T').hline(10, 14, top + 26, 'T').set(14, top + 26, seamC)
  g.vline(39, top + 17, top + 24, 'T').hline(35, 39, top + 24, 'T').set(35, top + 24, seamC)
  g.vline(31, top + 28, top + 34, 'T').set(31, top + 34, 'v')
  // the eye: a lens slit on the left face
  const ey = top + 19
  g.rect(12, ey - 2, 10, 6, 'k')
  if (f === 0) {
    g.rect(13, ey - 1, 8, 4, 'u').rect(14, ey - 1, 6, 4, 'v').rect(16, ey, 2, 2, 'k').set(14, ey - 1, 'p')
  } else {
    g.hline(13, 20, ey + 1, 'v')
  }
  // a "?" stamped on the right face (unexplainable output)
  const qx = 30
  const qy = top + 19
  g.dots('e', [[qx, qy], [qx + 1, qy - 1], [qx + 2, qy - 1], [qx + 3, qy], [qx + 3, qy + 1], [qx + 2, qy + 2], [qx + 2, qy + 3], [qx + 2, qy + 5]])
  // cables trailing from the bottom
  line(g, 14, 40 + b, 8, 45, 's')
  line(g, 15, 40 + b, 9, 45, 'S')
  line(g, 34, 39 + b, 40, 45, 's')
  line(g, 33, 40 + b, 39, 45, 'S')
  g.dots('q', [[8, 46], [9, 46], [40, 46], [39, 46]])
  g.outline('k')
  // orbiting input/output bits (no outline: glowing)
  const o = f ? [[3, 12], [44, 30], [5, 33]] : [[4, 15], [43, 27], [2, 30]]
  o.forEach(([x, y], i) => g.set(x, y, i === 1 ? 'v' : 'Q').set(x + 1, y, i === 1 ? 'u' : 'q'))
  return g
}

// ---------------------------------------------------------------- registry

function make(build: (f: F) => Grid): Sprite {
  return toSprite(STD, build(0), build(1))
}

export const aiSprites: Record<string, Sprite> = {
  'ai-enemy-maze-golem': make(buildMazeGolem),
  'ai-enemy-endless-corridor': make(buildCorridorSerpent),
  'ai-enemy-local-minimum-pit': make(buildLocalMinPit),
  'ai-enemy-base-rate-phantom': make(buildBaseRatePhantom),
  'ai-enemy-underfit-blob': make(buildUnderfitBlob),
  'ai-enemy-overfit-slime': make(buildOverfitSlime),
  'ai-enemy-leakage-mimic': make(buildLeakageMimic),
  'ai-enemy-imbalance-hydra': make(buildImbalanceHydra),
  'ai-enemy-vanishing-wraith': make(buildVanishingWraith),
  'ai-enemy-exploding-drake': make(buildExplodingDrake),
  'ai-enemy-greedy-bandit': make(buildBanditKing),
  'ai-enemy-hallucinator': make(buildHallucinator),
  'ai-boss-black-box': make(buildBlackBox),
}
