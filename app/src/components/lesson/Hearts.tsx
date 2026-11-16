import { useState } from 'react'
import { heartEventFor, heartStates, triesLeft, type HeartState } from '../../lib/lesson/hearts'
import { LESSON_ANNOUNCE } from '../../lib/l10n/lesson'

const HEART = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'
const CRACK = 'M13.2 3.6 L10.4 9 L13.8 12.1 L10.9 16.6 L12.3 20.4'

/** Shard flight paths (dx, dy in px, rotation in deg): pieces fly outward when a cracked heart shatters. */
const SHARDS: { dx: number; dy: number; r: number }[] = [
  { dx: -14, dy: -12, r: -80 }, { dx: 0, dy: -17, r: 40 }, { dx: 14, dy: -11, r: 90 },
  { dx: -15, dy: 9, r: -120 }, { dx: 2, dy: 16, r: 60 }, { dx: 15, dy: 10, r: 130 },
]

/** One heart as inline SVG: full (filled), cracked (filled with a crack across it) or broken (empty outline). */
function HeartIcon({ state }: { state: HeartState }) {
  return (
    <svg className="gl-heart-svg" viewBox="0 0 24 24" width="22" height="22" focusable="false" aria-hidden="true">
      <path d={HEART} className="gl-heart-body" />
      {state === 'cracked' && <path d={CRACK} className="gl-heart-crack" pathLength="1" />}
    </svg>
  )
}

/**
 * The hearts in the lesson's top bar. Every heart has two states: the first mistake on it cracks it, the next breaks it
 * (`mistakes` counts them; five hearts, ten tries). When a mistake arrives the heart it landed on animates: the first
 * one wiggles, then the crack draws across it; the second shatters (pieces fly out and fade, ~0.7 s) and leaves an empty
 * slot. With prefers-reduced-motion the heart just changes state. Screen readers get the state in the label and the
 * live announcement from the lesson ("Heart cracked. 9 tries left.").
 */
export function Hearts({ mistakes, max }: { mistakes: number; max: number }) {
  const states = heartStates(mistakes, max)
  const [seen, setSeen] = useState(mistakes)
  const [anim, setAnim] = useState<{ at: number; kind: 'crack' | 'shatter'; n: number } | null>(null)
  // A mistake just arrived: remember which heart it hit, for the animation (derived while rendering, no effect needed).
  if (mistakes !== seen) {
    setSeen(mistakes)
    setAnim(mistakes > seen ? { at: Math.floor((mistakes - 1) / 2), kind: heartEventFor(mistakes) === 'cracked' ? 'crack' : 'shatter', n: mistakes } : null)
  }
  const left = triesLeft(mistakes, max)
  const whole = states.filter((s) => s !== 'broken').length
  const cracked = states.includes('cracked')
  return (
    <span className="gl-hearts" role="img" aria-label={LESSON_ANNOUNCE.heartsLabel(whole, max, cracked, left)} data-tries={left}>
      {states.map((s, i) => {
        const playing = anim && anim.at === i ? anim.kind : undefined
        return (
          <span key={i} className={`gl-heart gl-heart-${s}`} data-state={s} data-anim={playing} aria-hidden="true">
            <HeartIcon state={s} />
            {playing === 'shatter' && (
              <span key={anim?.n} className="gl-shatter">
                <span className="gl-heart-ghost"><HeartIcon state="cracked" /></span>
                {SHARDS.map((p, k) => <span key={k} className="gl-shard" style={{ ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, ['--r' as string]: `${p.r}deg` }} />)}
              </span>
            )}
          </span>
        )
      })}
    </span>
  )
}
