// Original chunky pixel lettering for the "OATOSAMA" title (drawn for this app; 2px strokes, 6x8 glyphs).
// Built with the art system's Grid so it renders like every other sprite: crisp, integer-scaled.
import { Grid, STD, toSprite, type Sprite } from '../art'

const GLYPHS: Record<string, string[]> = {
  O: ['.####.', '##..##', '##..##', '##..##', '##..##', '##..##', '##..##', '.####.'],
  A: ['.####.', '##..##', '##..##', '######', '##..##', '##..##', '##..##', '##..##'],
  T: ['######', '######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'],
  S: ['.#####', '##....', '##....', '.####.', '....##', '....##', '....##', '#####.'],
  M: ['##...##', '###.###', '#######', '##.#.##', '##...##', '##...##', '##...##', '##...##'],
}

/** Amber face (light top, dark bottom), red drop shadow 1px down-right, 1px ink outline. */
function buildLogo(word: string, sparkle: 0 | 1): Grid {
  const gw = [...word].reduce((a, ch) => a + GLYPHS[ch][0].length + 1, 0) - 1
  const pad = 2 // outline + shadow room
  const g = new Grid(gw + pad * 2 + 1, 8 + pad * 2 + 1 + 3)
  const top = pad + 3 // room for the sparkle above
  const face = (y: number) => (y <= 1 ? 'y' : y <= 5 ? 'A' : 'a')
  // shadow pass first, then the face on top
  for (const pass of ['shadow', 'face'] as const) {
    let x0 = pad
    for (const ch of word) {
      const rows = GLYPHS[ch]
      rows.forEach((r, y) =>
        [...r].forEach((c, x) => {
          if (c !== '#') return
          if (pass === 'shadow') g.set(x0 + x + 1, top + y + 1, 'R')
          else g.set(x0 + x, top + y, face(y))
        }),
      )
      if (pass === 'face') g.set(x0 + (rows[0][0] === '#' ? 0 : 1), top, 'w') // tiny top-left highlight per letter
      x0 += rows[0].length + 1
    }
  }
  g.outline('k')
  // a 5px twinkle that hops between two letters
  const sx = sparkle ? g.w - 10 : 9
  g.dots('w', [[sx, 1], [sx - 1, 2], [sx, 2], [sx + 1, 2], [sx, 3]])
  g.dots('y', [[sx, 0], [sx - 2, 2], [sx + 2, 2]])
  return g
}

export const logoSprite: Sprite = toSprite(STD, buildLogo('OATOSAMA', 0), buildLogo('OATOSAMA', 1))
