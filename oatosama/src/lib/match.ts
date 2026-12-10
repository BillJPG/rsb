// Answer matching for casting a card by typing or speaking.
// Pure functions, no DOM. Used by the game engine and safe to use anywhere.

const KATAKANA_START = 0x30a1 // ァ
const KATAKANA_END = 0x30f6 // ヶ

/** Convert full-width katakana to hiragana (ー and other marks are kept). */
export function toHiragana(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    out += c >= KATAKANA_START && c <= KATAKANA_END ? String.fromCodePoint(c - 0x60) : ch
  }
  return out
}

/**
 * Normalise an answer for comparison:
 * NFKC (full-width → half-width, half-width kana → full-width), trim, lowercase,
 * katakana → hiragana, then strip whitespace, punctuation, symbols and the wave dash 〜 / ~.
 */
export function normalize(s: string): string {
  return toHiragana(s.normalize('NFKC').trim().toLowerCase())
    .replace(/[\s\p{P}\p{S}〜～~・]/gu, '')
}

/** Levenshtein distance (by code point). */
export function editDistance(a: string, b: string): number {
  const x = [...a]
  const y = [...b]
  if (x.length === 0) return y.length
  if (y.length === 0) return x.length
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i)
  for (let i = 1; i <= x.length; i++) {
    const cur = [i]
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[y.length]
}

/**
 * True if the input matches any accepted answer after normalisation.
 * Inputs of 5+ characters may be off by one edit (typo / one misheard sound).
 */
export function matches(input: string, answers: readonly string[]): boolean {
  const n = normalize(input)
  if (!n) return false
  for (const a of answers) {
    const na = normalize(a)
    if (!na) continue
    if (n === na) return true
    if ([...n].length >= 5 && editDistance(n, na) <= 1) return true
  }
  return false
}
