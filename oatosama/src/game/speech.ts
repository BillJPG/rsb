// Minimal Web Speech API wrapper (no types shipped in lib.dom for SpeechRecognition).
import { useCallback, useEffect, useRef, useState } from 'react'

interface SRAlternative { transcript: string }
interface SRResultList { length: number; [i: number]: { length: number; isFinal: boolean; [j: number]: SRAlternative } }
interface SREvent { results: SRResultList }
interface SR {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  continuous: boolean
  onresult: ((e: SREvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SRCtor = new () => SR

function getCtor(): SRCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export interface SpeechHandlers {
  onInterim?: (text: string) => void
  /** All final alternatives, best first. */
  onFinal: (alternatives: string[]) => void
  onError?: (msg: string) => void
}

export function useSpeech(lang: string) {
  const [supported] = useState(() => getCtor() !== null)
  const [listening, setListening] = useState(false)
  const rec = useRef<SR | null>(null)

  /** Detach every handler before aborting: Chrome fires onerror('aborted') / onend asynchronously after abort(). */
  const detach = (r: SR | null) => {
    if (!r) return
    r.onresult = null
    r.onerror = null
    r.onend = null
    try {
      r.abort()
    } catch {
      /* already stopped */
    }
  }

  const stop = useCallback(() => {
    detach(rec.current)
    rec.current = null
    setListening(false)
  }, [])

  const start = useCallback(
    (h: SpeechHandlers) => {
      const Ctor = getCtor()
      if (!Ctor) return
      detach(rec.current)
      const r = new Ctor()
      r.lang = lang
      r.interimResults = true
      r.maxAlternatives = 5
      r.continuous = false
      r.onresult = (e) => {
        if (rec.current !== r) return
        const res = e.results[e.results.length - 1]
        const alts: string[] = []
        for (let j = 0; j < res.length; j++) alts.push(res[j].transcript)
        if (res.isFinal) h.onFinal(alts)
        else h.onInterim?.(alts[0] ?? '')
      }
      r.onerror = (e) => {
        if (rec.current !== r) return
        setListening(false)
        if (e.error === 'aborted') return
        h.onError?.(
          e.error === 'not-allowed' || e.error === 'service-not-allowed'
            ? 'Microphone permission denied — type instead.'
            : e.error === 'no-speech'
              ? 'Didn’t catch that. Press 🎤 and try again, or type it.'
              : e.error === 'audio-capture'
                ? 'No microphone found — type instead.'
                : e.error === 'network'
                  ? 'Speech service unreachable — type instead.'
                  : 'Voice hiccup — try again or type it.',
        )
      }
      r.onend = () => {
        if (rec.current !== r) return
        setListening(false)
      }
      rec.current = r
      try {
        r.start()
        setListening(true)
      } catch {
        setListening(false)
      }
    },
    [lang],
  )

  useEffect(() => () => detach(rec.current), [])
  return { supported, listening, start, stop }
}
