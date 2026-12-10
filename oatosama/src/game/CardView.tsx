import type { CSSProperties } from 'react'
import { PixelCard } from '../art'
import type { Card } from '../types'
import { maskAnswer } from './engine'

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
  /** 'hand' = compact face for the battle hand; 'full' = the whole card (reward pick). */
  size?: 'hand' | 'full'
  style?: CSSProperties
  /** data-tutorial name, so the coach can spotlight this card. */
  tutorialId?: string
}

/** Stable small seed per card id, so each card's portrait scene differs a little. */
function seedOf(id: string): number {
  let h = 7
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return (Math.abs(h) % 97) + 1
}

/**
 * A sealed spell card, drawn as a pixel trading card. The face shows what the spell DOES (its meaning,
 * with the answer blanked out), never its name or its tags: you must know which Japanese form / which
 * technique it is to cast it, and you must know what fits the enemy to pick it. Tags appear only after
 * they lit against an enemy.
 */
export default function CardView({ card, hotkey, disabled, selected, highlight, badge, onClick, revealedTags = [], size = 'hand', style, tutorialId }: Props) {
  const gloss = maskAnswer(card, card.meaning)
  const lit = card.tags.filter((t) => revealedTags.includes(t))
  const state = disabled ? 'disabled' : selected ? 'selected' : highlight ? 'lit' : 'normal'
  return (
    <button
      type="button"
      className={`gcard gcard--${size} kind-${card.kind}${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}${highlight ? ' hint' : ''}`}
      onClick={onClick}
      aria-disabled={disabled}
      aria-pressed={selected}
      aria-label={`${KIND_LABEL[card.kind]} spell, cost ${card.cost}, power ${card.power}: ${gloss}`}
      title={size === 'full' ? gloss : undefined}
      style={style}
      data-tutorial={tutorialId}
    >
      <PixelCard cost={card.cost} title={gloss} kind={card.kind} power={card.power} course={card.course} state={state} seed={seedOf(card.id)}>
        {(lit.length > 0 || hotkey !== undefined) && (
          <span className="gcard-foot">
            <span className="gcard-tags">
              {lit.slice(0, 2).map((t) => (
                <span key={t} className="gcard-tag">
                  {t}
                </span>
              ))}
            </span>
            {hotkey !== undefined && <kbd className="gcard-key">{hotkey}</kbd>}
          </span>
        )}
      </PixelCard>
      {size === 'hand' && (
        <span className="gcard-tip" aria-hidden>
          {gloss}
        </span>
      )}
      {badge && <span className={`gcard-badge px-badge${badge === 'Counter' ? ' px-badge--teal' : ''}`}>{badge}</span>}
    </button>
  )
}
