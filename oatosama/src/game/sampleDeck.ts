// Fallback decks, used ONLY when the real deck from ../content has < 5 cards or no enemies.
// Lets the game run while the content modules are being written.
import type { Card, CardKind, CourseId, Deck, Enemy, JlptLevel, RuleSource } from '../types'

const rule = (text: string, source: string): RuleSource => ({ text, source })

function jc(
  id: string,
  kind: CardKind,
  name: string,
  reading: string,
  meaning: string,
  tags: string[],
  cost: number,
  power: number,
  level: JlptLevel = 'N3',
  answers: string[] = [reading, name],
): Card {
  return {
    id: 'ja-' + id,
    course: 'ja',
    level,
    kind,
    name,
    reading,
    answers,
    meaning,
    cost,
    power,
    tags,
    rule: rule(`${name} (${reading}) — ${meaning}`, 'Sample deck (placeholder)'),
  }
}

const jaCards: Card[] = [
  jc('v-keigo', 'attack', '敬語', 'けいご', 'honorific language', ['vocab', 'keigo'], 1, 6),
  jc('v-yakusoku', 'attack', '約束', 'やくそく', 'promise', ['vocab', 'daily'], 1, 5),
  jc('v-shoukai', 'attack', '紹介', 'しょうかい', 'introduction', ['vocab', 'keigo'], 1, 5),
  jc('v-kanjou', 'attack', '勘定', 'かんじょう', 'the bill / check', ['vocab', 'shopping'], 1, 6),
  jc('v-nedan', 'attack', '値段', 'ねだん', 'price', ['vocab', 'shopping'], 1, 5),
  jc('v-tetsudau', 'attack', '手伝う', 'てつだう', 'to help', ['vocab', 'daily'], 1, 5),
  jc('g-wakeniwa', 'combo', '〜わけにはいかない', 'わけにはいかない', 'cannot (for social reasons)', ['grammar', 'obligation'], 1, 6),
  jc('g-youni', 'combo', '〜ようにする', 'ようにする', 'make an effort to', ['grammar', 'habit'], 1, 5),
  jc('g-sasete', 'combo', '〜させていただく', 'させていただく', 'humbly do (with permission)', ['grammar', 'keigo'], 2, 9),
  jc('g-bakari', 'combo', '〜たばかり', 'たばかり', 'just did', ['grammar', 'time'], 1, 5),
  jc('s-sumimasen', 'guard', 'すみません', 'すみません', 'excuse me / sorry', ['apology', 'keigo'], 1, 6, 'N3', ['すみません']),
  jc('s-osoreirimasu', 'guard', '恐れ入ります', 'おそれいります', 'I am much obliged (formal)', ['apology', 'keigo'], 1, 8, 'N2'),
  jc('k-ikaga', 'skill', 'いかがですか', 'いかがですか', 'how about it? (polite)', ['keigo', 'shopping'], 0, 3, 'N3', ['いかがですか', 'いかが']),
  jc('g-nimokakawarazu', 'combo', '〜にもかかわらず', 'にもかかわらず', 'despite', ['grammar', 'contrast'], 1, 7, 'N2'),
  jc('v-koushou', 'attack', '交渉', 'こうしょう', 'negotiation', ['vocab', 'shopping'], 2, 9, 'N2'),
]

const jaEnemies: Enemy[] = [
  {
    id: 'ja-enemy-haggler',
    course: 'ja',
    name: 'Haggling Tanuki',
    art: '🦝',
    hp: 30,
    weakTo: ['shopping'],
    resist: ['apology'],
    intents: [
      { kind: 'attack', value: 6, label: '"Too expensive! Name a better price!"', demand: 'shopping' },
      { kind: 'guard', value: 5, label: 'Hides behind the lantern stall' },
      { kind: 'attack', value: 8, label: 'Counts coins loudly', demand: 'vocab' },
    ],
    rule: rule('Market talk is about prices and the bill; apologies do not move a haggler.', 'Sample deck (placeholder)'),
  },
  {
    id: 'ja-enemy-elder',
    course: 'ja',
    name: 'Stern Shop Elder',
    art: '👴',
    hp: 34,
    weakTo: ['keigo'],
    resist: ['daily'],
    intents: [
      { kind: 'attack', value: 7, label: 'Polite request incoming: answer in keigo', demand: 'keigo' },
      { kind: 'buff', value: 3, label: 'Frowns at casual speech' },
      { kind: 'attack', value: 8, label: '"Young people these days…"', demand: 'apology' },
    ],
    rule: rule('Speaking to an elder or a customer calls for 敬語 (honorific/humble forms).', 'Sample deck (placeholder)'),
  },
  {
    id: 'ja-enemy-kitsune',
    course: 'ja',
    name: 'Late Kitsune',
    art: '🦊',
    hp: 32,
    weakTo: ['grammar', 'obligation'],
    resist: ['shopping'],
    intents: [
      { kind: 'attack', value: 7, label: '"I just arrived… I think?"', demand: 'time' },
      { kind: 'guard', value: 6, label: 'Excuses pile up', demand: 'obligation' },
      { kind: 'attack', value: 8, label: 'Breaks the promise again' },
    ],
    rule: rule('Sentence patterns like 〜わけにはいかない express obligation the kitsune cannot dodge.', 'Sample deck (placeholder)'),
  },
  {
    id: 'ja-boss-lantern',
    course: 'ja',
    name: 'Lantern Oni',
    art: '👹',
    hp: 90,
    boss: true,
    weakTo: ['keigo', 'grammar'],
    resist: ['daily'],
    intents: [
      { kind: 'attack', value: 10, label: 'Demands a formal apology', demand: 'apology' },
      { kind: 'guard', value: 8, label: 'Lanterns flare up' },
      { kind: 'buff', value: 4, label: 'The festival drums grow louder' },
      { kind: 'attack', value: 12, label: 'Asks you to introduce yourself — politely', demand: 'keigo' },
    ],
    rule: rule('The oni only respects complete, polite sentences.', 'Sample deck (placeholder)'),
  },
]

function ac(id: string, kind: CardKind, name: string, answers: string[], meaning: string, tags: string[], cost: number, power: number): Card {
  return { id: 'ai-' + id, course: 'ai', kind, name, answers, meaning, cost, power, tags, rule: rule(meaning, 'Sample deck (placeholder)') }
}

const aiCards: Card[] = [
  ac('s-astar', 'attack', 'A* Search', ['a star', 'astar', 'a*'], 'Best-first search with an admissible heuristic', ['informed-search'], 1, 6),
  ac('s-bfs', 'attack', 'Breadth-First Search', ['bfs', 'breadth first search'], 'Expand shallowest first', ['uninformed-search'], 1, 5),
  ac('s-dropout', 'attack', 'Dropout', ['dropout'], 'Randomly drop units while training', ['regularization'], 1, 6),
  ac('s-earlystop', 'attack', 'Early Stopping', ['early stopping'], 'Stop at best validation loss', ['regularization', 'early-stopping'], 1, 5),
  ac('s-momentum', 'attack', 'Momentum', ['momentum'], 'Carry velocity through plateaus', ['optimization', 'momentum'], 1, 6),
  ac('s-split', 'guard', 'Train/Test Split', ['train test split', 'holdout'], 'Keep test data unseen', ['train-test-split'], 1, 6),
  ac('s-cv', 'guard', 'Cross-Validation', ['cross validation', 'k fold'], 'Rotate held-out folds', ['cross-validation'], 1, 7),
  ac('s-relu', 'combo', 'ReLU', ['relu'], 'Non-saturating activation', ['relu'], 1, 6),
  ac('s-resnet', 'combo', 'Residual Connection', ['residual', 'skip connection'], 'Identity shortcut paths', ['residual'], 2, 9),
  ac('s-shap', 'skill', 'SHAP Values', ['shap'], 'Feature attribution', ['feature-attribution', 'interpretability'], 1, 4),
]

const aiEnemies: Enemy[] = [
  {
    id: 'ai-enemy-sample-overfit',
    course: 'ai',
    name: 'Overfit Slime',
    art: '🟢',
    hp: 32,
    weakTo: ['regularization'],
    resist: [],
    intents: [
      { kind: 'attack', value: 7, label: 'Validation loss climbs', demand: 'early-stopping' },
      { kind: 'guard', value: 5, label: 'Memorises the noise' },
    ],
    rule: rule('Regularisation shrinks the train/test gap.', 'Sample deck (placeholder)'),
  },
  {
    id: 'ai-enemy-sample-maze',
    course: 'ai',
    name: 'Maze Golem',
    art: '🗿',
    hp: 30,
    weakTo: ['informed-search'],
    resist: ['uninformed-search'],
    intents: [
      { kind: 'attack', value: 7, label: 'Frontier explodes', demand: 'informed-search' },
      { kind: 'guard', value: 5, label: 'Walls shift' },
    ],
    rule: rule('A good heuristic prunes the search tree.', 'Sample deck (placeholder)'),
  },
  {
    id: 'ai-boss-sample-blackbox',
    course: 'ai',
    name: 'The Black Box',
    art: '⬛',
    hp: 90,
    boss: true,
    weakTo: ['interpretability', 'feature-attribution'],
    resist: [],
    intents: [
      { kind: 'guard', value: 8, label: '"Loan denied." No reason given.', demand: 'feature-attribution' },
      { kind: 'attack', value: 11, label: 'Shortcut features everywhere', demand: 'interpretability' },
    ],
    rule: rule('Attribution methods expose why a prediction was made.', 'Sample deck (placeholder)'),
  },
]

export const sampleDecks: Record<CourseId, Deck> = {
  ja: { course: 'ja', title: 'Lantern Night Market (sample)', cards: jaCards, enemies: jaEnemies },
  ai: { course: 'ai', title: 'Gradient Depths (sample)', cards: aiCards, enemies: aiEnemies },
}
