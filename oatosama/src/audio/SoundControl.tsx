import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { PixelSprite, muteIcon, speakerIcon } from '../art'
import { useStore } from '../store/useStore'
import { sfx } from './sfx'
import './sound.css'

const pct = (v: number) => Math.round(v * 100)

/** Nav sound control: speaker button (mute toggle, M) + a popover with Music and SFX sliders. */
export default function SoundControl() {
  const sound = useStore((s) => s.sound)
  const setSound = useStore((s) => s.setSound)
  const toggleMute = useStore((s) => s.toggleMute)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 60, right: 8 })
  const wrap = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const id = useId()

  // The nav scrolls sideways on phones (overflow hidden), so the popover is fixed-positioned under the button.
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = btn.current?.getBoundingClientRect()
      if (r) setPos({ top: Math.round(r.bottom + 8), right: Math.max(8, Math.round(window.innerWidth - r.right)) })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!wrap.current?.contains(t) && !pop.current?.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        btn.current?.focus()
      }
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const muted = sound.muted
  const label = muted ? 'Sound off' : 'Sound on'
  return (
    <span className="snd" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className={`snd-btn${muted ? ' is-muted' : ''}${open ? ' is-open' : ''}`}
        aria-label={`${label}: sound settings (M toggles mute)`}
        title={`${label} · M to mute`}
        aria-expanded={open}
        aria-controls={id}
        data-sfx="off"
        onClick={() => {
          setOpen((o) => !o)
          sfx(open ? 'close' : 'open')
        }}
      >
        {/* integer pixel scales only: 3× in the desktop bar, 2× in the one-row phone bar */}
        <PixelSprite sprite={muted ? muteIcon : speakerIcon} scale={3} animate={false} className="snd-ico snd-ico--lg" />
        <PixelSprite sprite={muted ? muteIcon : speakerIcon} scale={2} animate={false} className="snd-ico snd-ico--sm" />
      </button>
      {open && (
        <div ref={pop} id={id} className="snd-pop px-panel" role="dialog" aria-label="Sound settings" style={{ top: pos.top, right: pos.right } as CSSProperties}>
          <div className="snd-head">
            <span className="snd-title">Sound</span>
            <button
              type="button"
              className={`px-btn px-btn--sm snd-mute${muted ? ' px-btn--red' : ' px-btn--ghost'}`}
              aria-pressed={muted}
              data-sfx="off"
              onClick={() => {
                toggleMute()
                if (muted) window.setTimeout(() => sfx('toggle'), 30)
              }}
            >
              {muted ? 'Unmute' : 'Mute'} <kbd>M</kbd>
            </button>
          </div>
          <Slider label="Music" value={sound.musicVolume} disabled={muted} onChange={(v) => setSound({ musicVolume: v })} />
          <Slider label="SFX" value={sound.sfxVolume} disabled={muted} onChange={(v) => setSound({ sfxVolume: v })} onCommit={() => sfx('select')} />
          <p className="snd-note">All sound is synthesized live in your browser. Music plays in battle.</p>
        </div>
      )}
    </span>
  )
}

function Slider({ label, value, disabled, onChange, onCommit }: { label: string; value: number; disabled: boolean; onChange: (v: number) => void; onCommit?: () => void }) {
  const id = useId()
  return (
    <div className={`snd-row${disabled ? ' is-off' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={5}
        value={pct(value)}
        className="snd-range"
        style={{ '--v': `${pct(value)}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        onPointerUp={onCommit}
        onKeyUp={(e) => (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' ? onCommit?.() : undefined)}
        aria-valuetext={`${pct(value)}%`}
      />
      <span className="snd-val px-num">{pct(value)}</span>
    </div>
  )
}
