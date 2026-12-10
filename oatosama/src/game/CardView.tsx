import type { Card } from '../types'
import { maskAnswer } from './engine'

const KIND_ICON: Record<Card['kind'], string> = { attack: '⚔️', guard: '🛡️', combo: '🔗', skill: '✨' }
const KIND_LABEL: Record<Card['kind'], string> = { attack: 'Attack', guard: 'Guard', combo: 'Combo', skill: 'Skill +draw' }

interface Props {
  card: Card
  hotkey?: number
  disabled?: boolean
  selected?: boolean
  highlight?: boolean
  badge?: string
  onClick?: () => void
  /** Tags already revealed against this enemy: only these are printed on the face. */
  revealedTags?: string[]
}

/**
 * A sealed spell card. The face shows what the spell DOES (its meaning, with the answer blanked out),
 * never its name or its tags: you must know which Japanese form / which technique it is to cast it,
 * and you must know what fits the enemy to pick it. Tags appear only after they lit against an enemy.
 */
export default function CardView({ card, hotkey, disabled, selected, highlight, badge, onClick, revealedTags = [] }: Props) {
  const gloss = maskAnswer(card, card.meaning)
  const lit = card.tags.filter((t) => revealedTags.includes(t))
  return (
    <button
      type="button"
      className={`gcard kind-${card.kind}${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}${highlight ? ' hint' : ''}`}
      onClick={onClick}
      aria-disabled={disabled}
      aria-label={`${KIND_LABEL[card.kind]} spell, cost ${card.cost}, power ${card.power}: ${gloss}`}
    >
      <span className="gcard-cost" title="Energy cost">{card.cost}</span>
      {hotkey !== undefined && <span className="gcard-key">{hotkey}</span>}
      {badge && <span className="gcard-badge">{badge}</span>}
      <span className="gcard-kind">
        {KIND_ICON[card.kind]} {KIND_LABEL[card.kind]}
      </span>
      <span className="gcard-seal" aria-hidden>
        {card.course === 'ja' ? '言' : '✦'}
      </span>
      <span className="gcard-gloss">{gloss}</span>
      <span className="gcard-power">
        {card.kind === 'guard' ? '🛡' : '⚔'} {card.power}
      </span>
      {lit.length > 0 && (
        <span className="gcard-tags">
          {lit.slice(0, 2).map((t) => (
            <span key={t} className="tag lit">
              {t}
            </span>
          ))}
        </span>
      )}
    </button>
  )
}
