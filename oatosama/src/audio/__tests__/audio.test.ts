import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetAudioForTests, audioStats, audioSupported, getCtx, installAudioUnlock, isDucked, setAudioSettings, setDuck, unlockAudio } from '../context'
import { SFX_NAMES, sfx } from '../sfx'
import { musicState, parseLine, setMusicPaused, startMusic, stopMusic, TRACKS } from '../music'
import { hz, noteMidi } from '../synth'

// ------------------------------------------------------------------ a minimal fake Web Audio API
class FakeParam {
  value = 0
  setValueAtTime = vi.fn(() => this)
  linearRampToValueAtTime = vi.fn(() => this)
  exponentialRampToValueAtTime = vi.fn(() => this)
  setTargetAtTime = vi.fn(() => this)
  cancelScheduledValues = vi.fn(() => this)
}
class FakeNode {
  gain = new FakeParam()
  frequency = new FakeParam()
  detune = new FakeParam()
  Q = new FakeParam()
  type = ''
  buffer: unknown = null
  loop = false
  onended: (() => void) | null = null
  connect = vi.fn((n: unknown) => n)
  disconnect = vi.fn()
  start = vi.fn()
  stop = vi.fn()
  setPeriodicWave = vi.fn()
}
let created = 0
class FakeCtx {
  currentTime = 0
  sampleRate = 8000
  state = 'running'
  destination = new FakeNode()
  constructor() {
    created++
  }
  private node() {
    return new FakeNode()
  }
  createGain() {
    return this.node()
  }
  createOscillator() {
    return this.node()
  }
  createBiquadFilter() {
    return this.node()
  }
  createBufferSource() {
    return this.node()
  }
  createBuffer(_c: number, len: number) {
    const d = new Float32Array(len)
    return { getChannelData: () => d }
  }
  createPeriodicWave() {
    return {}
  }
  resume() {
    return Promise.resolve()
  }
  suspend() {
    return Promise.resolve()
  }
}

const g = globalThis as unknown as { window?: unknown }

describe('audio without Web Audio (node / jsdom / SSR)', () => {
  beforeEach(() => __resetAudioForTests())

  it('reports unsupported and never creates a context', () => {
    expect(audioSupported()).toBe(false)
    expect(unlockAudio()).toBeNull()
    expect(getCtx()).toBeNull()
  })

  it('every sfx preset, music call and setting is a silent no-op', () => {
    expect(() => {
      for (const n of SFX_NAMES) sfx(n, { weak: true, crit: true, delay: 0.1 })
      startMusic('lantern')
      setMusicPaused(true)
      setMusicPaused(false)
      startMusic('gradient', 'menu')
      stopMusic()
      setAudioSettings({ muted: true, sfxVolume: 2, musicVolume: -1 })
      setDuck('tts', true)
      setDuck('tts', false)
      installAudioUnlock()
    }).not.toThrow()
    expect(audioStats.voices).toBe(0)
    expect(audioStats.skipped).toBe(SFX_NAMES.length)
  })
})

describe('audio with a (fake) AudioContext', () => {
  beforeEach(() => {
    __resetAudioForTests()
    created = 0
    g.window = { AudioContext: FakeCtx }
    vi.useFakeTimers()
  })
  afterEach(() => {
    stopMusic()
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    delete g.window
    __resetAudioForTests()
  })

  it('stays silent until unlocked by a gesture, then creates one context', () => {
    sfx('click')
    expect(created).toBe(0)
    expect(audioStats.voices).toBe(0)
    unlockAudio()
    unlockAudio()
    expect(created).toBe(1)
    sfx('click')
    expect(audioStats.voices).toBeGreaterThan(0)
    expect(audioStats.sfx.click).toBe(1)
  })

  it('schedules synth voices for every preset; a weak hit is bigger than a plain or resisted one', () => {
    unlockAudio()
    const voices = (f: () => void) => {
      const before = audioStats.voices
      f()
      return audioStats.voices - before
    }
    for (const n of SFX_NAMES) expect(voices(() => sfx(n)), n).toBeGreaterThan(0)
    const plain = voices(() => sfx('hit'))
    const weak = voices(() => sfx('hit', { weak: true }))
    const resist = voices(() => sfx('hit', { resist: true }))
    expect(weak).toBeGreaterThan(plain)
    expect(resist).toBeLessThanOrEqual(plain)
    expect(voices(() => sfx('hit', { crit: true }))).toBeGreaterThan(plain)
  })

  it('muting or zero SFX volume skips building nodes', () => {
    unlockAudio()
    setAudioSettings({ muted: true })
    const v = audioStats.voices
    sfx('victory')
    expect(audioStats.voices).toBe(v)
    setAudioSettings({ muted: false, sfxVolume: 0 })
    sfx('victory')
    expect(audioStats.voices).toBe(v)
    setAudioSettings({ sfxVolume: 0.5 })
    sfx('victory')
    expect(audioStats.voices).toBeGreaterThan(v)
  })

  it('the sequencer schedules notes while playing and stops on pause / stop', () => {
    unlockAudio()
    const ctx = getCtx() as unknown as FakeCtx
    startMusic('lantern')
    expect(musicState().playing).toBe(true)
    for (let i = 0; i < 20; i++) {
      ctx.currentTime += 0.1
      vi.advanceTimersByTime(25)
    }
    const n = audioStats.notes
    expect(n).toBeGreaterThan(5)
    setMusicPaused(true)
    vi.advanceTimersByTime(400)
    expect(musicState().playing).toBe(false)
    ctx.currentTime += 1
    vi.advanceTimersByTime(200)
    expect(audioStats.notes).toBe(n)
    setMusicPaused(false)
    expect(musicState().playing).toBe(true)
    stopMusic()
    vi.advanceTimersByTime(1000)
    expect(musicState().playing).toBe(false)
    expect(musicState().want).toBeNull()
  })

  it('music requested before the first gesture starts once audio unlocks', () => {
    startMusic('gradient')
    expect(musicState().playing).toBe(false)
    unlockAudio()
    return Promise.resolve().then(() => {
      expect(musicState().playing).toBe(true)
    })
  })

  it('ducks while any speech reason is active', () => {
    unlockAudio()
    setDuck('tts', true)
    setDuck('mic', true)
    setDuck('tts', false)
    expect(isDucked()).toBe(true)
    setDuck('mic', false)
    expect(isDucked()).toBe(false)
  })
})

describe('music tracks', () => {
  it('both tracks are 8 bars of valid notes inside the loop', () => {
    for (const t of Object.values(TRACKS)) {
      const total = t.bars * 16
      expect(t.channels.length).toBeGreaterThanOrEqual(2)
      for (const ch of t.channels) {
        expect(ch.notes.length).toBeGreaterThan(8)
        for (const n of ch.notes) {
          expect(n.step).toBeLessThan(total)
          expect(n.midi).toBeGreaterThan(30)
          expect(n.midi).toBeLessThan(100)
        }
      }
      expect(t.drums.length).toBeGreaterThan(16)
    }
  })
  it('parses holds and rests, and rejects a bar of the wrong length', () => {
    const ev = parseLine(['C4 - - . E4 - . . G4 . . . . . . .'])
    expect(ev.map((e) => [e.step, e.len])).toEqual([[0, 3], [4, 2], [8, 1]])
    expect(() => parseLine(['C4 - -'])).toThrow()
    expect(noteMidi('A4')).toBe(69)
    expect(noteMidi('C#5')).toBe(73)
    expect(hz('A4')).toBeCloseTo(440)
  })
})
