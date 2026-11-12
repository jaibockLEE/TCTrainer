import { useEffect, useRef } from 'react'
import { TOOLS } from '../lib/labels'

/**
 * A tool page's top row: a compact "‹ Tools" back button and the tool's heading on one line (to leave the screen for the
 * tool). The heading takes focus when the tool opens, so screen readers announce it.
 */
export function ToolHead({ id, title, onBack }: { id: string; title: string; onBack: () => void }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return (
    <div className="tool-head">
      <button type="button" className="secondary tools-back" aria-label={TOOLS.back} onClick={onBack}>‹ {TOOLS.backShort}</button>
      <h2 id={id} tabIndex={-1} ref={ref}>{title}</h2>
    </div>
  )
}
