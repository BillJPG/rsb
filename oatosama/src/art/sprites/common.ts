// Shared sprites: players, the mascot Oato-sensei, card-kind icons, UI glyphs and one fallback enemy per course.
// These set the quality bar: 1px dark outline, light from the top-left, 3-4 tone ramps, readable silhouette.
import { Grid, toSprite } from '../build'
import { R, STD } from '../chars'
import type { Sprite } from '../pixel'

// ---------------------------------------------------------------- icons (hand-drawn, 9x9 unless noted)

export const swordIcon: Sprite = {
  w: 9, h: 9, palette: STD,
  rows: [
    '......kkk',
    '.....kwwk',
    '....kwpfk',
    '...kwpfk.',
    'kk.wpfk..',
    'kAkpfk...',
    '.kAkk....',
    'kakAk....',
    'kk.kk....',
  ],
}

export const shieldIcon: Sprite = {
  w: 9, h: 9, palette: STD,
  rows: [
    'kkkkkkkkk',
    'kweewRRrk',
    'keeewRRrk',
    'keeewRRrk',
    'keeewRRrk',
    '.keewRrk.',
    '.keewRrk.',
    '..kewrk..',
    '...kkk...',
  ],
}

export const starIcon: Sprite = {
  w: 9, h: 9, palette: STD,
  rows: [
    '....k....',
    '...kwk...',
    'kkkkyAkkk',
    'kwyyyAAAk',
    '.kyyyAAk.',
    '..kyAAk..',
    '.kyAkAak.',
    '.kAk.kak.',
    '.kk...kk.',
  ],
}

function buildLink(): Sprite {
  const ringA = ['.kkkk.', 'kQqqqk', 'kqkkTk', 'kqk.Tk', 'kqTTtk', '.kkkk.']
  const ringB = ['.kkkk.', 'kwppfk', 'kpkkjk', 'kpk.jk', 'kfjjik', '.kkkk.']
  const g = new Grid(9, 9)
  g.stamp(3, 3, ringB)
  g.stamp(0, 0, ringA)
  // interlock: ring B passes over ring A at one crossing
  g.set(4, 3, 'p').set(3, 4, 'p').set(5, 4, 'k').set(4, 5, 'k')
  return toSprite(STD, g)
}
export const linkIcon: Sprite = buildLink()

export const heartIcon: Sprite = {
  w: 9, h: 8, palette: STD,
  rows: [
    '.kk...kk.',
    'kwek.keRk',
    'keeekeeRk',
    'keeeeeRRk',
    '.keeeRRk.',
    '..keRRk..',
    '...kRk...',
    '....k....',
  ],
}

export const heartEmptyIcon: Sprite = {
  ...heartIcon,
  rows: heartIcon.rows.map((r) => r.replace(/w/g, 'l').replace(/e/g, 'j').replace(/R/g, 'i')),
}

export const skullIcon: Sprite = {
  w: 9, h: 9, palette: STD,
  rows: [
    '..kkkkk..',
    '.kwppppk.',
    'kwpppppfk',
    'kpkkpkkfk',
    'kpkkpkkfk',
    'kpppkppfk',
    '.kpppppk.',
    '.kpkpkpk.',
    '..kkkkk..',
  ],
}

function buildOrb(): Sprite {
  const g = new Grid(9, 9)
  g.ball(4.5, 4.5, 3.6, 3.6, R.amber)
  g.set(3, 3, 'w').set(2, 4, 'y')
  g.outline('k')
  return toSprite(STD, g)
}
/** Energy orb (card cost, energy pips). */
export const orbIcon: Sprite = buildOrb()

export type CardIconKind = 'attack' | 'guard' | 'skill' | 'combo'
export const cardIcons: Record<CardIconKind, Sprite> = {
  attack: swordIcon,
  guard: shieldIcon,
  skill: starIcon,
  combo: linkIcon,
}

// ---------------------------------------------------------------- Oato-sensei (32x32 mascot)

function ring(g: Grid, cx: number, cy: number, r: number, c: string) {
  for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++)
    for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (Math.abs(d - r) < 0.55) g.set(x, y, c)
    }
}
function disc(g: Grid, cx: number, cy: number, r: number, c: string) {
  for (let y = Math.floor(cy - r); y <= cy + r; y++)
    for (let x = Math.floor(cx - r); x <= cx + r; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) g.set(x, y, c)
}

function buildOato(frame: 0 | 1): Grid {
  const g = new Grid(32, 32)
  const b = frame === 1 ? 1 : 0 // bob: body squashes down 1px
  // feet
  g.ball(10.5, 29, 3, 1.6, R.crust).ball(21.5, 29, 3, 1.6, R.crust)
  // bun body: soft oat dough, wider than tall
  g.ball(16, 18.5 + b, 13.5, 10.5 - b * 0.5, R.oat, { dither: true })
  // baked crust on the upper dome (shift the ramp darker above the crust line)
  for (let y = 0; y < 14 + b; y++)
    for (let x = 0; x < 32; x++) {
      const v = g.get(x, y)
      const wave = Math.round(Math.sin(x * 0.9) * 0.8)
      if (y + wave > 12 + b) continue
      g.set(x, y, v === 'o' ? 'a' : v === 'O' ? 'o' : v === 'c' ? 'O' : v === 'w' ? 'c' : v)
    }
  // rolled-oat flakes on the crust
  g.dots('c', [[10, 10 + b], [11, 10 + b], [17, 9 + b], [18, 9 + b], [22, 11 + b], [14, 12 + b], [24, 13 + b]])
  g.dots('w', [[10, 9 + b], [17, 8 + b]])
  // sprout on top (a tiny oat stalk)
  g.vline(16, 4 + b, 8 + b, 'g')
  const lean = frame === 1 ? 1 : 0
  g.dots('g', [[17, 4 + b], [18, 3 + b - lean], [15, 6 + b], [14, 5 + b]])
  g.dots('y', [[19, 3 + b - lean], [13, 5 + b]])
  // round glasses
  const ey = 19 + b
  disc(g, 11.5, ey, 3.3, 'p')
  disc(g, 20.5, ey, 3.3, 'p')
  ring(g, 11.5, ey, 3.6, 'k')
  ring(g, 20.5, ey, 3.6, 'k')
  g.hline(15, 16, ey - 1, 'k')
  g.dots('w', [[10, ey - 2], [19, ey - 2]])
  if (frame === 0) {
    g.rect(11, ey, 2, 2, 'k').rect(20, ey, 2, 2, 'k')
  } else {
    g.hline(10, 13, ey + 1, 'k').hline(19, 22, ey + 1, 'k') // blink
  }
  // nose, moustache, smile, blush
  g.dots('a', [[15, ey + 4], [16, ey + 4]])
  g.hline(13, 18, ey + 5, 'n')
  g.hline(11, 14, ey + 6, 'n').hline(17, 20, ey + 6, 'n')
  g.dots('n', [[10, ey + 5], [21, ey + 5]])
  g.dots('i', [[14, ey + 5], [17, ey + 5]])
  g.dots('r', [[15, ey + 7], [16, ey + 7]])
  g.dots('e', [[6, ey + 4], [7, ey + 4], [24, ey + 4], [25, ey + 4]])
  g.outline('k')
  return g
}

/** Oato-sensei: an oat bun with round glasses and a little moustache. 2-frame idle (bob + blink). */
export const mascotSprite: Sprite = toSprite(STD, buildOato(0), buildOato(1))

// ---------------------------------------------------------------- players (24x24)

function buildJaPlayer(frame: 0 | 1): Grid {
  const g = new Grid(24, 24)
  const b = frame
  // hakama legs + sandals
  g.rect(7, 19, 4, 3, 'i').rect(12, 19, 4, 3, 'n').rect(7, 19, 1, 3, 'j')
  g.hline(7, 10, 22, 'a').hline(12, 15, 22, 'a')
  // haori body: indigo, light on the left
  for (let y = 11 + b; y <= 19; y++) {
    const half = 5 + Math.floor((y - 11) / 4)
    for (let x = 11 - half; x <= 11 + half; x++) g.set(x, y, x < 11 - half + 2 ? 'j' : x > 11 + half - 2 ? 'n' : 'i')
  }
  // collar and red sash
  g.dots('p', [[9, 11 + b], [10, 12 + b], [13, 11 + b], [12, 12 + b], [11, 13 + b]])
  g.hline(6, 16, 16, 'R').hline(6, 9, 16, 'e')
  g.set(11, 17, 'A')
  // head: skin ball + hair cap with topknot
  g.ball(11.5, 6.5 + b, 4.6, 4.6, R.oat)
  for (let y = 0; y < 6 + b; y++) for (let x = 0; x < 24; x++) if (g.get(x, y) !== '.') g.set(x, y, y < 3 + b ? 'i' : 'n')
  g.dots('n', [[7, 6 + b], [16, 6 + b], [7, 7 + b], [16, 7 + b]])
  g.rect(10, 0 + b, 3, 2, 'n').set(10, b, 'j')
  g.dots('j', [[9, 2 + b], [10, 3 + b]])
  g.dots('k', [[9, 7 + b], [14, 7 + b]])
  g.dots('w', [[9, 6 + b]])
  g.dots('e', [[8, 9 + b], [15, 9 + b]])
  g.dots('o', [[11, 10 + b], [12, 10 + b]])
  // arm holding a paper lantern
  g.rect(16, 13, 2, 2, 'i').set(18, 14, 'c')
  g.vline(19, 12, 14, 'k')
  g.ball(19.5, 17.5, 2.6, 3.2, R.lantern)
  g.hline(18, 21, 14, 'k').hline(18, 21, 21, 'k')
  g.set(19, 17, frame ? 'w' : 'y').set(19, 16, 'y')
  g.outline('k')
  return g
}

function buildAiPlayer(frame: 0 | 1): Grid {
  const g = new Grid(24, 24)
  const b = frame
  // robe: slate with teal trim, widening to the hem
  for (let y = 11; y <= 21; y++) {
    const half = 4 + Math.floor((y - 11) / 3)
    for (let x = 11 - half; x <= 11 + half; x++) g.set(x, y, x < 11 - half + 2 ? 'j' : x > 11 + half - 2 ? 's' : 'S')
  }
  g.hline(5, 17, 21, 'q').hline(5, 8, 21, 'Q')
  g.vline(11, 13, 20, 'T')
  g.dots('q', [[11, 15], [11, 18]])
  // hood
  g.ball(11.5, 7 + b, 5.4, 5.4, R.teal)
  g.ball(12, 8.5 + b, 3.2, 2.6, ['n', 'n', 'n', 'n'], { flat: true })
  g.dots(frame ? 'q' : 'Q', [[10, 8 + b], [13, 8 + b]])
  g.set(8, 3 + b, 'Q')
  // staff with a data-crystal
  g.vline(19, 6, 22, 'a').vline(20, 7, 22, 'o')
  g.rect(16, 13, 3, 2, 'S').set(18, 13, 'c').set(18, 14, 'O')
  g.ball(19.5, 3.5, 2.6, 2.6, R.teal)
  g.set(19, 3, frame ? 'Q' : 'w')
  g.outline('k')
  return g
}

export const jaPlayerSprite: Sprite = toSprite(STD, buildJaPlayer(0), buildJaPlayer(1))
export const aiPlayerSprite: Sprite = toSprite(STD, buildAiPlayer(0), buildAiPlayer(1))

// ---------------------------------------------------------------- fallback enemies (32x32)

/** JA fallback: a chōchin-obake style paper-lantern spirit (our own design). */
function buildLanternSpirit(frame: 0 | 1): Grid {
  const g = new Grid(32, 32)
  const b = frame
  g.ball(16, 17 + b * 0.5, 10.5, 11, R.lantern, { dither: true })
  // paper ribs
  for (let y = 9; y <= 26; y += 3) for (let x = 0; x < 32; x++) {
    const v = g.get(x, y + b)
    if (v === 'R' || v === 'e') g.set(x, y + b, 'r')
    if (v === 'y') g.set(x, y + b, 'e')
  }
  // caps and handle
  g.rect(11, 4, 10, 3, 'n').hline(11, 20, 4, 'j').rect(15, 1, 2, 3, 'a')
  g.rect(12, 27 + b, 8, 2, 'n').hline(12, 19, 27 + b, 'j')
  // one big eye
  g.ball(13.5, 14.5 + b, 3.8, 3.6, R.paper, { flat: true })
  g.rect(14, 14 + b, 2, 3, 'k').set(12, 13 + b, 'w')
  g.hline(10, 16, 10 + b, 'k') // brow
  // grin and tongue
  g.hline(10, 22, 21 + b, 'k').hline(11, 21, 22 + b, 'k').hline(13, 19, 23 + b, 'k')
  g.dots('w', [[12, 22 + b], [20, 22 + b]])
  const t = frame ? 1 : 0
  g.rect(17, 23 + b, 3, 2, 'e')
  g.rect(18 + t, 25 + b, 3, 2, 'e').rect(19 + t, 27, 2, 2, 'R').set(18 + t, 25 + b, 'y')
  g.outline('k')
  return g
}

/** AI fallback: a "NaN slime" — a glitching teal blob with a status visor (our own design). */
function buildNanSlime(frame: 0 | 1): Grid {
  const g = new Grid(32, 32)
  const b = frame
  g.ball(16, 21 + b * 0.5, 12.5, 9.5 - b * 0.5, R.teal, { dither: true })
  for (let x = 0; x < 32; x++) for (let y = 28; y < 32; y++) g.set(x, y, '.')
  g.hline(5, 26, 27, 'T').hline(4, 27, 26, 'T')
  // drips
  g.rect(8, 27, 2, 2, 'T').rect(22, 27, 2, 3, 'T').set(22, 27, 'q')
  // circuit traces
  g.hline(6, 10, 22, 'Q').vline(10, 22, 25, 'Q').set(10, 25, 'w')
  g.hline(21, 25, 23, 'Q').vline(21, 20, 23, 'Q').set(21, 20, 'w')
  // visor with LED eyes
  g.rect(9, 15 + b, 14, 5, 'n').hline(9, 22, 15 + b, 'i')
  g.rect(11, 16 + b, 2, 2, 'Q').rect(19, 16 + b, 2, 2, 'Q')
  if (frame) g.rect(15, 17 + b, 2, 1, 'e')
  // antenna
  g.vline(16, 7, 11 + b, 'S').set(16, 6, frame ? 'r' : 'e').set(15, 6, frame ? 'r' : 'e')
  g.outline('k')
  return g
}

export const jaFallbackEnemy: Sprite = toSprite(STD, buildLanternSpirit(0), buildLanternSpirit(1))
export const aiFallbackEnemy: Sprite = toSprite(STD, buildNanSlime(0), buildNanSlime(1))
