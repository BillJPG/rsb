// Sound for OATOSAMA: everything is synthesized at runtime with the Web Audio API (no audio files).
import { useEffect } from 'react'
import { setDuck } from './context'
import { lastActionSfx, sfx } from './sfx'
import { setMusicPaused, startMusic, stopMusic, type MusicVariant, type TrackId } from './music'

export { sfx, SFX_NAMES, type SfxName, type SfxOpts } from './sfx'
export { startMusic, stopMusic, setMusicPaused, trackForCourse, TRACKS, type TrackId, type MusicVariant } from './music'
export {
  audioStats,
  audioSupported,
  DEFAULT_AUDIO,
  DUCK_LEVEL,
  installAudioUnlock,
  isDucked,
  setAudioSettings,
  setDuck,
  unlockAudio,
  type AudioSettings,
} from './context'

/** Play `track` while mounted (null = silence); fades out on unmount / route change. */
export function useMusic(track: TrackId | null, opts: { variant?: MusicVariant; paused?: boolean } = {}) {
  const variant = opts.variant ?? 'battle'
  useEffect(() => {
    if (track) startMusic(track, variant)
    else stopMusic()
  }, [track, variant])
  useEffect(() => () => stopMusic(), [])
  useEffect(() => {
    setMusicPaused(!!opts.paused)
    return () => setMusicPaused(false)
  }, [opts.paused])
}

/** Duck the music while `active` (TTS speaking, mic listening). */
export function useDuck(reason: string, active: boolean) {
  useEffect(() => {
    setDuck(reason, active)
    return () => setDuck(reason, false)
  }, [reason, active])
}

const UI_SELECTOR = 'button, .px-btn, [role="button"], .px-navlink, summary'
const HOVER_SELECTOR = '.gcard:not(.disabled), .px-btn:not(:disabled), button.px-btn:not(:disabled)'

let uiInstalled = false
/**
 * Generic UI feedback without touching every button: a soft click for any button press and a faint tick when
 * the mouse moves onto a card or pixel button. A click whose handler already played its own sound (card select,
 * end turn, ...) stays silent so sounds never stack.
 */
export function installUiSounds() {
  if (uiInstalled || typeof document === 'undefined') return
  uiInstalled = true
  document.addEventListener('click', (e) => {
    const el = (e.target as Element | null)?.closest?.(UI_SELECTOR)
    if (!el || (el as HTMLButtonElement).disabled || el.closest('[data-sfx="off"]')) return
    if (performance.now() - lastActionSfx() < 80) return
    sfx('click')
  })
  let lastHover: Element | null = null
  let lastAt = 0
  document.addEventListener('pointerover', (e) => {
    if ((e as PointerEvent).pointerType !== 'mouse') return
    const el = (e.target as Element | null)?.closest?.(HOVER_SELECTOR) ?? null
    if (el === lastHover) return
    lastHover = el
    const now = performance.now()
    if (!el || now - lastAt < 70) return
    lastAt = now
    sfx('hover')
  })
}
