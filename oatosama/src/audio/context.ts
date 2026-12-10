// The one shared AudioContext and its gain buses. Everything here is a safe no-op where the Web Audio API is
// missing (SSR, vitest/node, very old browsers): callers never need to check.
//
// Graph:  sfx voices -> sfxBus ─┐
//         music voices -> musicBus (volume × fade × duck) ─┴-> master (mute) -> destination
//
// Autoplay policy: the context is created (or resumed) only from inside a user gesture, see installAudioUnlock().

export interface AudioSettings {
  muted: boolean
  /** 0..1 */
  sfxVolume: number
  /** 0..1 */
  musicVolume: number
}

export const DEFAULT_AUDIO: AudioSettings = { muted: false, sfxVolume: 0.6, musicVolume: 0.3 }

/** Music gain while speech (TTS or the mic) is active. */
export const DUCK_LEVEL = 0.25

/** Counters for tests and the dev console (window.__oatoAudio): nothing here affects sound. */
export const audioStats = {
  /** Oscillator / buffer sources started. */
  voices: 0,
  /** sfx() calls that produced sound, by preset name. */
  sfx: {} as Record<string, number>,
  /** Music notes scheduled. */
  notes: 0,
  /** sfx() / music calls skipped because there was no running context, it was muted, or volume was 0. */
  skipped: 0,
}

type Ctor = typeof AudioContext

function ctor(): Ctor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/** The browser can play Web Audio at all. */
export const audioSupported = () => ctor() !== null

let ctx: AudioContext | null = null
let master: GainNode | null = null
let sfxBus: GainNode | null = null
let musicBus: GainNode | null = null
let settings: AudioSettings = { ...DEFAULT_AUDIO }
/** Music fade (route change, pause): 0..1. */
let fade = 0
const ducks = new Set<string>()
const listeners = new Set<() => void>()

/** The running context, or null if audio is unavailable / not yet unlocked by a gesture. */
export function getCtx(): AudioContext | null {
  return ctx
}

export function buses(): { sfx: GainNode; music: GainNode } | null {
  return ctx && sfxBus && musicBus ? { sfx: sfxBus, music: musicBus } : null
}

export function getSettings(): AudioSettings {
  return settings
}

/** Called whenever the context becomes usable (first unlock, resume) so music can start. */
export function onAudioReady(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

function ramp(p: AudioParam, v: number, tc = 0.05) {
  if (!ctx) return
  p.cancelScheduledValues(ctx.currentTime)
  p.setTargetAtTime(v, ctx.currentTime, tc)
}

function musicLevel() {
  // perceptual curve: slider 0.3 is quiet but audible
  const vol = clamp01(settings.musicVolume) ** 2
  return vol * fade * (ducks.size ? DUCK_LEVEL : 1)
}

function applyGains(tc = 0.05) {
  if (!ctx || !master || !sfxBus || !musicBus) return
  ramp(master.gain, settings.muted ? 0 : 1, 0.02)
  ramp(sfxBus.gain, clamp01(settings.sfxVolume) ** 2, 0.02)
  ramp(musicBus.gain, musicLevel(), tc)
}

/** Apply the learner's sound settings (from the store). */
export function setAudioSettings(next: Partial<AudioSettings>) {
  settings = {
    muted: next.muted ?? settings.muted,
    sfxVolume: clamp01(next.sfxVolume ?? settings.sfxVolume),
    musicVolume: clamp01(next.musicVolume ?? settings.musicVolume),
  }
  applyGains()
}

/** Music fade level, ramped with a time constant (seconds). */
export function setMusicFade(level: number, tc = 0.25) {
  fade = clamp01(level)
  applyGains(tc)
}

/** Lower the music while `reason` (tts / mic) is active. */
export function setDuck(reason: string, on: boolean) {
  const had = ducks.has(reason)
  if (on === had) return
  if (on) ducks.add(reason)
  else ducks.delete(reason)
  applyGains(0.12)
}

export const isDucked = () => ducks.size > 0

/** Effective audible sfx / music: false lets callers skip building nodes nobody would hear. */
export const sfxAudible = () => !!ctx && ctx.state === 'running' && !settings.muted && settings.sfxVolume > 0
export const musicAudible = () => !!ctx && !settings.muted && settings.musicVolume > 0

/**
 * Create (first call) or resume the context. Must run inside a user gesture to satisfy autoplay policies;
 * outside one the browser keeps it suspended, which is harmless.
 */
export function unlockAudio(): AudioContext | null {
  const C = ctor()
  if (!C) return null
  if (!ctx) {
    try {
      ctx = new C()
    } catch {
      return null
    }
    master = ctx.createGain()
    sfxBus = ctx.createGain()
    musicBus = ctx.createGain()
    master.gain.value = settings.muted ? 0 : 1
    sfxBus.gain.value = clamp01(settings.sfxVolume) ** 2
    musicBus.gain.value = 0
    sfxBus.connect(master)
    musicBus.connect(master)
    master.connect(ctx.destination)
    applyGains()
  }
  if (ctx.state === 'suspended' && !hidden()) {
    void ctx.resume().then(notify, () => undefined)
  } else notify()
  return ctx
}

function notify() {
  for (const fn of listeners) fn()
}

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

let installed = false
/**
 * One-time global listeners: the first pointer / key gesture unlocks audio, and the context is suspended while
 * the tab is hidden (music pauses, no stray sfx) and resumed when it is shown again.
 */
export function installAudioUnlock() {
  if (installed || typeof window === 'undefined' || !audioSupported()) return
  installed = true
  const gesture = () => unlockAudio()
  // capture phase: runs before any React handler that might want to play a sound for the same gesture
  for (const ev of ['pointerdown', 'keydown', 'touchstart'] as const) window.addEventListener(ev, gesture, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (hidden()) void ctx.suspend().catch(() => undefined)
    else void ctx.resume().then(notify, () => undefined)
  })
  if (import.meta.env?.DEV) (window as unknown as { __oatoAudio: unknown }).__oatoAudio = { stats: audioStats, ctx: () => ctx, settings: () => settings, ducked: isDucked }
}

/** Test helper: forget the context (vitest only). */
export function __resetAudioForTests() {
  ctx = null
  master = sfxBus = musicBus = null
  settings = { ...DEFAULT_AUDIO }
  fade = 0
  ducks.clear()
  audioStats.voices = audioStats.notes = audioStats.skipped = 0
  audioStats.sfx = {}
}
