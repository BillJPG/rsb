import { describe, expect, it } from 'vitest'
import { speechText } from '../speech'

describe('speechText (what the voice reads)', () => {
  it('drops citation labels, link markup and markdown symbols', () => {
    expect(speechText('[offline demo] **らしい** means apparently [S1][S2]. [play now](/play/ja?focus=a) and [[Dropout]].')).toBe('らしい means apparently. play now and Dropout.')
  })
})
