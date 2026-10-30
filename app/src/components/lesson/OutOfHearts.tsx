import { useEffect, useRef } from 'react'
import { playSfx } from '../../lib/sfx'

/** Shown when the last heart is gone: try the exercises again, or carry on without hearts. */
export function OutOfHearts({ onRestart, onContinue, onLeave }: {
  onRestart: () => void
  onContinue: () => void
  onLeave: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  const sounded = useRef(false)
  useEffect(() => {
    first.current?.focus()
    if (sounded.current) return
    sounded.current = true
    playSfx('heart-lost')
  }, [])
  return (
    <section className="gl-out" role="alertdialog" aria-labelledby="gl-out-title" aria-describedby="gl-out-desc">
      <div className="gl-out-icon" aria-hidden="true">💔</div>
      <h2 id="gl-out-title">Out of hearts</h2>
      <p id="gl-out-desc" className="note">
        Start the exercises again with all your hearts, or keep going without hearts (no bonus XP).
      </p>
      <div className="gl-out-actions">
        <button ref={first} type="button" className="primary" onClick={onRestart}>Restart exercises</button>
        <button type="button" className="secondary" onClick={onContinue}>Continue without hearts</button>
        <button type="button" className="ghost gl-leave" onClick={onLeave}>Leave lesson</button>
      </div>
    </section>
  )
}
