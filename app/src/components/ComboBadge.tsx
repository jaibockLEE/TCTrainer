// The combo badge: "🔥 5 in a row!" at every fifth right answer in a row (lib/combo.ts), in guided lessons and practice.
// A small overlay at the top of the screen (fixed, no layout shift, never takes taps), gone after SHOW_MS. Its words go
// through a polite live region that stays mounted, so screen readers hear it once. No motion under reduced motion
// (combo.css). No sound: the answer's own chime has just played.
import { useEffect, useState } from 'react'
import { COMBO } from '../lib/labels'
import './combo.css'

/** How long the badge stays on screen. */
export const COMBO_SHOW_MS = 2000

/** `combo`: the streak just reached (a multiple of 5) and a key that changes for every new celebration; null for none. */
export function ComboBadge({ combo }: { combo: { n: number; key: string | number } | null }) {
  const [hidden, setHidden] = useState<string | number | null>(null)
  useEffect(() => {
    if (!combo) return
    const t = setTimeout(() => setHidden(combo.key), COMBO_SHOW_MS)
    return () => clearTimeout(t)
  }, [combo])
  const show = !!combo && hidden !== combo.key
  const words = show ? COMBO.inARow(combo.n) : ''
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" data-testid="combo-live">{words}</div>
      {show && (
        <div key={combo.key} className="combo-badge" aria-hidden="true" data-testid="combo-badge" data-combo={combo.n}>
          <span className="combo-fire">🔥</span> {words}
        </div>
      )}
    </>
  )
}
