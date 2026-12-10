import { useEffect, useState } from 'react'
import { PixelBackdrop, PixelSprite, mascotSprite, muteIcon, type Sprite } from '../art'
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
        <span className={`dot ${inCall ? 'live' : ''}`} /> <b>{TUTOR_NAME}</b>
        {inCall ? (speaking ? ' · speaking' : listening ? ' · listening' : '') : ' · offline'}
        {muted && <span className="muted-tag"><PixelSprite sprite={muteIcon} scale={2} className="tico" /> TTS off</span>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- pixel Oato-sensei

const SPRITE_SCALE = 6
const mascotFrames = mascotSprite.frames ?? [mascotSprite.rows]

/** Same rows with an open mouth (rows 25-27, under the moustache): frame 2 of the talking loop. */
function openMouth(rows: string[]): string[] {
  const out = rows.map((r) => [...r])
  const px: Array<[number, number, string]> = [
    [14, 25, 'k'], [15, 25, 'k'], [16, 25, 'k'], [17, 25, 'k'],
    [14, 26, 'k'], [15, 26, 'r'], [16, 26, 'e'], [17, 26, 'k'],
    [15, 27, 'k'], [16, 27, 'k'],
  ]
  for (const [x, y, c] of px) if (out[y]?.[x] !== undefined) out[y][x] = c
  return out.map((r) => r.join(''))
}

/** Talking loop: closed / open mouth on the eyes-open frame. */
const talkSprite: Sprite = { ...mascotSprite, rows: mascotFrames[0], frames: [mascotFrames[0], openMouth(mascotFrames[0])] }
/** Asleep (class not started): the blink frame, held still. */
const sleepSprite: Sprite = { ...mascotSprite, rows: mascotFrames[mascotFrames.length - 1], frames: undefined }

/** Pixel tutor on a classroom stage: idles (bob + blink), talks with a 2-frame mouth, sleeps before class. */
function OatoSensei({ speaking, listening, course, asleep }: { speaking: boolean; listening: boolean; course: 'ja' | 'ai'; asleep: boolean }) {
  const sprite = asleep ? sleepSprite : speaking ? talkSprite : mascotSprite
  return (
    <div className={`px-classroom course-${course}`} role="img" aria-label={`${TUTOR_NAME} avatar${speaking ? ', speaking' : listening ? ', listening' : asleep ? ', asleep' : ''}`}>
      <PixelBackdrop course={course} variant="menu" seed={course === 'ja' ? 11 : 13} />
      <div className="px-classroom-floor" aria-hidden />
      <div className="px-desk" aria-hidden>
        <span className="px-desk-top" />
      </div>
      <div className="px-sensei">
        <PixelSprite key={speaking ? 'talk' : asleep ? 'sleep' : 'idle'} sprite={sprite} scale={SPRITE_SCALE} frameMs={speaking ? 160 : 520} />
      </div>
      {listening && (
        <span className="px-listen" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      )}
      {asleep && (
        <span className="px-zzz" aria-hidden>
          Z<small>z</small>
        </span>
      )}
    </div>
  )
}
