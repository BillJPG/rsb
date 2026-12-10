// Background music: two original looping chiptune tracks, composed here as step patterns and played by a small
// look-ahead step sequencer (lead pulse, triangle bass, an optional arpeggio voice, noise drums).
// Melodies are written for this project (no existing song is reproduced).

import { audioStats, buses, getCtx, musicAudible, onAudioReady, setMusicFade } from './context'
import { midiHz, noise, noteMidi, tone, type Wave } from './synth'

export type TrackId = 'lantern' | 'gradient'
/** 'battle' = full arrangement; 'menu' = slower, no drums, softer (the Play ready screen). */
export type MusicVariant = 'battle' | 'menu'

const STEPS = 16 // 16th notes per bar

interface Voice {
  wave: Wave
  vol: number
  a?: number
  d?: number
  s?: number
  r?: number
  vib?: number
  lp?: number
}
interface NoteEv {
  step: number
  midi: number
  len: number
}
type Drum = 'k' | 's' | 'h' | 't'
interface Channel {
  voice: Voice
  notes: NoteEv[]
  /** Dropped in the menu variant. */
  battleOnly?: boolean
}
export interface Track {
  id: TrackId
  title: string
  bpm: number
  bars: number
  channels: Channel[]
  drums: { step: number; kind: Drum }[]
}

/** Parse bars of 16 space-separated tokens: a note ("D5", "G#4"), "-" holds the previous note, "." is a rest. */
export function parseLine(bars: string[]): NoteEv[] {
  const out: NoteEv[] = []
  let cur: NoteEv | null = null
  bars.forEach((bar, b) => {
    const toks = bar.trim().split(/\s+/)
    if (toks.length !== STEPS) throw new Error(`bar ${b + 1} has ${toks.length} steps: "${bar}"`)
    toks.forEach((tok, i) => {
      const step = b * STEPS + i
      if (tok === '-') {
        if (cur) cur.len++
      } else if (tok === '.') cur = null
      else {
        cur = { step, midi: noteMidi(tok), len: 1 }
        out.push(cur)
      }
    })
  })
  return out
}

/** Bass bar from a pattern: R = root, F = fifth, O = octave, "-" hold, "." rest. */
function bassLine(roots: string[], pattern: string): NoteEv[] {
  return parseLine(
    roots.map((r) => {
      const m = noteMidi(r)
      const name = (x: number) => midiName(x)
      return pattern.replace(/[RFO]/g, (c) => (c === 'R' ? name(m) : c === 'F' ? name(m + 7) : name(m + 12)))
    }),
  )
}

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const midiName = (m: number) => `${SHARP[m % 12]}${Math.floor(m / 12) - 1}`

/** Arpeggio over chords, one chord per bar: `shape` indexes [root, 3rd, 5th, root+12]. */
function arpLine(chords: string[][], shape: number[]): NoteEv[] {
  const out: NoteEv[] = []
  chords.forEach((ch, b) => {
    const tones = [...ch.map(noteMidi), noteMidi(ch[0]) + 12]
    shape.forEach((ix, i) => out.push({ step: b * STEPS + i, midi: tones[ix % tones.length], len: 1 }))
  })
  return out
}

function drumLine(bars: string[]): { step: number; kind: Drum }[] {
  const out: { step: number; kind: Drum }[] = []
  bars.forEach((bar, b) => {
    const t = bar.replace(/\s+/g, '')
    if (t.length !== STEPS) throw new Error(`drum bar ${b + 1} has ${t.length} steps`)
    ;[...t].forEach((c, i) => {
      if (c !== '.') out.push({ step: b * STEPS + i, kind: c as Drum })
    })
  })
  return out
}

// ------------------------------------------------------------------ "Lantern Night Market" (Japanese world)
// D major pentatonic / yo-scale colour (D E G A B), an easy swaying walk between the stalls; wood-block ticks.
const LANTERN_LEAD = [
  'D5 -  -  E5 G5 -  E5 -  D5 -  B4 -  A4 -  -  -',
  'B4 -  D5 -  E5 -  G5 -  A5 -  -  G5 E5 -  -  -',
  'D5 -  -  E5 G5 -  A5 -  B5 -  A5 -  G5 -  E5 -',
  'D5 -  E5 -  B4 -  -  -  A4 -  -  -  .  .  .  .',
  'G5 -  -  -  A5 -  G5 E5 D5 -  -  -  E5 -  G5 -',
  'A5 -  B5 -  A5 -  G5 -  E5 -  -  -  D5 -  -  -',
  'E5 -  G5 -  D5 -  E5 -  B4 -  D5 -  A4 -  B4 -',
  'D5 -  -  -  -  -  -  -  .  .  A4 -  B4 -  E5 -',
]
const LANTERN_ROOTS = ['D3', 'G2', 'B2', 'A2', 'G2', 'D3', 'E3', 'D3']
const LANTERN_DRUMS = [
  'k.t. s.tk ..t. s.t.',
  'k.t. s.tk ..t. s.th',
  'k.t. s.tk ..t. s.t.',
  'k.t. s.tk k.t. s.hh',
  'k.t. s.tk ..t. s.t.',
  'k.t. s.tk ..t. s.th',
  'k.t. s.tk ..t. s.t.',
  'k... s... k.k. s.tt',
]

// ------------------------------------------------------------------ "Gradient Depths" (AI world)
// A minor, a steady 16th-note arpeggio "descending" through the loss landscape under a slow pulse melody.
const GRADIENT_LEAD = [
  'E5 -  -  -  -  -  -  -  D5 -  C5 -  -  -  -  -',
  'C5 -  -  -  A4 -  -  -  -  -  -  -  .  .  .  .',
  'G4 -  -  -  C5 -  -  -  E5 -  -  -  D5 -  -  -',
  'D5 -  -  -  -  -  -  -  B4 -  -  -  .  .  .  .',
  'E5 -  -  -  -  -  G5 -  A5 -  -  -  G5 -  E5 -',
  'F5 -  -  -  E5 -  -  -  C5 -  -  -  -  -  -  -',
  'D5 -  -  -  F5 -  -  -  A5 -  -  -  F5 -  D5 -',
  'E5 -  -  -  -  -  -  -  G#4 - -  -  B4 -  -  -',
]
const GRADIENT_CHORDS = [
  ['A4', 'C5', 'E5'],
  ['F4', 'A4', 'C5'],
  ['C4', 'E4', 'G4'],
  ['G4', 'B4', 'D5'],
  ['A4', 'C5', 'E5'],
  ['F4', 'A4', 'C5'],
  ['D4', 'F4', 'A4'],
  ['E4', 'G#4', 'B4'],
]
const GRADIENT_ROOTS = ['A2', 'F2', 'C3', 'G2', 'A2', 'F2', 'D3', 'E2']
const GRADIENT_DRUMS = [
  'k.h. s.h. k.hk s.h.',
  'k.h. s.h. k.hk s.hh',
  'k.h. s.h. k.hk s.h.',
  'k.h. s.h. k.hk s.ss',
  'k.h. s.h. k.hk s.h.',
  'k.h. s.h. k.hk s.hh',
  'k.h. s.h. k.hk s.h.',
  'k.h. s.hk k.k. s.sh',
]

export const TRACKS: Record<TrackId, Track> = {
  lantern: {
    id: 'lantern',
    title: 'Lantern Night Market',
    bpm: 100,
    bars: 8,
    channels: [
      { voice: { wave: 'pulse25', vol: 0.075, s: 0.6, d: 0.12, r: 0.08, vib: 12, lp: 5000 }, notes: parseLine(LANTERN_LEAD) },
      { voice: { wave: 'triangle', vol: 0.16, s: 0.8, r: 0.05 }, notes: bassLine(LANTERN_ROOTS, 'R - - . F - . . O - . . F - R -') },
    ],
    drums: drumLine(LANTERN_DRUMS),
  },
  gradient: {
    id: 'gradient',
    title: 'Gradient Depths',
    bpm: 116,
    bars: 8,
    channels: [
      { voice: { wave: 'pulse25', vol: 0.065, s: 0.7, d: 0.2, r: 0.12, vib: 14, lp: 4500 }, notes: parseLine(GRADIENT_LEAD) },
      { voice: { wave: 'pulse12', vol: 0.035, s: 0.3, d: 0.06, r: 0.03, lp: 3500 }, notes: arpLine(GRADIENT_CHORDS, [0, 1, 2, 3, 2, 1, 0, 1, 0, 1, 2, 3, 2, 3, 2, 1]), battleOnly: true },
      { voice: { wave: 'triangle', vol: 0.16, s: 0.8, r: 0.04 }, notes: bassLine(GRADIENT_ROOTS, 'R . O . R . O . R . O . R . O .') },
    ],
    drums: drumLine(GRADIENT_DRUMS),
  },
}

export const trackForCourse = (course: 'ja' | 'ai'): TrackId => (course === 'ja' ? 'lantern' : 'gradient')

// ------------------------------------------------------------------ drums
function drum(c: AudioContext, out: AudioNode, kind: Drum, t: number, vol: number) {
  if (kind === 'k') {
    tone(c, out, { wave: 'triangle', freq: 150, to: 45, slide: 0.09, at: t, dur: 0.09, vol: 0.32 * vol, s: 0.4, r: 0.04 })
  } else if (kind === 's') {
    noise(c, out, { at: t, dur: 0.05, vol: 0.09 * vol, filter: 'bandpass', freq: 1800, q: 0.8, r: 0.06 })
  } else if (kind === 'h') {
    noise(c, out, { at: t, dur: 0.012, vol: 0.05 * vol, filter: 'highpass', freq: 7000, r: 0.02 })
  } else {
    // wood block
    tone(c, out, { wave: 'triangle', freq: 880, to: 700, at: t, dur: 0.02, vol: 0.07 * vol, r: 0.03 })
  }
}

// ------------------------------------------------------------------ sequencer
const LOOKAHEAD = 0.12
const TICK_MS = 25

interface Playing {
  track: Track
  variant: MusicVariant
  step: number
  nextTime: number
  timer: ReturnType<typeof setInterval> | null
  /** Per-step index of events (built once per track). */
  byStep: { ch: number; ev: NoteEv }[][]
  drumsByStep: Drum[][]
}

let want: { id: TrackId; variant: MusicVariant } | null = null
let paused = false
let cur: Playing | null = null
let stopTimer: ReturnType<typeof setTimeout> | null = null

function index(track: Track) {
  const total = track.bars * STEPS
  const byStep: Playing['byStep'] = Array.from({ length: total }, () => [])
  track.channels.forEach((ch, i) => ch.notes.forEach((ev) => byStep[ev.step % total].push({ ch: i, ev })))
  const drumsByStep: Drum[][] = Array.from({ length: total }, () => [])
  for (const d of track.drums) drumsByStep[d.step % total].push(d.kind)
  return { byStep, drumsByStep }
}

const stepDur = (p: Playing) => 60 / (p.track.bpm * (p.variant === 'menu' ? 0.8 : 1)) / 4

function scheduleStep(p: Playing, c: AudioContext, out: AudioNode, step: number, t: number) {
  const sd = stepDur(p)
  const menu = p.variant === 'menu'
  for (const { ch, ev } of p.byStep[step]) {
    const channel = p.track.channels[ch]
    if (menu && channel.battleOnly) continue
    const v = channel.voice
    tone(c, out, { wave: v.wave, freq: midiHz(ev.midi), at: t, dur: ev.len * sd * 0.92, vol: v.vol * (menu ? 0.8 : 1), a: v.a ?? 0.006, d: v.d, s: v.s, r: v.r, vib: ev.len >= 4 ? v.vib : 0, lp: v.lp })
    audioStats.notes++
  }
  if (!menu) for (const k of p.drumsByStep[step]) drum(c, out, k, t, 1)
}

function tick() {
  const c = getCtx()
  const b = buses()
  const p = cur
  if (!c || !b || !p) return
  const total = p.track.bars * STEPS
  // after throttling (background tab) do not try to catch up on missed steps
  if (p.nextTime < c.currentTime - 0.2) p.nextTime = c.currentTime + 0.05
  const audible = musicAudible()
  while (p.nextTime < c.currentTime + LOOKAHEAD) {
    if (audible) scheduleStep(p, c, b.music, p.step, p.nextTime)
    else audioStats.skipped++
    p.nextTime += stepDur(p)
    p.step = (p.step + 1) % total
  }
}

function halt() {
  if (cur?.timer) clearInterval(cur.timer)
  if (cur) cur.timer = null
}

/** Reconcile what should be playing with what is. */
function sync() {
  const c = getCtx()
  if (!c) return
  const shouldPlay = !!want && !paused
  if (!shouldPlay) {
    setMusicFade(0, want ? 0.08 : 0.18)
    if (stopTimer) clearTimeout(stopTimer)
    stopTimer = setTimeout(() => {
      stopTimer = null
      if (!want || paused) halt()
      if (!want) cur = null
    }, want ? 300 : 800)
    return
  }
  if (stopTimer) {
    clearTimeout(stopTimer)
    stopTimer = null
  }
  const w = want!
  if (!cur || cur.track.id !== w.id || cur.variant !== w.variant) {
    halt()
    const track = TRACKS[w.id]
    cur = { track, variant: w.variant, step: 0, nextTime: c.currentTime + 0.08, timer: null, ...index(track) }
    setMusicFade(0, 0.01)
  }
  if (!cur.timer) {
    cur.nextTime = Math.max(cur.nextTime, c.currentTime + 0.06)
    if (cur.nextTime > c.currentTime + 1) cur.nextTime = c.currentTime + 0.06
    cur.timer = setInterval(tick, TICK_MS)
    tick()
  }
  setMusicFade(1, 0.6)
}

let hooked = false
function hook() {
  if (hooked) return
  hooked = true
  onAudioReady(sync)
}

/** Start (or switch to) a track with a fade-in. Waits for the first user gesture if audio is still locked. */
export function startMusic(id: TrackId, variant: MusicVariant = 'battle') {
  hook()
  want = { id, variant }
  sync()
}

/** Fade the music out and stop the sequencer. */
export function stopMusic() {
  want = null
  sync()
}

/** Pause (fade down, sequencer stopped, position kept) or resume. */
export function setMusicPaused(p: boolean) {
  if (paused === p) return
  paused = p
  sync()
}

/** For tests / debug. */
export const musicState = () => ({ want, paused, playing: !!cur?.timer, step: cur?.step ?? 0 })
