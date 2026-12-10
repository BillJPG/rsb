// A tiny chiptune synth: pulse / triangle / sawtooth / noise voices with ADSR envelopes and pitch slides.
// Every voice is a few short-lived Web Audio nodes that disconnect themselves when they end.

import { audioStats } from './context'

export type Wave = 'pulse12' | 'pulse25' | 'square' | 'triangle' | 'sawtooth' | 'sine'

export interface ToneOpts {
  wave: Wave
  /** Hz at the start. */
  freq: number
  /** Slide to this Hz over `slide` seconds (default: the whole note). */
  to?: number
  slide?: number
  /** Start time (AudioContext seconds). */
  at: number
  /** Gate length in seconds (attack + decay + sustain hold); the release follows. */
  dur: number
  vol: number
  a?: number
  d?: number
  /** Sustain level, fraction of vol. */
  s?: number
  r?: number
  /** Vibrato depth in cents (music lead). */
  vib?: number
  /** Optional lowpass cutoff (Hz) to soften bright waves. */
  lp?: number
}

export interface NoiseOpts {
  at: number
  dur: number
  vol: number
  a?: number
  r?: number
  /** Bandpass / highpass / lowpass colouring. */
  filter?: BiquadFilterType
  /** Filter frequency, optionally swept to `to`. */
  freq?: number
  to?: number
  q?: number
}

export const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12)

const NAMES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
/** "A4", "C#5", "Bb3" -> MIDI number. */
export function noteMidi(n: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(n)
  if (!m) throw new Error(`bad note ${n}`)
  return NAMES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12
}
export const hz = (n: string) => midiHz(noteMidi(n))

const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>()
/** NES-style pulse wave of the given duty cycle (Fourier series, 48 harmonics). */
function pulseWave(ctx: BaseAudioContext, duty: number): PeriodicWave {
  let m = waves.get(ctx)
  if (!m) waves.set(ctx, (m = new Map()))
  const key = String(duty)
  const hit = m.get(key)
  if (hit) return hit
  const N = 48
  const re = new Float32Array(N)
  const im = new Float32Array(N)
  for (let n = 1; n < N; n++) {
    re[n] = Math.sin(2 * Math.PI * n * duty) / (n * Math.PI)
    im[n] = (1 - Math.cos(2 * Math.PI * n * duty)) / (n * Math.PI)
  }
  const w = ctx.createPeriodicWave(re, im)
  m.set(key, w)
  return w
}

const noiseBufs = new WeakMap<BaseAudioContext, AudioBuffer>()
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const hit = noiseBufs.get(ctx)
  if (hit) return hit
  const len = Math.floor(ctx.sampleRate * 1)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const d = buf.getChannelData(0)
  // a little "stepped" (sample-and-hold) noise sounds more like an 8-bit noise channel than pure white noise
  let v = 0
  for (let i = 0; i < len; i++) {
    if (i % 2 === 0) v = Math.random() * 2 - 1
    d[i] = v
  }
  noiseBufs.set(ctx, buf)
  return buf
}

function envelope(g: GainNode, at: number, dur: number, vol: number, a: number, d: number, s: number, r: number) {
  const p = g.gain
  p.setValueAtTime(0, at)
  p.linearRampToValueAtTime(vol, at + a)
  const sus = Math.max(0.0001, vol * s)
  const dEnd = Math.min(at + dur, at + a + d)
  if (dEnd > at + a) p.linearRampToValueAtTime(sus, dEnd)
  p.setValueAtTime(sus, at + Math.max(dur, a))
  p.exponentialRampToValueAtTime(0.0001, at + Math.max(dur, a) + r)
  p.linearRampToValueAtTime(0, at + Math.max(dur, a) + r + 0.01)
}

/** Play one pitched voice into `dest`. Returns the time it ends. */
export function tone(ctx: BaseAudioContext, dest: AudioNode, o: ToneOpts): number {
  const a = o.a ?? 0.004
  const d = o.d ?? 0.05
  const s = o.s ?? 0.7
  const r = o.r ?? 0.06
  const osc = ctx.createOscillator()
  if (o.wave === 'pulse12') osc.setPeriodicWave(pulseWave(ctx, 0.125))
  else if (o.wave === 'pulse25') osc.setPeriodicWave(pulseWave(ctx, 0.25))
  else osc.type = o.wave
  osc.frequency.setValueAtTime(o.freq, o.at)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), o.at + (o.slide ?? o.dur))
  if (o.vib) {
    const lfo = ctx.createOscillator()
    const depth = ctx.createGain()
    lfo.frequency.value = 5.5
    depth.gain.setValueAtTime(0, o.at)
    depth.gain.linearRampToValueAtTime(o.vib, o.at + Math.min(0.25, o.dur))
    lfo.connect(depth).connect(osc.detune)
    lfo.start(o.at)
    lfo.stop(o.at + o.dur + r + 0.05)
  }
  const g = ctx.createGain()
  envelope(g, o.at, o.dur, o.vol, a, d, s, r)
  let out: AudioNode = g
  osc.connect(g)
  if (o.lp) {
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = o.lp
    g.connect(f)
    out = f
  }
  out.connect(dest)
  const end = o.at + Math.max(o.dur, a) + r + 0.02
  osc.start(o.at)
  osc.stop(end)
  osc.onended = () => {
    osc.disconnect()
    out.disconnect()
    if (out !== g) g.disconnect()
  }
  audioStats.voices++
  return end
}

/** Play a burst of (filtered) noise: hits, drums, whooshes. */
export function noise(ctx: BaseAudioContext, dest: AudioNode, o: NoiseOpts): number {
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx)
  src.loop = true
  const g = ctx.createGain()
  const a = o.a ?? 0.002
  const r = o.r ?? 0.05
  envelope(g, o.at, o.dur, o.vol, a, 0.01, 1, r)
  let head: AudioNode = g
  if (o.filter) {
    const f = ctx.createBiquadFilter()
    f.type = o.filter
    f.frequency.setValueAtTime(o.freq ?? 1000, o.at)
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, o.at + o.dur)
    f.Q.value = o.q ?? 1
    src.connect(f).connect(g)
    head = f
  } else src.connect(g)
  g.connect(dest)
  const end = o.at + Math.max(o.dur, a) + r + 0.02
  // random offset into the loop so repeated hits are not identical
  src.start(o.at, Math.random() * 0.5)
  src.stop(end)
  src.onended = () => {
    src.disconnect()
    if (head !== g) head.disconnect()
    g.disconnect()
  }
  audioStats.voices++
  return end
}
