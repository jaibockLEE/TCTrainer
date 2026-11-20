// The ungraded card that opens the "Fix your mistakes" section at the end of a guided lesson (lib/lesson/runner.ts
// RunState.fixIntro): a title, how many questions were missed, Continue. No hearts, XP or streak; the questions that
// follow carry a "Mistake N of M" marker (GuidedLesson). Laid out like the teaching cards (gl-teach-wrap), so the
// StepFrame focuses its heading and Enter continues.
import { useEffect } from 'react'
import { LESSON_FIX as T } from '../../lib/l10n/lesson'

export function FixIntro({ count, onContinue }: { count: number; onContinue: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, dialog')) return
      e.preventDefault()
      onContinue()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onContinue])
  return (
    <div className="gl-teach-wrap">
      <section className="gl-teach gl-fix-intro" data-teach="fix" aria-labelledby="gl-fix-title" data-count={count}>
        <p className="gl-fix-icon" aria-hidden="true">↻</p>
        <h2 id="gl-fix-title" className="gl-teach-title">{T.title}</h2>
        <p className="gl-lead">{T.lead(count)}</p>
      </section>
      <div className="gl-footer">
        <button type="button" className="primary gl-continue" onClick={onContinue}>{T.continue}</button>
      </div>
    </div>
  )
}
