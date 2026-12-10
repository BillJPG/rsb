import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PixelSprite, boltIcon, micIcon, muteIcon, playIcon, recordIcon, replayIcon, scrollIcon, speakerIcon, stopIcon, swordIcon } from '../art'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import type { ChatMessage, CourseId } from '../types'
import { chat } from '../lib/api'
import { useStore } from '../store/useStore'
import AvatarStage, { useAnamSession } from './AvatarStage'
import RapidFire, { type RapidResult } from './RapidFire'
import { TUTOR_NAME, buildSystemPrompt, focusCards } from './prompt'
import { listen, speak, stopSpeaking, sttSupported, ttsSupported, type Listener } from './speech'
import CoachTips, { type Tip } from '../coach/CoachTips'
import './tutor.css'

interface Line extends ChatMessage {
  hidden?: boolean // sent to the LLM but not shown (stage directions)
  offline?: boolean
}

const TUTOR_TIPS: Tip[] = [
  { targets: ['tutor-start'], title: 'Call your tutor', text: 'Press **Start class** to call Oato-sensei. The lesson is built from the spells you missed in Play.' },
  { targets: ['tutor-composer'], title: 'Talk or type', text: 'Press the mic and speak, or type here. In Japanese class, try answering in Japanese!' },
  { targets: ['tutor-rapid'], title: 'Rapid Fire', text: 'Once class has started, **Rapid Fire** is a 60-second quiz on your weak cards. I give feedback on each miss.' },
]

const HISTORY = 30 // last N lines sent to the API (server caps at 40 incl. system)
/** Longest line the learner can send (the server caps a whole conversation at 24k characters). */
export const MAX_INPUT = 2000

export default function TutorPage() {
  const params = useParams()
  const course: CourseId | null = params.course === 'ja' || params.course === 'ai' ? params.course : null
  if (!course) {
    return (
      <div className="tutor-missing">
        Unknown course. Try <Link to="/tutor/ja">Japanese</Link> or <Link to="/tutor/ai">Foundations of AI</Link>.
      </div>
    )
  }
  return <Tutor key={course} course={course} />
}

function Tutor({ course }: { course: CourseId }) {
  const [search] = useSearchParams()
  const focusParam = search.get('focus') ?? ''
  const jlptLevel = useStore((s) => s.jlptLevel)
  const setJlptLevel = useStore((s) => s.setJlptLevel)
  const playerName = useStore((s) => s.playerName)
  const stats = useStore((s) => s.stats) // re-render focus panel when stats change
  const focus = useMemo(
    () => focusCards(course, focusParam.split(',').map((x) => x.trim()).filter(Boolean)),
    [course, stats, focusParam], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const focusRef = useRef(focus)
  focusRef.current = focus

  const [inCall, setInCall] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [speaking, setSpeaking] = useState(false)
  const [listening, setListening] = useState(false)
  const [muted, setMuted] = useState(false)
  const [sttLang, setSttLang] = useState(course === 'ja' ? 'ja-JP' : 'en-US')
  const [rapid, setRapid] = useState(false)
  const [rapidKey, setRapidKey] = useState(0)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const anam = useAnamSession(inCall)

  const linesRef = useRef<Line[]>([])
  linesRef.current = lines
  const mutedRef = useRef(muted)
  mutedRef.current = muted
  const listener = useRef<Listener | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fakeTalk = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Bumped when the class ends or the course changes: replies to older requests are dropped. */
  const gen = useRef(0)
  const busyRef = useRef(false)

  // Reset when switching course.
  useEffect(() => {
    setSttLang(course === 'ja' ? 'ja-JP' : 'en-US')
    endClass()
    setLines([])
  }, [course]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => endClass(), []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [lines, busy])

  const say = useCallback((text: string) => {
    clearTimeout(fakeTalk.current)
    if (!mutedRef.current && ttsSupported()) {
      speak(text, () => setSpeaking(true), () => setSpeaking(false))
      // Some browsers never fire onstart without voices — animate anyway.
      setSpeaking(true)
    } else {
      // No audio: still animate the mouth for a reading-time-ish duration.
      setSpeaking(true)
      fakeTalk.current = setTimeout(() => setSpeaking(false), Math.min(8000, 600 + text.length * 45))
    }
  }, [])

  const send = useCallback(
    async (raw: string, hidden = false) => {
      if (busyRef.current) return
      const g = gen.current
      // stage directions are ours and may be longer; learner lines are clamped
      const content = hidden ? raw.slice(0, 6000) : raw.slice(0, MAX_INPUT)
      const userLine: Line = { role: 'user', content, hidden }
      const history = [...linesRef.current, userLine]
      linesRef.current = history
      setLines(history)
      busyRef.current = true
      setBusy(true)
      setError(null)
      try {
        const msgs: ChatMessage[] = [
          { role: 'system', content: buildSystemPrompt(course, focusRef.current) },
          ...history.slice(-HISTORY).map(({ role, content }) => ({ role, content })),
        ]
        const res = await chat(msgs)
        if (g !== gen.current) return // class ended or course switched meanwhile
        setOffline(res.offline)
        setLines((l) => [...l, { role: 'assistant', content: res.reply, offline: res.offline }])
        say(res.reply)
      } catch (e) {
        if (g !== gen.current) return
        // drop the failed line so it is not re-sent with every later turn
        setLines((l) => l.filter((x) => x !== userLine))
        if (!hidden) setInput((cur) => cur || content)
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (g === gen.current) {
          busyRef.current = false
          setBusy(false)
        }
      }
    },
    [course, say],
  )

  function startClass() {
    setInCall(true)
    setLines([])
    linesRef.current = []
    const focusNames = focusRef.current.map((c) => c.name)
    void send(
      `(Stage direction: ${playerName} just joined the video class. Greet them by name in one or two lines${
        focusNames.length ? `, mention we will work on ${focusNames.slice(0, 3).join(', ')}` : ''
      }, and ask a first warm-up question.)`,
      true,
    )
  }

  function endClass() {
    gen.current += 1
    busyRef.current = false
    setBusy(false)
    listener.current?.abort()
    stopSpeaking()
    clearTimeout(fakeTalk.current)
    setSpeaking(false)
    setListening(false)
    setInCall(false)
    setRapid(false)
  }

  function toggleMute() {
    setMuted((m) => {
      if (!m) {
        stopSpeaking()
        setSpeaking(false)
      }
      return !m
    })
  }

  function mic() {
    if (listening) {
      listener.current?.stop()
      return
    }
    stopSpeaking()
    setSpeaking(false)
    const l = listen(
      sttLang,
      (text, final) => {
        setInput(text)
        if (final && text.trim()) {
          if (busyRef.current) return // a reply is still pending: keep the words in the box
          setInput('')
          void send(text.trim())
        }
      },
      (err) => {
        setListening(false)
        if (err && err !== 'no-speech' && err !== 'aborted') setError(`Microphone: ${err}`)
      },
    )
    if (l) {
      listener.current = l
      setListening(true)
    } else setError('Speech recognition is not available in this browser — type instead.')
  }

  const onRapidDone = useCallback(
    (results: RapidResult[]) => {
      const score = results.filter((r) => r.correct).length
      const detail = results
        .map((r) => `${r.correct ? 'OK' : 'MISS'} ${r.card.name} (${r.card.meaning}) — learner answered "${r.answer}"`)
        .join('\n')
      void send(
        `(Stage direction: Rapid Fire round finished, ${score}/${results.length} correct.\n${detail}\nGive ONE short line of feedback per missed card (or a cheer if none were missed), then one encouraging closing line.)`,
        true,
      )
    },
    [send],
  )

  async function saveLesson() {
    const visible = lines.filter((l) => !l.hidden)
    if (!visible.length) {
      setSaveMsg('Nothing to save yet — talk with the tutor first.')
      return
    }
    setSaveMsg('Saving…')
    const cardNames = focus.map((c) => c.name)
    const transcript = visible
      .slice(-HISTORY)
      .map((l) => `${l.role === 'user' ? playerName : TUTOR_NAME}: ${l.content}`)
      .join('\n')
      .slice(-7500)
    try {
      const res = await chat(
        [
          {
            role: 'system',
            content:
              'You turn a tutoring conversation into a study note. Reply with ONLY a JSON object: {"title": string (max 60 chars), "body": string (markdown, 80-200 words, bullet points of what was learned, example sentences, and one "Next time" line)}. ' +
              `When the note mentions one of these cards, write it as an Obsidian wikilink exactly like [[Card Name]]: ${cardNames.length ? cardNames.join(', ') : '(none)'}.`,
          },
          { role: 'user', content: transcript },
        ],
        { json: true },
      )
      let title = `${course === 'ja' ? 'Japanese' : 'AI'} lesson ${new Date().toLocaleDateString()}`
      let body = transcript
      if (res.offline) {
        // Offline demo: no LLM summary — save the transcript itself as the note.
        title = `Lesson notes (offline demo) ${new Date().toLocaleString()}`
        body = `## Transcript\n\n${visible.map((l) => `**${l.role === 'user' ? playerName : TUTOR_NAME}:** ${l.content.replace(/\[offline demo\]\s*/g, '')}`).join('\n\n')}`
      } else try {
        const parsed = JSON.parse(res.reply) as { title?: unknown; body?: unknown; children?: unknown }
        if (typeof parsed.title === 'string' && parsed.title.trim()) title = parsed.title.trim()
        if (typeof parsed.body === 'string' && parsed.body.trim()) body = parsed.body
      } catch {
        body = res.reply
      }
      if (cardNames.length && !/\[\[/.test(body)) body += `\n\nFocus cards: ${cardNames.map((n) => `[[${n}]]`).join(' · ')}`
      useStore.getState().upsertNode({ kind: 'note', course, title, body, links: [] })
      useStore.getState().addXp(15)
      setSaveMsg(`Saved “${title}” to your Knowledge Map (+15 XP).`)
    } catch (e) {
      setSaveMsg(`Save failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const visible = lines.filter((l) => !l.hidden)
  const focusIds = focus.map((c) => c.id).join(',')

  return (
    <div className="tutor">
      <header className="tutor-top">
        <h2>AI Class</h2>
        <CoachTips tipKey="tutor" tips={TUTOR_TIPS} course={course} label="AI Class" />
        <div className="seg">
          <Link to="/tutor/ja" className={course === 'ja' ? 'on' : ''}>日本語</Link>
          <Link to="/tutor/ai" className={course === 'ai' ? 'on' : ''}>Foundations of AI</Link>
        </div>
        {course === 'ja' && (
          <div className="seg">
            {(['N3', 'N2'] as const).map((l) => (
              <button key={l} className={jlptLevel === l ? 'on' : ''} onClick={() => setJlptLevel(l)}>
                JLPT {l}
              </button>
            ))}
          </div>
        )}
        {offline && <span className="offline-pill" title="No OPENROUTER_API_KEY on the server">offline demo mode</span>}
      </header>

      <div className="tutor-grid">
        <section className="stage-col">
          <AvatarStage speaking={speaking} listening={listening} inCall={inCall} muted={muted} anam={anam} course={course} />
          <div className="call-controls">
            {!inCall ? (
              <button className="start" onClick={startClass} data-tutorial="tutor-start"><PixelSprite sprite={playIcon} scale={2} className="tico" /> Start class</button>
            ) : (
              <button className="end" onClick={endClass}><PixelSprite sprite={stopIcon} scale={2} className="tico" /> End class</button>
            )}
            <button onClick={toggleMute} className={muted ? 'on' : ''} title="Mute / unmute the tutor's voice">
              {muted ? <><PixelSprite sprite={muteIcon} scale={2} className="tico" /> Muted</> : <><PixelSprite sprite={speakerIcon} scale={2} className="tico" /> Voice on</>}
            </button>
            <button
              onClick={() => {
                setRapidKey((k) => k + 1)
                setRapid(true)
              }}
              disabled={!inCall || rapid}
              data-tutorial="tutor-rapid"
              title={inCall ? 'A 60-second quiz round' : 'Start the class first'}
            >
              <PixelSprite sprite={boltIcon} scale={2} className="tico" /> Rapid Fire
            </button>
            <button onClick={saveLesson} disabled={busy || !visible.length}><PixelSprite sprite={scrollIcon} scale={2} className="tico" /> Save lesson to Knowledge Map</button>
          </div>
          {saveMsg && <p className="save-msg">{saveMsg}</p>}

          {rapid ? (
            <RapidFire key={rapidKey} course={course} level={jlptLevel} sttLang={sttLang} onDone={onRapidDone} onClose={() => setRapid(false)} />
          ) : (
            <div className="focus panel">
              <h3>Your focus today</h3>
              {focus.length ? (
                <>
                  <ul>
                    {focus.map((c) => (
                      <li key={c.id}>
                        <b>{c.name}</b>
                        {c.reading && c.reading !== c.name.replace(/^〜/, '') && <span className="dim"> ({c.reading})</span>}
                        <div className="dim">{c.meaning}</div>
                      </li>
                    ))}
                  </ul>
                  <Link className="btn" to={`/play/${course}?focus=${encodeURIComponent(focusIds)}`}>
                    <PixelSprite sprite={swordIcon} scale={2} className="tico" /> Train these in the arena
                  </Link>
                </>
              ) : (
                <p className="dim">
                  Play a run first to personalise — the cards you miss in the arena show up here, and {TUTOR_NAME} builds the lesson around them.{' '}
                  <Link to={`/play/${course}`}>Go to the arena →</Link>
                </p>
              )}
            </div>
          )}
        </section>

        <section className="chat-col panel">
          <div className="transcript" ref={scrollRef}>
            {!visible.length && !busy && (
              <div className="empty">
                <p>
                  Press <b>Start class</b> to call {TUTOR_NAME}.
                </p>
                <p className="dim">
                  Talk with the <PixelSprite sprite={micIcon} scale={2} className="tico" /> button ({sttLang}) or type. {course === 'ja' ? 'Try answering in Japanese!' : 'Ask anything about AI.'}
                </p>
              </div>
            )}
            {visible.map((l, i) => (
              <div key={i} className={`msg ${l.role}`}>
                <div className="who">{l.role === 'user' ? playerName : TUTOR_NAME}</div>
                <div className="bubble">
                  {l.role === 'assistant' ? <ReactMarkdown>{l.content}</ReactMarkdown> : l.content}
                </div>
                {l.role === 'assistant' && (
                  <button className="replay" title="Replay" aria-label="Replay" onClick={() => say(l.content)}>
                    <PixelSprite sprite={replayIcon} scale={2} className="tico" />
                  </button>
                )}
              </div>
            ))}
            {busy && (
              <div className="msg assistant">
                <div className="who">{TUTOR_NAME}</div>
                <div className="bubble typing">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>
          {error && <div className="error">{error}</div>}
          <form
            className="composer"
            data-tutorial="tutor-composer"
            onSubmit={(e) => {
              e.preventDefault()
              const t = input.trim()
              if (!t || busy) return
              if (!inCall) setInCall(true)
              setInput('')
              void send(t)
            }}
          >
            {sttSupported() && (
              <>
                <button type="button" className={`mic ${listening ? 'on' : ''}`} onClick={mic} title="Speak" aria-label="Speak">
                  <PixelSprite sprite={listening ? recordIcon : micIcon} scale={2} className="tico" />
                </button>
                <button
                  type="button"
                  className="lang"
                  onClick={() => setSttLang((l) => (l === 'ja-JP' ? 'en-US' : 'ja-JP'))}
                  title="Speech recognition language"
                >
                  {sttLang === 'ja-JP' ? 'JA' : 'EN'}
                </button>
              </>
            )}
            <input
              value={input}
              maxLength={MAX_INPUT}
              onChange={(e) => setInput(e.target.value)}
              placeholder={listening ? 'Listening…' : course === 'ja' ? 'Type or say something… (日本語OK)' : 'Ask Oato-sensei…'}
            />
            <button type="submit" disabled={busy || !input.trim()}>Send</button>
          </form>
        </section>
      </div>
    </div>
  )
}

