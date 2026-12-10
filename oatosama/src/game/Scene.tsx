import { PixelBackdrop } from '../art'
import type { CourseId } from '../types'

/**
 * Painted pixel backdrop behind the play screen: ja = lantern night market, ai = server dungeon.
 * 'battle' for fights, 'menu' for the ready screen. Fills the positioned .game box at an integer scale.
 */
export default function Scene({ course, variant = 'battle' }: { course: CourseId; variant?: 'battle' | 'menu' }) {
  return (
    <div className={`scene scene-${course}`} aria-hidden>
      <PixelBackdrop course={course} variant={variant} seed={course === 'ja' ? 3 : 7} />
      <div className="scene-shade" />
    </div>
  )
}
