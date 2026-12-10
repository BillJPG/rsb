// Shared contract for every module. Change only with care: game, content, tutor and graph all import this.

export type CourseId = 'ja' | 'ai'
export type JlptLevel = 'N3' | 'N2'

/** Source for a rule that decides an outcome (Game-Anything product rule 2). */
export interface RuleSource {
  text: string // the rule in one plain sentence
  source: string // where it comes from: book/site + section
}

export type CardKind = 'attack' | 'guard' | 'combo' | 'skill'

export interface Card {
  id: string // unique, kebab-case, prefixed with course: 'ja-...' / 'ai-...'
  course: CourseId
  level?: JlptLevel // ja only
  kind: CardKind
  /** ja only: whether the card is a grammar pattern or a vocabulary word (drives the sentence combo). */
  role?: 'grammar' | 'vocab'
  name: string // what is shown on the card face (e.g. 〜わけにはいかない, or "Dropout")
  /** Inputs accepted when the player casts the card by typing or speaking. Normalised compare (trim, lowercase, kana-insensitive where possible). */
  answers: string[]
  reading?: string // hiragana reading (ja)
  meaning: string // short English meaning / what it does
  example?: string // example sentence or usage
  cost: number // energy cost, 0..3
  power: number // base damage or block
  /** Tags the game matches against enemy weakTo / resist. This is where knowledge decides outcomes. */
  tags: string[]
  rule: RuleSource
}

export interface EnemyIntent {
  kind: 'attack' | 'guard' | 'buff'
  value: number
  /** Tag the player must counter this turn for a bonus (optional). */
  demand?: string
  label: string // shown above the enemy, e.g. "Polite request incoming: answer in keigo"
}

export interface Enemy {
  id: string
  course: CourseId
  level?: JlptLevel
  name: string
  hp: number
  weakTo: string[] // card tags that deal x2
  resist: string[] // card tags that deal x0.5
  intents: EnemyIntent[] // cycled in order
  rule: RuleSource // why the weakness is true in the domain
  boss?: boolean
  /** Optional one-line hint shown when the player asks for help (does not reveal exact tags). */
  hint?: string
  art: string // a short emoji or code-art key, e.g. '🦊'
}

export interface Deck {
  course: CourseId
  title: string
  cards: Card[]
  enemies: Enemy[]
}

/** Per-card learning stats, written by the game, read by tutor + graph. */
export interface CardStat {
  cardId: string
  seen: number
  correct: number
  wrong: number
  lastSeen: number // epoch ms
}

export type NodeKind = 'card' | 'note' | 'video' | 'mindmap'

export interface KnowledgeNode {
  id: string
  title: string
  kind: NodeKind
  course?: CourseId
  body: string // markdown; [[Title]] wikilinks create links
  links: string[] // node ids (explicit edges, in addition to wikilinks)
  videoUrl?: string // YouTube / any embeddable url
  cardId?: string // when kind === 'card'
  createdAt: number
  updatedAt: number
}

export interface RunSummary {
  course: CourseId
  won: boolean
  floor: number
  at: number
  weakCards: string[] // card ids the player failed to cast this run
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Response of POST /api/chat. offline=true: no OPENROUTER_API_KEY on the server, reply is a canned demo line. */
export interface ChatResponse {
  reply: string
  model: string
  offline: boolean
}
