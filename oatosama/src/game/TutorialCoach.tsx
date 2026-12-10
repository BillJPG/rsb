// Oato-sensei's lines during the scripted tutorial fight. GamePage owns the state and the gating;
// this only decides what the coach says, what it spotlights and which buttons the dialog has.
import { Link } from 'react-router-dom'
import type { CourseId } from '../types'
import { CoachLayer, rich } from '../coach/Coach'
import { cardOf, masteredCards, type Content, type GameState } from './engine'
import { fillStepText, tutorialLevelNote, type TutorialStep } from './tutorial'

interface Props {
  course: CourseId
  game: GameState
  content: Content
  tut: { fizzled: boolean; confirmSkip: boolean; xp: number }
  step: TutorialStep
  index: number
  total: number
  /** Card id whose cast window is open, if any. */
  selectedCardId: string | null
  onNext: () => void
  onAskSkip: (open: boolean) => void
  onSkip: () => void
  onReplay: () => void
  onStartRun: () => void
  /** The learner's JLPT level: the practice fight always uses N3 basics, so an N2 learner is told so up front. */
  level?: 'N3' | 'N2'
}

export default function TutorialCoach({ course, game, content, tut, step, index, total, selectedCardId, onNext, onAskSkip, onSkip, onReplay, onStartRun, level }: Props) {
  const primary = `px-btn px-btn--sm${course === 'ai' ? ' px-btn--teal' : ''}`
  const progress = `${Math.min(index + 1, total)} / ${total}`
  const skip = (
    <button type="button" className="px-btn px-btn--ghost px-btn--sm coach-skip" onClick={() => onAskSkip(true)}>
      Skip tutorial
    </button>
  )
  const yourMove = <p className="coach-wait">▸ Your move.</p>

  if (tut.confirmSkip) {
    return (
      <CoachLayer
        targets={[]}
        course={course}
        title="Skip the tutorial?"
        stepKey="confirm-skip"
        actions={
          <>
            <button type="button" className={primary} data-coach-primary onClick={() => onAskSkip(false)}>
              Keep practising
            </button>
            <button type="button" className="px-btn px-btn--ghost px-btn--sm" onClick={onSkip}>
              Skip tutorial
            </button>
          </>
        }
      >
        <p>{rich('No problem. You can replay it any time: press **How to play** on the Play screen.')}</p>
      </CoachLayer>
    )
  }

  if (step.kind === 'info') {
    return (
      <CoachLayer
        targets={step.targets}
        course={course}
        title={step.title}
        progress={progress}
        stepKey={step.id}
        actions={
          <>
            <button type="button" className={primary} data-coach-primary onClick={onNext}>
              Next ▸
            </button>
            {skip}
          </>
        }
      >
        <p>{rich(step.text)}</p>
        {index === 0 && tutorialLevelNote(course, level) && <p className="coach-note">{tutorialLevelNote(course, level)}</p>}
      </CoachLayer>
    )
  }

  if (step.kind === 'play') {
    const card = cardOf(content, step.cardId)
    const casting = selectedCardId === step.cardId
    const idx = game.hand.findIndex((h) => h.cardId === step.cardId)
    const text = casting ? step.cast : tut.fizzled ? step.fizzle : step.pick
    return (
      <CoachLayer
        targets={casting ? ['castbar'] : [`card-${step.cardId}`]}
        course={course}
        title={tut.fizzled && !casting ? 'Fizzled… try again' : step.title}
        progress={progress}
        stepKey={`${step.id}-${casting ? 'cast' : 'pick'}-${tut.fizzled ? 'f' : ''}`}
        focus={casting ? 'none' : 'dialog'}
        actions={skip}
      >
        <p>{rich(fillStepText(text, card, idx >= 0 ? idx + 1 : undefined))}</p>
        {yourMove}
      </CoachLayer>
    )
  }

  if (step.kind === 'wrap') {
    const landed = Object.entries(game.casts)
      .filter(([, v]) => v.correct > 0)
      .map(([id]) => cardOf(content, id).name)
    const twice = masteredCards(game).map((id) => cardOf(content, id).name)
    return (
      <CoachLayer
        targets={[]}
        course={course}
        title={step.title}
        stepKey="wrap"
        className="coach--wrap"
        actions={
          <>
            <button type="button" className={`px-btn${course === 'ai' ? ' px-btn--teal' : ''}`} data-coach-primary onClick={onStartRun}>
              Start real run
            </button>
            <button type="button" className="px-btn px-btn--ghost" onClick={onReplay}>
              Replay tutorial
            </button>
          </>
        }
      >
        <p>
          {tut.xp > 0 ? <b>+{tut.xp} XP. </b> : null}You cast{' '}
          <span lang={course === 'ja' ? 'ja' : undefined}>{landed.join(', ')}</span>. Well done!
        </p>
        <ul>
          <li>A real run is 3 floors: four fights, then a boss. Each win adds a spell to your deck.</li>
          <li>
            Land the same spell twice in a run and it becomes a node in your <Link to="/graph">Knowledge Map</Link>
            {twice.length ? (
              <>
                {' '}
                (like <b lang={course === 'ja' ? 'ja' : undefined}>{twice.join(', ')}</b> just now)
              </>
            ) : null}
            .
          </li>
          <li>
            Spells you miss go to <Link to={`/tutor/${course}`}>AI Class</Link>, where I review them with you.
          </li>
        </ul>
      </CoachLayer>
    )
  }

  // end-turn / hint / reward: wait for that one action
  return (
    <CoachLayer targets={step.targets} course={course} title={step.title} progress={progress} stepKey={step.id} focus="dialog" actions={skip}>
      <p>{rich(step.text)}</p>
      {yourMove}
    </CoachLayer>
  )
}
