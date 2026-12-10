import { useEffect, useState } from 'react'
import { TUTOR_NAME } from './prompt'

export type AnamState = { status: 'checking' } | { status: 'off' } | { status: 'on'; sessionToken: string }

/**
 * Flip to true once the Anam JS SDK is installed and attached below (see the slot in AvatarStage).
 * While false no session token is requested at all: every token is a paid Anam session, and without the
 * SDK the token could only ever drive an empty <video>.
 */
export const ANAM_SDK_READY = false

/**
 * Asks the server for an Anam session token while the class is active (lazily, only when the SDK is wired).
 * Resets when the class ends so a stale token is never reused; falls back to the drawn avatar on any failure.
 */
export function useAnamSession(active: boolean): AnamState {
  const [st, setSt] = useState<AnamState>({ status: ANAM_SDK_READY ? 'checking' : 'off' })
  useEffect(() => {
    if (!ANAM_SDK_READY) return
    if (!active) {
      setSt({ status: 'checking' })
      return
    }
    let alive = true
    fetch('/api/anam-session', { method: 'POST' })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { enabled?: boolean; sessionToken?: string }
        if (!alive) return
        setSt(r.ok && d.enabled && d.sessionToken ? { status: 'on', sessionToken: d.sessionToken } : { status: 'off' })
      })
      .catch(() => alive && setSt({ status: 'off' }))
    return () => {
      alive = false
    }
  }, [active])
  return st
}

interface Props {
  speaking: boolean
  listening: boolean
  inCall: boolean
  muted: boolean
  anam: AnamState
  course: 'ja' | 'ai'
}

export default function AvatarStage({ speaking, listening, inCall, muted, anam, course }: Props) {
  // Set to true by the SDK code once a stream is attached to #anam-video (not wired yet). Until then the
  // drawn avatar stays, even with a token, so the stage never shows an empty box.
  const [streamReady] = useState(false)
  const anamOn = inCall && anam.status === 'on'
  return (
    <div className={`avatar-stage ${speaking ? 'is-speaking' : ''} ${inCall ? 'in-call' : ''}`}>
      {anamOn && (
        <>
          {/*
            Anam avatar slot. The owner attaches the Anam JS SDK stream here, roughly:
              const client = createClient(anam.sessionToken)   // from '@anam-ai/js-sdk' (not installed yet)
              await client.streamToVideoElement('anam-video')
            then sets streamReady=true (and ANAM_SDK_READY=true above). TODO verify against Anam docs.
            The <video> stays hidden until a stream is attached, so the stage never shows an empty box.
          */}
          <video id="anam-video" className="anam-video" autoPlay playsInline hidden={!streamReady} />
        </>
      )}
      {!(anamOn && streamReady) && <OatoSensei speaking={speaking} listening={listening} course={course} asleep={!inCall} />}
      <div className="stage-label">
        <span className={`dot ${inCall ? 'live' : ''}`} /> {TUTOR_NAME}
        {inCall ? (speaking ? ' · speaking' : listening ? ' · listening' : '') : ' · offline'}
        {muted && <span className="muted-tag">🔇 TTS off</span>}
      </div>
    </div>
  )
}

/** Code-drawn tutor: a round oat-bun sensei with a little hat; mouth animates while speaking. */
function OatoSensei({ speaking, listening, course, asleep }: { speaking: boolean; listening: boolean; course: 'ja' | 'ai'; asleep: boolean }) {
  return (
    <svg className="oato" viewBox="0 0 200 200" role="img" aria-label={`${TUTOR_NAME} avatar`}>
      <defs>
        <radialGradient id="oatoBody" cx="45%" cy="38%" r="65%">
          <stop offset="0%" stopColor="#ffe2a8" />
          <stop offset="70%" stopColor="#f5b14c" />
          <stop offset="100%" stopColor="#c9812a" />
        </radialGradient>
      </defs>
      <ellipse cx="100" cy="182" rx="58" ry="8" fill="#0006" />
      <g className="oato-body">
        <ellipse cx="100" cy="112" rx="70" ry="64" fill="url(#oatoBody)" />
        {/* oat flakes */}
        <ellipse cx="60" cy="80" rx="6" ry="3" fill="#fff5dc" opacity=".6" transform="rotate(-25 60 80)" />
        <ellipse cx="142" cy="140" rx="5" ry="2.5" fill="#fff5dc" opacity=".5" transform="rotate(20 142 140)" />
        <ellipse cx="135" cy="74" rx="4" ry="2" fill="#fff5dc" opacity=".5" />
        {/* hat: graduation cap for AI, hachimaki headband for Japanese */}
        {course === 'ai' ? (
          <g>
            <polygon points="100,28 160,48 100,66 40,48" fill="#2b2540" />
            <rect x="80" y="52" width="40" height="14" fill="#2b2540" />
            <line x1="156" y1="49" x2="160" y2="78" stroke="#8fe3b0" strokeWidth="3" />
            <circle cx="160" cy="80" r="4" fill="#8fe3b0" />
          </g>
        ) : (
          <g>
            <path d="M36 82 Q100 58 164 82 L164 94 Q100 70 36 94 Z" fill="#fff" />
            <circle cx="100" cy="76" r="8" fill="#e0403c" />
            <path d="M164 86 l18 -8 l-4 12 z" fill="#fff" />
          </g>
        )}
        {/* glasses */}
        <g stroke="#3a2f52" strokeWidth="3" fill="#ffffff22">
          <circle cx="76" cy="110" r="15" />
          <circle cx="124" cy="110" r="15" />
          <line x1="91" y1="110" x2="109" y2="110" />
        </g>
        {/* eyes */}
        {asleep ? (
          <g stroke="#2b2238" strokeWidth="3" fill="none" strokeLinecap="round">
            <path d="M68 112 q8 5 16 0" />
            <path d="M116 112 q8 5 16 0" />
          </g>
        ) : (
          <g className="oato-eyes" fill="#2b2238">
            <ellipse cx="76" cy="110" rx="5" ry="6" />
            <ellipse cx="124" cy="110" rx="5" ry="6" />
            <circle cx="78" cy="108" r="1.6" fill="#fff" />
            <circle cx="126" cy="108" r="1.6" fill="#fff" />
          </g>
        )}
        {/* cheeks */}
        <ellipse cx="58" cy="132" rx="9" ry="5" fill="#ff8a7a" opacity=".55" />
        <ellipse cx="142" cy="132" rx="9" ry="5" fill="#ff8a7a" opacity=".55" />
        {/* mouth */}
        <g transform="translate(100 140)">
          {speaking ? (
            <ellipse className="oato-mouth talking" cx="0" cy="0" rx="10" ry="7" fill="#5a1f2b" />
          ) : (
            <path d="M-10 -2 q10 9 20 0" stroke="#5a1f2b" strokeWidth="3.5" fill="none" strokeLinecap="round" />
          )}
        </g>
        {/* mustache: sensei vibes */}
        <path d="M84 128 q8 -6 16 0 q8 -6 16 0 q-8 4 -16 0 q-8 4 -16 0z" fill="#8a5a1e" />
      </g>
      {listening && (
        <g className="oato-listen">
          <path d="M172 92 q8 10 0 20" stroke="#8fe3b0" strokeWidth="3" fill="none" />
          <path d="M180 86 q12 16 0 32" stroke="#8fe3b0" strokeWidth="3" fill="none" />
        </g>
      )}
      {asleep && (
        <text x="150" y="50" fill="#cfc6e6" fontSize="18" className="oato-zzz">
          z z
        </text>
      )}
    </svg>
  )
}
