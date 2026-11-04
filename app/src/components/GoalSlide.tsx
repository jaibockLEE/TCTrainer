import { useEffect, useRef, useState } from 'react'
import { today } from '../lib/db'
import type { Exercise } from '../lib/exercises'
import { dailyProgress, overallFraction, type DailyProgress } from '../lib/goal'
import { GOAL_ANSWERS } from '../lib/progress'
import { XP_CHANGED_EVENT } from '../lib/xp/events'
import { AnimatedBar } from './AnimatedBar'
import { goalStepRows, goalSummary } from './goalModel'

interface Props {
  /** Reviews due right now (the same number the Due words button shows). */
  dueCount: number
  dailyGoal: number | null | undefined
  onReviewDue: () => void
  onExercise: (id: Exercise) => void
  onChangeGoal?: () => void
}

/**
 * The "Today's goal" card in the Study strip: the three parts of the daily goal with their state, the buttons that jump
 * to the activity, and a calm "Goal met" once the day is complete. It refreshes whenever XP changes (every answer and the
 * goal cheer fire that event), and a day seen complete stays shown as complete.
 */
export function GoalSlide({ dueCount, dailyGoal, onReviewDue, onExercise, onChangeGoal }: Props) {
  const [progress, setProgress] = useState<DailyProgress | null>(null)
  const sawComplete = useRef<string | null>(null)
  useEffect(() => {
    let live = true
    const load = () => {
      dailyProgress().then((p) => {
        if (!live) return
        const date = today()
        // Never flips back: once complete for the day, it stays complete while this card is on screen.
        if (p.status.complete) sawComplete.current = date
        else if (sawComplete.current === date) p.status = { ...p.status, complete: true }
        setProgress(p)
      }).catch(() => {})
    }
    load()
    window.addEventListener(XP_CHANGED_EVENT, load)
    return () => { live = false; window.removeEventListener(XP_CHANGED_EVENT, load) }
  }, [dailyGoal])

  const status = progress?.status
  const date = today()
  return (
    <section className={`focus-slide-card goal-slide${status?.complete ? ' complete' : ''}`} aria-labelledby="home-goal-h" data-complete={status ? String(status.complete) : undefined}>
      <h3 id="home-goal-h" className="focus-slide-h">Today's goal</h3>
      {!status ? (
        <p className="note small">Loading…</p>
      ) : (
        <>
          <p className="goal-summary" role="status" data-testid="goal-summary">
            {status.complete && <span className="goal-met-check" aria-hidden="true">✓</span>}
            <strong>{goalSummary(status).title}</strong> <span className="note small">{goalSummary(status).line}</span>
          </p>
          <AnimatedBar id={`${date}:overall`} value={overallFraction(status)} className="overall" />
          <ul className="goal-steps goal-steps-compact" aria-label="Parts of today's goal">
            {goalStepRows(status, GOAL_ANSWERS).map((r) => (
              <li key={r.id} className={`goal-step${r.done ? ' done' : ''}`} data-step={r.id} data-done={String(r.done)}>
                <span className="goal-check" aria-hidden="true">{r.done ? '✓' : ''}</span>
                <span className="goal-step-text">
                  <span className="goal-step-label">{r.label}<span className="guided-sr">{r.done ? ', done' : ', not done yet'}</span></span>
                  <span className="goal-step-detail">{r.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="goal-actions">
            <button type="button" className="secondary" disabled={!dueCount} onClick={onReviewDue} data-go="due">
              {dueCount ? `Review due words (${dueCount})` : 'Nothing due'}
            </button>
            <button type="button" className="secondary" onClick={() => onExercise('speaking')} data-go="speaking">Speaking</button>
            <button type="button" className="secondary" onClick={() => onExercise('writing')} data-go="writing">Writing</button>
          </div>
          {onChangeGoal && <button type="button" className="goal-change" onClick={onChangeGoal}>Change goal</button>}
        </>
      )}
    </section>
  )
}
