// Small UI glyphs (9x9, STD palette) that replace OS emoji in buttons: speaker, mute, bolt, scroll, mic, replay,
// play, stop, record, flame, check, cross. 1px ink outline, same look as the card icons in common.ts.
import { STD } from '../chars'
import type { Sprite } from '../pixel'

const icon = (rows: string[]): Sprite => ({ w: 9, h: 9, palette: STD, rows })

export const speakerIcon = icon([
  '....kk...',
  '...kwk...',
  'kkkwpk.q.',
  'kwwwpk..q',
  'kwwwpk..q',
  'kwwwpk..q',
  'kkkwpk.q.',
  '...kwk...',
  '....kk...',
])

export const muteIcon = icon([
  '....kk...',
  '...kwk...',
  'kkkwpk...',
  'kwwwpke.e',
  'kwwwpk.e.',
  'kwwwpke.e',
  'kkkwpk...',
  '...kwk...',
  '....kk...',
])

export const boltIcon = icon([
  '.....kkk.',
  '....kyyk.',
  '...kyyk..',
  '..kyykkk.',
  '.kyyyyyk.',
  '.kkkyyk..',
  '...kyk...',
  '..kyk....',
  '..kk.....',
])

export const scrollIcon = icon([
  '.kkkkkkk.',
  'kwwwwwwwk',
  '.kpppppk.',
  '.kpffffk.',
  '.kpppppk.',
  '.kpffffk.',
  '.kpppppk.',
  'kwwwwwwwk',
  '.kkkkkkk.',
])

export const micIcon = icon([
  '...kkk...',
  '..kweek..',
  '..keeRk..',
  'k.keeRk.k',
  'k.kRRrk.k',
  '.k.kkk.k.',
  '..kkkkk..',
  '....k....',
  '..kkkkk..',
])

export const replayIcon = icon([
  '.....k...',
  'kkkkkqk..',
  'kqqqqqqk.',
  'kkkkkqk..',
  '.k...k...',
  '..kqkkkkk',
  '.kqqqqqqk',
  '..kqkkkkk',
  '...k.....',
])

export const playIcon = icon([
  'kk.......',
  'kwkk.....',
  'kwwwkk...',
  'kwwwwwkk.',
  'kwwwwwwwk',
  'kwwwwwkk.',
  'kwwwkk...',
  'kwkk.....',
  'kk.......',
])

export const stopIcon = icon([
  '.........',
  '.kkkkkkk.',
  '.kwwwwwk.',
  '.kwpppfk.',
  '.kwpppfk.',
  '.kwpppfk.',
  '.kwffffk.',
  '.kkkkkkk.',
  '.........',
])

export const recordIcon = icon([
  '.........',
  '..kkkkk..',
  '.keewRRk.',
  '.keeRRRk.',
  '.kRRRRrk.',
  '.kRRRrrk.',
  '..kkkkk..',
  '.........',
  '.........',
])

export const flameIcon = icon([
  '....k....',
  '...kek...',
  '..keRk.k.',
  '.keRyekek',
  '.kRyyyRek',
  'keRywyyRk',
  'kRyywwyek',
  '.kRyyyRk.',
  '..kkkkk..',
])

/** Right answer (Rapid Fire results): a 2px green tick. */
export const checkIcon = icon([
  '.........',
  '......kkk',
  '.....kgQk',
  'kkk.kggk.',
  'kQgkggk..',
  '.kgggk...',
  '..kgk....',
  '...k.....',
  '.........',
])

/** Wrong answer (Rapid Fire results): a red cross. */
export const crossIcon = icon([
  'kk.....kk',
  'kek...kek',
  '.kek.kek.',
  '..kekek..',
  '...kek...',
  '..kekek..',
  '.kek.kek.',
  'kek...kek',
  'kk.....kk',
])
