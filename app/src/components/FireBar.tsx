// The session progress bar (guided lessons, Sentences and practice sessions). While the learner has FIRE_START or more
// right answers in a row (lib/combo.ts fireOf) the fill burns: a fire gradient in the streak's tier colour (yellow, orange,
// red, purple, blue), a pulsing glow and a moving flicker that get faster and stronger tier by tier, and a small flame with
// the streak count at the end of the fill (the count is the cue that does not rely on colour). A wrong answer fades the
// fire out and the fill is green again. Motion only animates transform/opacity, and none under reduced motion (fire.css).
import { useState, type CSSProperties } from 'react'
import { fireOf, type FireName } from '../lib/combo'
import './fire.css'

/** A flame shape: outer tongue and inner core, coloured by the streak tier (fire.css). */
export function Flame({ className = '' }: { className?: string }) {
  return (
    <svg className={`fire-flame ${className}`} viewBox="0 0 24 32" aria-hidden="true" focusable="false">
      <path className="flame-outer" d="M12 1c1 6 8 10 8 19a8 8 0 0 1-16 0c0-4 2-7 4.5-9 0 3 1 5 3 6-1-5-.5-11 .5-16z" />
      <path className="flame-inner" d="M12 14c.6 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3.4 2.2-4.4.1 1.5.6 2.4 1.5 2.9-.4-2.6 0-5.4.3-7.5z" />
    </svg>
  )
}

export function FireBar({ pct, streak, label }: {
  /** 0..100 */
  pct: number
  /** Right answers in a row right now. */
  streak: number
  label: string
}) {
  const f = fireOf(streak)
  // The last tier keeps colouring the fill while the fire fades out after a wrong answer.
  const [hue, setHue] = useState<FireName>(f.name ?? 'yellow')
  if (f.name && f.name !== hue) setHue(f.name)
  const style = {
    '--p': `${pct}%`,
    '--fire-pulse': `${f.pulseMs || 1000}ms`,
    '--fire-glow': f.glow,
    '--fire-flicker': f.flicker,
  } as CSSProperties
  return (
    <div
      className="gl-bar"
      role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
      data-fire-bar=""
      data-hue={hue}
      data-fire={f.name ?? undefined}
      data-fire-level={f.level}
      data-streak={streak}
      style={style}
    >
      <span className="gl-glow" aria-hidden="true" />
      <span className="gl-fill" style={{ width: `${pct}%` }}><span className="gl-fire" aria-hidden="true" /></span>
      {f.level > 0 && (
        <span className="fire-chip" aria-hidden="true" data-testid="fire-chip"><Flame /><b>{streak}</b></span>
      )}
    </div>
  )
}
