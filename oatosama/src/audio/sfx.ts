// Sound effect presets (sfxr-style: short pulse / triangle blips, pitch slides and filtered noise).
// Volumes are balanced against each other here; the SFX slider scales them all.

import { audioStats, buses, getCtx, sfxAudible } from './context'
import { hz, noise, tone } from './synth'

export type SfxName =
  | 'click'
  | 'hover'
  | 'select'
  | 'open'
  | 'close'
  | 'cast'
  | 'fizzle'
  | 'hit'
  | 'guard'
  | 'enemyAttack'
  | 'enemyGuard'
  | 'enemyBuff'
  | 'blocked'
  | 'enemyDefeated'
  | 'playerDefeated'
  | 'reward'
  | 'victory'
  | 'nextEnemy'
  | 'combo'
  | 'hint'
  | 'endTurn'
  | 'blip'
  | 'rfCorrect'
  | 'rfWrong'
  | 'rfEnd'
  | 'node'
  | 'toggle'

export interface SfxOpts {
  /** Hit / guard landed on a weakness (×2). */
  weak?: boolean
  /** Hit / guard was resisted. */
  resist?: boolean
  /** Quick-cast crit. */
  crit?: boolean
  /** Seconds from now (to sequence several events from one action). */
  delay?: number
  /** Rapid Fire streak, raises the pitch a little. */
  streak?: number
}

type Preset = (c: AudioContext, out: AudioNode, t: number, o: SfxOpts) => void

/** Quick arpeggio helper. */
function arp(c: AudioContext, out: AudioNode, t: number, notes: string[], step: number, wave: 'pulse12' | 'pulse25' | 'square' | 'triangle', vol: number, last = step) {
  notes.forEach((n, i) => tone(c, out, { wave, freq: hz(n), at: t + i * step, dur: i === notes.length - 1 ? last : step * 0.9, vol, s: 0.6, r: 0.05 }))
}

const PRESETS: Record<SfxName, Preset> = {
  // ---------------------------------------------------------------- UI
  click: (c, o, t) => tone(c, o, { wave: 'pulse25', freq: 1046, to: 1318, slide: 0.03, at: t, dur: 0.03, vol: 0.07, r: 0.03, lp: 5000 }),
  hover: (c, o, t) => tone(c, o, { wave: 'triangle', freq: 1568, at: t, dur: 0.018, vol: 0.05, r: 0.02 }),
  toggle: (c, o, t) => arp(c, o, t, ['G5', 'D6'], 0.045, 'pulse25', 0.07),
  select: (c, o, t) => {
    tone(c, o, { wave: 'pulse25', freq: hz('E5'), at: t, dur: 0.04, vol: 0.08, r: 0.03, lp: 6000 })
    tone(c, o, { wave: 'pulse25', freq: hz('B5'), at: t + 0.04, dur: 0.05, vol: 0.08, r: 0.05, lp: 6000 })
  },
  open: (c, o, t) => arp(c, o, t, ['C5', 'G5', 'C6'], 0.04, 'triangle', 0.12, 0.08),
  close: (c, o, t) => arp(c, o, t, ['C6', 'G5', 'C5'], 0.035, 'triangle', 0.1, 0.06),

  // ---------------------------------------------------------------- game
  cast: (c, o, t) => {
    // spell release: bright rising sparkle
    arp(c, o, t, ['C6', 'E6', 'G6'], 0.03, 'pulse12', 0.06, 0.06)
    noise(c, o, { at: t, dur: 0.08, vol: 0.05, filter: 'highpass', freq: 5000, r: 0.08 })
  },
  fizzle: (c, o, t) => {
    // a sad "pfff": falling soft square + dull puff
    tone(c, o, { wave: 'square', freq: 392, to: 130, at: t, dur: 0.26, vol: 0.07, s: 0.5, r: 0.1, lp: 1400 })
    noise(c, o, { at: t + 0.02, dur: 0.18, vol: 0.06, filter: 'lowpass', freq: 1200, to: 300, r: 0.1 })
  },
  hit: (c, o, t, x) => {
    if (x.resist) {
      // dull thud: low, muffled
      tone(c, o, { wave: 'triangle', freq: 150, to: 70, at: t, dur: 0.12, vol: 0.2, s: 0.4, r: 0.08 })
      noise(c, o, { at: t, dur: 0.06, vol: 0.09, filter: 'lowpass', freq: 600, r: 0.05 })
    } else if (x.weak) {
      // ×2: bigger, brighter, with a ringing accent
      noise(c, o, { at: t, dur: 0.12, vol: 0.16, filter: 'bandpass', freq: 3000, to: 600, q: 0.7, r: 0.1 })
      tone(c, o, { wave: 'square', freq: 330, to: 82, at: t, dur: 0.14, vol: 0.12, s: 0.5, r: 0.08, lp: 3500 })
      arp(c, o, t + 0.06, ['E6', 'B6'], 0.05, 'pulse25', 0.07, 0.12)
    } else {
      noise(c, o, { at: t, dur: 0.07, vol: 0.13, filter: 'bandpass', freq: 1800, to: 500, q: 0.8, r: 0.06 })
      tone(c, o, { wave: 'square', freq: 220, to: 70, at: t, dur: 0.09, vol: 0.09, s: 0.5, r: 0.05, lp: 2500 })
    }
    if (x.crit) tone(c, o, { wave: 'pulse12', freq: hz('G6'), to: hz('C7'), slide: 0.05, at: t + 0.03, dur: 0.1, vol: 0.06, r: 0.1 })
  },
  guard: (c, o, t, x) => {
    // shield up: metallic two-tone clank
    noise(c, o, { at: t, dur: 0.03, vol: 0.06, filter: 'highpass', freq: 4000, r: 0.04 })
    tone(c, o, { wave: 'triangle', freq: hz(x.weak ? 'G5' : 'E5'), at: t, dur: 0.06, vol: 0.14, r: 0.08 })
    tone(c, o, { wave: 'pulse25', freq: hz(x.weak ? 'D6' : 'B5'), at: t + 0.05, dur: 0.08, vol: 0.06, r: 0.12, lp: 5000 })
  },
  enemyAttack: (c, o, t) => {
    // the enemy hits you: low crunch
    noise(c, o, { at: t, dur: 0.14, vol: 0.16, filter: 'lowpass', freq: 2200, to: 250, r: 0.08 })
    tone(c, o, { wave: 'square', freq: 160, to: 50, at: t, dur: 0.16, vol: 0.1, s: 0.5, r: 0.08, lp: 1200 })
  },
  enemyGuard: (c, o, t) => {
    tone(c, o, { wave: 'triangle', freq: hz('A3'), at: t, dur: 0.07, vol: 0.14, r: 0.08 })
    tone(c, o, { wave: 'triangle', freq: hz('E4'), at: t + 0.06, dur: 0.08, vol: 0.12, r: 0.1 })
  },
  enemyBuff: (c, o, t) => tone(c, o, { wave: 'pulse25', freq: 180, to: 520, at: t, dur: 0.28, vol: 0.06, s: 0.8, r: 0.08, lp: 2500, vib: 40 }),
  blocked: (c, o, t) => {
    // the hit bounced off your block
    tone(c, o, { wave: 'triangle', freq: hz('B5'), at: t, dur: 0.04, vol: 0.12, r: 0.12 })
    noise(c, o, { at: t, dur: 0.03, vol: 0.06, filter: 'highpass', freq: 5000, r: 0.05 })
  },
  enemyDefeated: (c, o, t) => {
    noise(c, o, { at: t, dur: 0.35, vol: 0.14, filter: 'lowpass', freq: 3000, to: 200, r: 0.2 })
    tone(c, o, { wave: 'square', freq: 440, to: 55, at: t, dur: 0.3, vol: 0.07, s: 0.6, r: 0.1, lp: 2500 })
    arp(c, o, t + 0.32, ['G5', 'C6', 'E6'], 0.07, 'pulse25', 0.07, 0.14)
  },
  playerDefeated: (c, o, t) => {
    const notes = ['G4', 'F4', 'D#4', 'C4']
    notes.forEach((n, i) => {
      const at = t + i * 0.22
      tone(c, o, { wave: 'pulse25', freq: hz(n), at, dur: i === 3 ? 0.6 : 0.18, vol: 0.08, r: 0.15, lp: 3000, vib: i === 3 ? 25 : 0 })
      tone(c, o, { wave: 'triangle', freq: hz(n) / 2, at, dur: i === 3 ? 0.6 : 0.18, vol: 0.12, r: 0.15 })
    })
  },
  reward: (c, o, t) => {
    arp(c, o, t, ['A5', 'E6'], 0.06, 'pulse25', 0.07, 0.16)
    tone(c, o, { wave: 'triangle', freq: hz('A4'), at: t, dur: 0.18, vol: 0.1, r: 0.1 })
  },
  victory: (c, o, t) => {
    // short fanfare: three pickups and a held chord
    const lead: [string, number, number][] = [['C5', 0, 0.09], ['C5', 0.12, 0.09], ['C5', 0.24, 0.09], ['G5', 0.36, 0.22], ['E5', 0.6, 0.1], ['G5', 0.72, 0.1], ['C6', 0.84, 0.6]]
    for (const [n, dt, d] of lead) tone(c, o, { wave: 'pulse25', freq: hz(n), at: t + dt, dur: d, vol: 0.08, r: 0.12, lp: 6000, vib: d > 0.3 ? 20 : 0 })
    const bass: [string, number, number][] = [['C3', 0, 0.3], ['G3', 0.36, 0.22], ['C3', 0.6, 0.2], ['C4', 0.84, 0.6]]
    for (const [n, dt, d] of bass) tone(c, o, { wave: 'triangle', freq: hz(n), at: t + dt, dur: d, vol: 0.16, r: 0.1 })
    tone(c, o, { wave: 'pulse12', freq: hz('E5'), at: t + 0.84, dur: 0.6, vol: 0.045, r: 0.15 })
    noise(c, o, { at: t + 0.84, dur: 0.25, vol: 0.05, filter: 'highpass', freq: 6000, r: 0.3 })
  },
  nextEnemy: (c, o, t) => {
    tone(c, o, { wave: 'triangle', freq: hz('D5'), at: t, dur: 0.1, vol: 0.12, r: 0.1 })
    tone(c, o, { wave: 'triangle', freq: hz('A5'), at: t + 0.12, dur: 0.18, vol: 0.12, r: 0.15 })
  },
  combo: (c, o, t) => arp(c, o, t, ['D6', 'E6', 'G6', 'A6'], 0.04, 'pulse12', 0.06, 0.12),
  hint: (c, o, t) => tone(c, o, { wave: 'triangle', freq: hz('A5'), to: hz('E6'), slide: 0.08, at: t, dur: 0.12, vol: 0.1, r: 0.1 }),
  endTurn: (c, o, t) => {
    noise(c, o, { at: t, dur: 0.2, vol: 0.06, filter: 'bandpass', freq: 600, to: 2400, q: 1.5, a: 0.05, r: 0.08 })
    tone(c, o, { wave: 'triangle', freq: hz('G4'), at: t, dur: 0.06, vol: 0.1, r: 0.06 })
    tone(c, o, { wave: 'triangle', freq: hz('D4'), at: t + 0.07, dur: 0.08, vol: 0.1, r: 0.08 })
  },

  // ---------------------------------------------------------------- tutor
  blip: (c, o, t) => {
    tone(c, o, { wave: 'triangle', freq: hz('E5'), at: t, dur: 0.04, vol: 0.1, r: 0.04 })
    tone(c, o, { wave: 'triangle', freq: hz('A5'), at: t + 0.05, dur: 0.05, vol: 0.1, r: 0.06 })
  },
  rfCorrect: (c, o, t, x) => {
    const up = Math.min(5, x.streak ?? 0)
    const f = (n: string) => hz(n) * 2 ** (up / 12)
    tone(c, o, { wave: 'pulse25', freq: f('C6'), at: t, dur: 0.05, vol: 0.07, r: 0.04, lp: 7000 })
    tone(c, o, { wave: 'pulse25', freq: f('G6'), at: t + 0.06, dur: 0.09, vol: 0.07, r: 0.08, lp: 7000 })
  },
  rfWrong: (c, o, t) => {
    tone(c, o, { wave: 'square', freq: 196, at: t, dur: 0.08, vol: 0.06, r: 0.04, lp: 1500 })
    tone(c, o, { wave: 'square', freq: 147, at: t + 0.1, dur: 0.14, vol: 0.06, r: 0.06, lp: 1500 })
  },
  rfEnd: (c, o, t) => arp(c, o, t, ['G5', 'A5', 'B5', 'D6'], 0.07, 'pulse25', 0.07, 0.25),

  // ---------------------------------------------------------------- knowledge map
  node: (c, o, t) => {
    arp(c, o, t, ['E6', 'B6', 'E7'], 0.05, 'triangle', 0.08, 0.12)
    // soft echo
    arp(c, o, t + 0.18, ['E6', 'B6', 'E7'], 0.05, 'triangle', 0.03, 0.12)
  },
}

let lastSpecific = 0
/** performance.now() of the last non-UI sound: the global click sound stays quiet when an action has its own. */
export const lastActionSfx = () => lastSpecific

const UI: ReadonlySet<SfxName> = new Set(['click', 'hover'])

/** Play a sound effect. A silent no-op without Web Audio, before the first gesture, or when muted. */
export function sfx(name: SfxName, opts: SfxOpts = {}): void {
  if (!UI.has(name) && typeof performance !== 'undefined') lastSpecific = performance.now()
  const c = getCtx()
  const b = buses()
  if (!c || !b || !sfxAudible()) {
    audioStats.skipped++
    return
  }
  try {
    PRESETS[name](c, b.sfx, c.currentTime + 0.005 + Math.max(0, opts.delay ?? 0), opts)
    audioStats.sfx[name] = (audioStats.sfx[name] ?? 0) + 1
  } catch {
    /* a sound must never break the game */
  }
}

export const SFX_NAMES = Object.keys(PRESETS) as SfxName[]
