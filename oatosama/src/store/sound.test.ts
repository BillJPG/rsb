import { describe, expect, it } from 'vitest'
import { DEFAULT_SOUND, migrateState, sanitizeSound, STORE_VERSION, useStore } from './useStore'
import { DEFAULT_AUDIO } from '../audio/context'

describe('sound settings in the store', () => {
  it('defaults: SFX on at a moderate volume, music on but low', () => {
    expect(DEFAULT_SOUND.muted).toBe(false)
    expect(DEFAULT_SOUND.sfxVolume).toBeGreaterThanOrEqual(0.4)
    expect(DEFAULT_SOUND.musicVolume).toBeLessThan(DEFAULT_SOUND.sfxVolume)
    expect(DEFAULT_AUDIO).toEqual(DEFAULT_SOUND) // the synth starts from the same defaults
    expect(useStore.getState().sound).toEqual(DEFAULT_SOUND)
  })

  it('v1 -> v2 adds sound defaults and keeps every existing field', () => {
    expect(STORE_VERSION).toBe(2)
    const v1 = {
      playerName: 'Aki',
      xp: 420,
      runs: [{ course: 'ja', won: true, floor: 3, at: 1, weakCards: [] }],
      nodes: { a: { id: 'a', title: 'x' } },
      tutorialDone: { ja: true, ai: false },
      tipsSeen: { tutor: true, graph: false },
    }
    const v2 = migrateState(structuredClone(v1), 1)
    for (const [k, v] of Object.entries(v1)) expect(v2[k]).toEqual(v)
    expect(v2.sound).toEqual(DEFAULT_SOUND)
  })

  it('v0 goes through both steps', () => {
    const v2 = migrateState({ xp: 5, runs: [] }, 0)
    expect(v2.tutorialDone).toEqual({ ja: false, ai: false })
    expect(v2.sound).toEqual(DEFAULT_SOUND)
  })

  it('completes a partial / corrupted sound object', () => {
    expect(migrateState({ sound: { muted: true } }, 1).sound).toEqual({ ...DEFAULT_SOUND, muted: true })
    expect(sanitizeSound({ muted: 'yes', sfxVolume: 7, musicVolume: Number.NaN })).toEqual({ muted: false, sfxVolume: 1, musicVolume: DEFAULT_SOUND.musicVolume })
    expect(sanitizeSound(null)).toEqual(DEFAULT_SOUND)
  })

  it('setSound clamps, toggleMute flips only the mute flag', () => {
    const st = useStore.getState()
    st.setSound({ musicVolume: 1.5, sfxVolume: -1 })
    expect(useStore.getState().sound).toMatchObject({ musicVolume: 1, sfxVolume: 0, muted: false })
    st.toggleMute()
    expect(useStore.getState().sound).toMatchObject({ muted: true, musicVolume: 1, sfxVolume: 0 })
    st.toggleMute()
    expect(useStore.getState().sound.muted).toBe(false)
    st.setSound(DEFAULT_SOUND)
  })
})
