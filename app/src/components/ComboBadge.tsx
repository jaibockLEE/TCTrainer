// The streak moment: at every fifth right answer in a row (5, 10, 15 ... lib/combo.ts) a jet of fire shoots from the
// flame on the progress bar (components/FireBar.tsx) down to the middle of the screen, where it bursts into embers and a
// big title says "N in a row!" with the real count, all in the colour of the streak's fire tier (yellow, orange, red,
// purple, blue). ~1.5 s, then it fades. An overlay (fixed, no layout shift, never takes taps); its words go through a
// polite live region that stays mounted, so screen readers hear it once. Reduced motion: only the title, no jet, embers
// or pop (combo.css). No sound: the answer's own chime has just played and lib/sfx.ts has no fitting one.
import { useLayoutEffect, useEffect, useState, type CSSProperties } from 'react'
import { fireOf } from '../lib/combo'
import { COMBO } from '../lib/labels'
import { Flame } from './FireBar'
import './fire.css'
import './combo.css'

/** How long the moment stays on screen. */
export const COMBO_SHOW_MS = 1700

/** Where the embers fly (px from the burst centre) and their delays: fixed, so every burst looks alike. */
const EMBERS: readonly [number, number, number][] = [
  [-120, -90, 0], [110, -110, 30], [-70, -150, 60], [60, -170, 10], [-150, -20, 80], [150, -40, 40],
  [-30, -190, 90], [20, -130, 20], [-100, 40, 50], [100, 30, 70], [-40, 70, 100], [45, 80, 0],
  [-170, -120, 110], [170, -100, 60],
]

/** Sparks thrown off the jet: where along it (%), which way (px) and when (ms). */
const SPARKS: readonly [number, number, number][] = [[18, -26, 60], [32, 30, 110], [48, -34, 150], [62, 28, 190], [78, -30, 230], [90, 34, 260]]

interface Geo { x0: number; y0: number; len: number; angle: number }

/** From the flame on the progress bar (or the bar's end, or the top middle) to the burst centre (40% down the screen). */
function measure(): Geo {
  const cx = window.innerWidth / 2
  const cy = window.innerHeight * 0.4
  const chip = document.querySelector('[data-testid=fire-chip]')?.getBoundingClientRect()
  const bar = document.querySelector('[data-fire-bar]')
  let x0 = cx, y0 = 0
  if (chip) { x0 = chip.left + chip.width / 2; y0 = chip.top + chip.height / 2 }
  else if (bar) {
    const r = bar.getBoundingClientRect()
    x0 = r.left + r.width * (Number(bar.getAttribute('aria-valuenow')) || 0) / 100; y0 = r.top + r.height / 2
  }
  const dx = cx - x0, dy = cy - y0
  return { x0, y0, len: Math.max(0, Math.hypot(dx, dy)), angle: (Math.atan2(dy, dx) * 180) / Math.PI - 90 }
}

/** `combo`: the streak just reached (a multiple of 5) and a key that changes for every new celebration; null for none. */
export function ComboBadge({ combo }: { combo: { n: number; key: string | number } | null }) {
  const [hidden, setHidden] = useState<string | number | null>(null)
  const [geo, setGeo] = useState<Geo | null>(null)
  useEffect(() => {
    if (!combo) return
    const t = setTimeout(() => setHidden(combo.key), COMBO_SHOW_MS)
    return () => clearTimeout(t)
  }, [combo])
  // Measured before paint, after the bar has its new streak (same commit).
  useLayoutEffect(() => {
    if (!combo) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGeo(measure())
  }, [combo])
  const show = !!combo && hidden !== combo.key
  const words = show ? COMBO.inARow(combo.n) : ''
  const fire = fireOf(combo?.n ?? 0)
  const style = { '--jet-w': `${52 + fire.level * 8}px` } as CSSProperties
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" data-testid="combo-live">{words}</div>
      {show && (
        <div key={combo.key} className="combo-burst" aria-hidden="true" data-testid="combo-badge" data-combo={combo.n} data-fire={fire.name ?? undefined} data-fire-level={fire.level} style={style}>
          {geo && (
            <div className="burst-jet" style={{ left: geo.x0, top: geo.y0, transform: `rotate(${geo.angle}deg)` }}>
              <div className="burst-jet-in" style={{ height: geo.len }}>
                <svg viewBox="0 0 60 200" preserveAspectRatio="none" focusable="false">
                  <path className="jet-outer" d="M30 0C36 20 26 34 40 56c12 20-4 40 10 64 10 20 4 50-4 66-6 12-26 12-32 0-8-16-14-46-4-66 14-24-2-44 10-64 14-22 4-36 10-56z" />
                  <path className="jet-mid" d="M30 14c4 18-2 30 7 50 9 20-3 36 6 60 7 20 3 44-3 56-4 10-16 10-20 0-6-12-10-36-3-56 9-24-3-40 6-60 9-20 3-32 7-50z" />
                  <path className="jet-core" d="M30 40c2 20-2 34 3 54 5 22-1 38 3 56 2 14-1 26-6 28-5-2-8-14-6-28 4-18-2-34 3-56 5-20 1-34 3-54z" />
                </svg>
                {SPARKS.map(([at, x, d], i) => (
                  <span key={i} className="burst-spark" style={{ top: `${at}%`, '--sx': `${x}px`, animationDelay: `${d}ms` } as CSSProperties} />
                ))}
              </div>
            </div>
          )}
          <div className="burst-core">
            <span className="burst-flare" />
            <span className="burst-ball" style={geo ? { '--from-x': `${geo.x0 - window.innerWidth / 2}px`, '--from-y': `${geo.y0 - window.innerHeight * 0.4}px` } as CSSProperties : undefined} />
            {EMBERS.map(([x, y, d], i) => (
              <span key={i} className="burst-ember" style={{ '--ex': `${x}px`, '--ey': `${y}px`, animationDelay: `${330 + d}ms` } as CSSProperties} />
            ))}
          </div>
          <p className="combo-title" data-testid="combo-title"><Flame /><span>{words}</span></p>
        </div>
      )}
    </>
  )
}
