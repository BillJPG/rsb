// Practice-yard enemies for the Play tutorial (our own designs), keyed by Enemy.id.
// 練習かかし: a paper scarecrow on a wooden cross under a straw hat. The AI course's Toy Dataset Slime
// reuses the course's NaN-slime fallback (it is literally a tiny slime of data).
import { Grid, toSprite } from '../build'
import { R, STD } from '../chars'
import type { Sprite } from '../pixel'
import { aiFallbackEnemy } from './common'

function buildKakashi(f: 0 | 1): Grid {
  const g = new Grid(32, 32)
  const x = f // frame 2 sways 1px to the right
  // wooden pole + stake
  g.rect(15 + x, 15, 2, 15, 'O').vline(16 + x, 15, 29, 'o')
  g.rect(12, 29, 8, 2, 'o').hline(12, 19, 29, 'O')
  // cross bar (arms)
  g.rect(3 + x, 13, 26, 2, 'O').hline(3 + x, 28 + x, 14, 'o')
  // straw tufts at the hands
  for (const sx of [1 + x, 29 + x]) g.dots('y', [[sx, 12], [sx + 1, 12], [sx, 15], [sx + 1, 15]]).dots('A', [[sx, 13], [sx, 14], [sx + 1, 13], [sx + 1, 14]])
  // paper robe with sleeves
  g.rect(5 + x, 12, 22, 4, 'p').hline(5 + x, 26 + x, 15, 'f').hline(5 + x, 26 + x, 12, 'w')
  g.rect(10 + x, 12, 12, 11, 'p').vline(10 + x, 12, 22, 'w').vline(21 + x, 13, 22, 'f').hline(10 + x, 21 + x, 22, 'f')
  g.hline(10 + x, 21 + x, 18, 'j') // obi sash
  // red practice seal on the chest
  g.rect(12 + x, 15, 3, 2, 'R').set(12 + x, 15, 'e')
  // head: a paper ball with a へのへのもへじ-style face
  g.ball(16 + x, 8.5, 5, 4.5, R.paper)
  if (f === 0) g.dots('k', [[13 + x, 8], [14 + x, 7], [18 + x, 7], [19 + x, 8]])
  else g.dots('k', [[13 + x, 8], [14 + x, 8], [18 + x, 8], [19 + x, 8]])
  g.dots('k', [[16 + x, 9], [15 + x, 11], [16 + x, 11], [17 + x, 11]])
  g.dots('e', [[12 + x, 10], [20 + x, 10]])
  // straw hat (sugegasa)
  g.hline(14 + x, 17 + x, 1, 'y').hline(12 + x, 19 + x, 2, 'A').hline(10 + x, 21 + x, 3, 'A').hline(8 + x, 23 + x, 4, 'a')
  g.dots('y', [[13 + x, 2], [11 + x, 3]])
  g.outline('k')
  return g
}

export const tutorialSprites: Record<string, Sprite> = {
  'ja-tutorial-kakashi': toSprite(STD, buildKakashi(0), buildKakashi(1)),
  'ai-tutorial-toy-slime': aiFallbackEnemy,
}
