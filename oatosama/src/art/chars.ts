// Standard sprite palette keys. Every sprite in src/art/sprites uses these chars so artists share one vocabulary.
// (A sprite may still pass any palette it likes; these keys just make sprites easy to read and recolour.)
import { PAL } from './palette'

export const STD: Record<string, string> = {
  k: PAL.ink0, // outline
  n: PAL.ink1,
  i: PAL.ink2,
  j: PAL.ink3,
  l: PAL.ink4,
  f: PAL.fog,
  p: PAL.paper,
  w: PAL.bone,
  u: PAL.plum,
  r: PAL.red0,
  R: PAL.red1,
  e: PAL.red2,
  a: PAL.amb0,
  A: PAL.amb1,
  y: PAL.amb2,
  o: PAL.oat0,
  O: PAL.oat1,
  c: PAL.oat2,
  t: PAL.tea0,
  T: PAL.tea1,
  q: PAL.tea2,
  Q: PAL.tea3,
  s: PAL.sla0,
  S: PAL.sla1,
  g: PAL.grn1,
  v: PAL.vio1,
}

/** 4-step ramps in STD chars (dark, mid, light, highlight) for Grid.ball(). */
export const R = {
  oat: ['o', 'O', 'c', 'w'],
  crust: ['a', 'o', 'O', 'c'],
  lantern: ['r', 'R', 'e', 'y'],
  amber: ['a', 'A', 'y', 'w'],
  teal: ['t', 'T', 'q', 'Q'],
  night: ['n', 'i', 'j', 'l'],
  slate: ['s', 'S', 'j', 'f'],
  paper: ['f', 'p', 'w', 'w'],
  violet: ['i', 'v', 'l', 'p'],
} as const
