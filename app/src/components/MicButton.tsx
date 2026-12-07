// The one microphone button of every speaking screen (owner, 2026-12): the pill of the "Say it in Chinese" round, also
// used by the lesson speak-line, "Repeat after me", practice Speak and practice sentences. Idle it shows a microphone;
// while listening, five level bars: driven by the real input level when the screen has one (`level`, 0-1, from the
// recording), bouncing on their own when it has none (speech recognition gives no level). Under reduced motion the bars
// stand still. The accessible name comes from the caller ("Record" / "Stop recording", or the round's own); at least 56 px
// tall and 120 px wide.
// It feels pressed (owner, 2026-12): pointer down (or Enter / Space held) squashes it (`mic-down`, scale 0.92) and it
// springs back on release; when listening starts a ring ripples out of it (`mic-ripple`) and a soft glow breathes around it
// while it listens; when listening stops it pops once (a Web Animation on the button). A tap gives a 10 ms vibration where
// the device has one. transform / opacity only. Reduced motion: no scale, ripple, breathing or pop, only a colour / outline
// change while pressed. The button never changes size or position.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import './micButton.css'

export interface MicButtonProps {
  listening: boolean
  /** The real input level (0-1) while listening; undefined = bounce. */
  level?: number
  onClick: () => void
  /** The accessible name (the button has no text). */
  label: string
  /** aria-pressed, for a toggle that keeps one name (the round). Left out: the name says the action. */
  pressed?: boolean
  className?: string
  disabled?: boolean
}

/** How tall each bar is at a level: each reacts a little differently, so it reads as a voice and not one meter. */
const SHAPE = [0.45, 0.75, 1, 0.8, 0.55]
const barScale = (level: number, k: number): number => 0.18 + 0.82 * Math.min(1, Math.max(0, Math.min(1, level)) * 1.6 * k)

const reducedMotion = (): boolean => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

/** A gentle tick on phones that can vibrate (no-op on iPhone). Only during a real tap: a call without one is blocked and logged. */
function haptic() {
  try {
    const nav = navigator as Navigator & { userActivation?: { isActive: boolean } }
    if (nav.userActivation && !nav.userActivation.isActive) return
    nav.vibrate?.(10)
  } catch { /* no vibration here */ }
}

/** The release pop when listening stops: a quick overshoot, then rest. */
const POP: Keyframe[] = [{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }]

export function MicButton({ listening, level, onClick, label, pressed, className = '', disabled }: MicButtonProps) {
  const live = listening && level !== undefined
  const ref = useRef<HTMLButtonElement>(null)
  /** Held down (pointer, Enter or Space): the squash. */
  const [down, setDown] = useState(false)
  /** Each start of listening ripples once (the key restarts the animation). */
  const [ripples, setRipples] = useState(0)
  const [was, setWas] = useState(listening)
  if (was !== listening) {
    setWas(listening)
    if (listening) setRipples((n) => n + 1)
  }
  // Listening stopped (not on the first render): the pop.
  const listened = useRef(listening)
  useEffect(() => {
    const before = listened.current
    listened.current = listening
    if (before && !listening && !reducedMotion()) ref.current?.animate?.(POP, { duration: 220, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' })
  }, [listening])

  const press = () => { if (!disabled) setDown(true) }
  const release = () => setDown(false)
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) press() }
  const keyUp = (e: KeyboardEvent<HTMLButtonElement>) => { if (e.key === 'Enter' || e.key === ' ') release() }

  return (
    <button
      ref={ref}
      type="button"
      className={`mic-btn${listening ? ' mic-on' : ''}${listening && !live ? ' mic-bounce' : ''}${down ? ' mic-down' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => { haptic(); onClick() }}
      onPointerDown={(e) => { if (e.button === 0) press() }}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onKeyDown={keyDown}
      onKeyUp={keyUp}
      onBlur={release}
    >
      {listening && ripples > 0 && <span key={ripples} className="mic-ripple" aria-hidden="true" />}
      {listening
        ? (
          <span className="mic-bars" aria-hidden="true" data-live={live ? 'level' : 'bounce'}>
            {SHAPE.map((k, i) => <i key={i} style={live ? { transform: `scaleY(${barScale(level, k).toFixed(3)})` } : undefined} />)}
          </span>
        )
        : (
          <svg className="mic-icon" aria-hidden="true" viewBox="0 0 24 24" width="28" height="28" focusable="false">
            <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
            <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
    </button>
  )
}
