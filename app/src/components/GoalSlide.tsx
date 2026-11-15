import { useEffect, useRef, useState } from 'react'
import { tr } from '../lib/i18n'
import { today } from '../lib/db'
import { dailyProgress, overallFraction, type DailyProgress } from '../lib/goal'
import { GOAL_ANSWERS } from '../lib/progress'
import { XP_CHANGED_EVENT } from '../lib/xp/events'
import { AnimatedBar } from './AnimatedBar'
import { goalStepRows, goalSummary } from './goalModel'

interface Props {
  dailyGoal: number | null | undefined
  onChangeGoal?: () => void
}

/**
 * The "Today's goal" card in the Study strip: the three parts of the daily goal with their state, and a calm "Goal met" once the day is complete. It refreshes whenever XP changes (every answer and the
 * goal cheer fire that event), and a day seen complete stays shown as complete.
 */
export function GoalSlide({ dailyGoal, onChangeGoal }: Props) {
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
      <h2 id="home-goal-h" className="focus-slide-h">{tr("Today's goal", "今天的目標")}</h2>
      {!status ? (
        <p className="note small">{tr("Loading…", "載入中…")}</p>
      ) : (
        <>
          <p className="goal-summary" role="status" data-testid="goal-summary">
            {status.complete && <span className="goal-met-check" aria-hidden="true">✓</span>}
            <strong>{goalSummary(status).title}</strong> <span className="note small">{goalSummary(status).line}</span>
          </p>
          <AnimatedBar id={`${date}:overall`} value={overallFraction(status)} className="overall" />
          <ul className="goal-steps goal-steps-compact" aria-label={tr("Parts of today's goal", '今天目標的各部分')}>
            {goalStepRows(status, GOAL_ANSWERS).map((r) => (
              <li key={r.id} className={`goal-step${r.done ? ' done' : ''}`} data-step={r.id} data-done={String(r.done)}>
                <span className="goal-check" aria-hidden="true">{r.done ? '✓' : ''}</span>
                <span className="goal-step-text">
                  <span className="goal-step-label">{r.label}<span className="guided-sr">{r.done ? tr(', done', '，已完成') : tr(', not done yet', '，還沒完成')}</span></span>
                  <span className="goal-step-detail">{r.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          {onChangeGoal && <button type="button" className="goal-change" onClick={onChangeGoal}>{tr("Change goal", "更改目標")}</button>}
        </>
      )}
    </section>
  )
}
