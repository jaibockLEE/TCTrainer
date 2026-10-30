// End-of-lesson screen: accuracy, XP breakdown, time, words to review, and (when the run
// completed today's goal) the Celebration followed by the goal recap.
import { useEffect, useRef } from 'react'
import { playWord } from '../../lib/audio'
import { playSfx } from '../../lib/sfx'
import type { Completion, DailyProgress } from '../../lib/goal'
import type { RunSummary } from '../../lib/lesson/runner'
import type { Word } from '../../lib/vocab'
import { Celebration } from '../Celebration'
import { GoalRecap } from '../DailyGoal'
import { Reading } from '../Reading'

const duration = (ms: number) => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function Summary({ summary, partial, title, missed, completion, recap, onCloseCelebration, onDone }: {
  summary: RunSummary
  /** Left early: nothing is marked complete. */
  partial: boolean
  title: string
  missed: Word[]
  completion: Completion | null
  recap: DailyProgress | null
  onCloseCelebration: () => void
  onDone: () => void
}) {
  const done = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!completion) done.current?.focus() }, [completion])
  const sounded = useRef(false)
  useEffect(() => {
    if (partial || sounded.current) return
    sounded.current = true
    playSfx('complete')
  }, [partial])
  const b = summary.xpBreakdown
  const pct = Math.round(summary.accuracy * 100)

  return (
    <section className="gl-summary" aria-labelledby="gl-sum-title">
      {completion && <Celebration completion={completion} onClose={onCloseCelebration} />}
      <h2 id="gl-sum-title">{partial ? 'Lesson ended early' : 'Lesson complete!'}</h2>
      <p className="note">{title}{partial ? ' · This lesson was not marked complete, but your answers are saved.' : ''}</p>

      <ul className="gl-stats">
        <li><strong>{summary.graded ? `${pct}%` : '-'}</strong><span>first try</span></li>
        <li><strong>{summary.xp}</strong><span>XP</span></li>
        <li><strong>{duration(summary.durationMs)}</strong><span>time</span></li>
      </ul>

      <div className="panel">
        <h3>XP</h3>
        <dl className="gl-xp">
          <div><dt>Answers</dt><dd>{b.answers}</dd></div>
          {b.completion > 0 && <div><dt>Lesson complete</dt><dd>+{b.completion}</dd></div>}
          {b.flawless > 0 && <div><dt>Flawless</dt><dd>+{b.flawless}</dd></div>}
          {b.repeatDiscount !== 0 && <div><dt>Repeat today (half)</dt><dd>{b.repeatDiscount}</dd></div>}
          <div className="gl-xp-total"><dt>Total</dt><dd>{summary.xp}</dd></div>
        </dl>
        {summary.heartsOff && <p className="note">No bonus XP: you continued without hearts.</p>}
        {summary.heartsEnabled && <p className="note">{summary.heartsLeft} heart{summary.heartsLeft === 1 ? '' : 's'} left.</p>}
        {summary.skipped > 0 && <p className="note">{summary.skipped} speaking step{summary.skipped === 1 ? '' : 's'} skipped.</p>}
      </div>

      {missed.length > 0 && (
        <div className="panel">
          <h3>Review these</h3>
          <ul className="gl-missed">
            {missed.map((w) => (
              <li key={w.id}>
                <button type="button" className="play small" onClick={() => playWord(w)} aria-label={`Play ${w.hanzi}`}>▶</button>
                <span className="hanzi-sm" lang="zh-TW">{w.hanzi}</span>
                <Reading pinyin={w.pinyin} />
                <span className="gl-english">{w.english}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recap && !completion && <GoalRecap progress={recap} />}
      <div className="done-actions">
        <button ref={done} type="button" className="primary" onClick={onDone}>Done</button>
      </div>
    </section>
  )
}
