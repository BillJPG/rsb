// Thin wrappers around the browser Web Speech API (STT + TTS). TypeScript's DOM lib has no
// SpeechRecognition types, so the small part we use is declared here.

interface SRAlternative {
  transcript: string
}
interface SRResult {
  isFinal: boolean
  0: SRAlternative
}
interface SREvent {
  resultIndex: number
  results: { length: number; [i: number]: SRResult }
}
interface SR {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: SREvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SRCtor = new () => SR

function srCtor(): SRCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export const sttSupported = () => typeof window !== 'undefined' && !!srCtor()
export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window

export interface Listener {
  /** Stop listening; a pending final transcript is still delivered. */
  stop(): void
  /** Stop and discard: no more onText calls. */
  abort(): void
}

/** Start one utterance of speech recognition. onText(text, final) gets interim + final results. */
export function listen(
  lang: string,
  onText: (text: string, final: boolean) => void,
  onEnd: (error?: string) => void,
): Listener | null {
  const Ctor = srCtor()
  if (!Ctor) return null
  const rec = new Ctor()
  rec.lang = lang
  rec.interimResults = true
  rec.continuous = false
  let err: string | undefined
  rec.onresult = (e) => {
    let text = ''
    let final = false
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0].transcript
      if (e.results[i].isFinal) final = true
    }
    onText(text, final)
  }
  rec.onerror = (e) => {
    err = e.error
  }
  rec.onend = () => onEnd(err)
  try {
    rec.start()
  } catch {
    return null
  }
  return {
    stop: () => rec.stop(),
    abort: () => {
      // drop any pending transcript: nothing may be submitted after this
      rec.onresult = null
      try {
        rec.abort()
      } catch {
        /* already stopped */
      }
    },
  }
}

const JA_RE = /[぀-ヿ㐀-鿿]/

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices()
  const base = lang.slice(0, 2)
  return voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(base))
}

/**
 * What the voice reads: no "[offline demo]" tag, no [S1] citation labels, markdown links reduced to
 * their text, [[wikilinks]] to their name, and no markdown symbols.
 */
export function speechText(text: string): string {
  return text
    .replace(/\[offline demo\]\s*/g, '')
    .replace(/\s?\[S\d{1,2}\]/g, '')
    .replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>]/g, '')
}

/**
 * Speak text. Splits into segments so Japanese runs use a ja-JP voice (when available) and the rest
 * an en-US voice. onStart/onEnd bracket the whole utterance (drive the avatar's mouth).
 */
export function speak(text: string, onStart?: () => void, onEnd?: () => void) {
  if (!ttsSupported()) {
    onEnd?.()
    return
  }
  const synth = window.speechSynthesis
  synth.cancel()
  const clean = speechText(text)
  // Split into sentence-ish chunks, then tag each chunk by script.
  const chunks = clean.match(/[^。．.!?！？\n]+[。．.!?！？]?/g) ?? [clean]
  const segs: { text: string; lang: string }[] = []
  for (const ch of chunks) {
    const t = ch.trim()
    if (!t) continue
    const lang = JA_RE.test(t) ? 'ja-JP' : 'en-US'
    const last = segs[segs.length - 1]
    if (last && last.lang === lang) last.text += ' ' + t
    else segs.push({ text: t, lang })
  }
  if (!segs.length) {
    onEnd?.()
    return
  }
  segs.forEach((s, i) => {
    const u = new SpeechSynthesisUtterance(s.text)
    u.lang = s.lang
    const v = pickVoice(s.lang)
    if (v) u.voice = v
    u.rate = s.lang === 'ja-JP' ? 0.95 : 1.02
    if (i === 0) u.onstart = () => onStart?.()
    if (i === segs.length - 1) {
      u.onend = () => onEnd?.()
      u.onerror = () => onEnd?.()
    }
    synth.speak(u)
  })
}

export function stopSpeaking() {
  if (ttsSupported()) window.speechSynthesis.cancel()
}
