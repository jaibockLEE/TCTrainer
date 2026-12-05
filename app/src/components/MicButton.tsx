// The one microphone button of every speaking screen (owner, 2026-12): the pill of the "Say it in Chinese" round, also
// used by the lesson speak-line, "Repeat after me", practice Speak and practice sentences. Idle it shows a microphone;
// while listening, five level bars: driven by the real input level when the screen has one (`level`, 0-1, from the
// recording), bouncing on their own when it has none (speech recognition gives no level). Under reduced motion the bars
// stand still. The accessible name comes from the caller ("Record" / "Stop recording", or the round's own); at least 56 px
// tall and 120 px wide.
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

export function MicButton({ listening, level, onClick, label, pressed, className = '', disabled }: MicButtonProps) {
  const live = listening && level !== undefined
  return (
    <button
      type="button"
      className={`mic-btn${listening ? ' mic-on' : ''}${listening && !live ? ' mic-bounce' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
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
