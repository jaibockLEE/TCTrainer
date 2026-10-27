import { useEffect, useState } from 'react'
import { lastShown } from '../lib/barMemory'

/** A progress bar that fills up from where it was last seen (or from empty the first time). */
export function AnimatedBar({ id, value, className = '' }: { id: string; value: number; className?: string }) {
  const target = Math.round(Math.min(1, Math.max(0, value)) * 100)
  const [shown, setShown] = useState(() => lastShown.get(id) ?? 0)
  useEffect(() => {
    lastShown.set(id, target)
    // Wait a frame so the browser paints the old width first and the change animates.
    const frame = requestAnimationFrame(() => setShown(target))
    return () => cancelAnimationFrame(frame)
  }, [id, target])
  return <span className={`goal-step-bar ${className}`} aria-hidden="true"><span style={{ width: `${shown}%` }} /></span>
}
