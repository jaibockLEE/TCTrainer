import { useState } from 'react'
import { wasFull } from '../lib/barMemory'
import { today } from '../lib/db'
import { DAILY_GOALS, LESSON_RECALL_MINUTES, goalFractions, overallFraction, type DailyProgress, type GoalStatus } from '../lib/goal'
import { GOAL_ANSWERS } from '../lib/progress'
import { updateSettings } from '../lib/settings'
import { FREEZE_EVERY, MAX_FREEZES } from '../lib/streak'
import { AnimatedBar } from './AnimatedBar'

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const GOAL_NAMES: Record<number, string> = { 20: 'Casual', 40: 'Regular', 60: 'Serious' }

function Step({ id, done, label, detail, progress, doneText = 'Done' }: { id: string; done: boolean; label: string; detail: string; progress: number; doneText?: string }) {
  // A step that finishes since its bar was last shown gets a pop when the bar fills.
  const [justDone] = useState(() => done && !wasFull(id))
  return (
    <li className={`goal-step${done ? ' done' : ''}${justDone ? ' just-done' : ''}`}>
      <span className="goal-check" aria-hidden="true">{done ? '✓' : ''}</span>
      <span className="goal-step-text">
        <span className="goal-step-label">{label}</span>
        <span className="goal-step-detail">{done ? doneText : detail}</span>
        <AnimatedBar id={id} value={done ? 1 : progress} />
      </span>
    </li>
  )
}

/** Active lesson time as "under 1 min" / "3 min". */
export function lessonMinutesText(ms: number): string {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? 'under 1 min' : `${m} min`
}

/** The three parts of today's goal, with bars that fill up as they're shown. */
export function GoalSteps({ status }: { status: GoalStatus }) {
  const { reviews, recall, answers } = status
  const fraction = goalFractions(status)
  const date = today()
  const s = (n: number) => (n === 1 ? '' : 's')
  return (
    <ul className="goal-steps" aria-label="Today's goal">
      <Step
        id={`${date}:reviews`}
        done={reviews.ok}
        label="Review due words"
        doneText={reviews.done ? `Done (${reviews.done} reviewed)` : 'Nothing due today'}
        detail={`${reviews.left} review${s(reviews.left)} due${reviews.done ? ` (${reviews.done} done)` : ''}`}
        progress={fraction.reviews}
      />
      <Step
        id={`${date}:recall`}
        done={recall.ok}
        label="Speak, write or guided lesson"
        doneText={recall.lessonRuns > 0 ? 'Done (guided lesson finished)' : recall.lessonMs >= LESSON_RECALL_MINUTES * 60_000 ? `Done (${LESSON_RECALL_MINUTES} min of guided lessons)` : 'Done'}
        detail={`${Math.round(recall.speakWrite * GOAL_ANSWERS)} of ${GOAL_ANSWERS} answers in Speaking or Writing. Or finish a guided lesson, or do ${LESSON_RECALL_MINUTES} min of one (Guided lessons: ${lessonMinutesText(recall.lessonMs)} today).`}
        progress={fraction.recall}
      />
      <Step
        id={`${date}:answers`}
        done={answers.ok}
        label={`${answers.goal} answers`}
        detail={`${answers.count} of ${answers.goal} answers today`}
        progress={fraction.answers}
      />
    </ul>
  )
}

/** After a set of cards: today's goal, with the bars filling up to show what the set added. */
export function GoalRecap({ progress }: { progress: DailyProgress }) {
  const { status } = progress
  const left = [status.reviews.ok, status.recall.ok, status.answers.ok].filter((ok) => !ok).length
  return (
    <div className={`panel goal-recap${status.complete ? ' complete' : ''}`}>
      <h3>Today's goal</h3>
      <AnimatedBar id={`${today()}:overall`} value={overallFraction(status)} className="overall" />
      <GoalSteps status={status} />
      <p className="goal-message" role="status">
        {status.complete ? 'Day complete! Your streak is safe.' : `${left} part${left === 1 ? '' : 's'} of today's goal left. You're getting there!`}
      </p>
    </div>
  )
}

/** Today's goal (reviews, a recall exercise, the student's number of answers) and the streak. */
export function DailyGoal({ progress }: { progress: DailyProgress | null }) {
  if (!progress) return <div className="panel daily-goal" aria-busy="true" />
  const { status, streak, best, todayCounts, week, freezes, towardFreeze, goalChosen } = progress
  const { reviews, recall, answers, complete } = status
  const stepsDone = [reviews.ok, recall.ok, answers.ok].filter(Boolean).length
  const s = (n: number) => (n === 1 ? '' : 's')

  const message = complete
    ? 'Day complete! Come back tomorrow to keep your streak going.'
    : streak > 0
      ? `Finish today's goal to keep your ${streak}-day streak.`
      : "Finish today's goal to start a streak."

  return (
    <div className={`panel daily-goal${complete ? ' complete' : ''}`}>
      <div className="goal-head">
        <div>
          <h2>Today's goal</h2>
          <p className="goal-count">{stepsDone} of 3 done</p>
        </div>
        <div className="streak-box">
          <div className={`streak${todayCounts ? ' lit' : ''}`} title={`Best streak: ${best} day${s(best)}`}>
            <span className="flame" aria-hidden="true">🔥</span>
            <span className="streak-days">{streak}</span>
            <span className="streak-label">day{s(streak)}</span>
          </div>
          {freezes > 0 && (
            <span className="freeze-badge" title="A streak freeze covers one missed day">
              <span aria-hidden="true">❄</span> {freezes} saved
            </span>
          )}
        </div>
      </div>

      {!goalChosen && (
        <div className="goal-picker" role="group" aria-labelledby="goal-picker-title">
          <p id="goal-picker-title" className="goal-picker-title">How many answers a day will you aim for?</p>
          <div className="goal-picker-options">
            {DAILY_GOALS.map((g) => (
              <button key={g} className="secondary" onClick={() => updateSettings({ dailyGoal: g })}>
                <strong>{g}</strong> <small>{GOAL_NAMES[g]}</small>
              </button>
            ))}
          </div>
          <p className="note small">You can change it later in Settings.</p>
        </div>
      )}

      <AnimatedBar id={`${today()}:overall`} value={overallFraction(status)} className="overall" />
      <GoalSteps status={status} />

      <p className="goal-message" role="status">{message}</p>

      <div className="week" aria-label="Completed days in the last week">
        {week.map((d, i) => {
          const [y, m, day] = d.date.split('-').map(Number)
          const isToday = i === week.length - 1
          const state = d.counted ? 'complete' : d.frozen ? 'covered by a streak freeze' : 'not complete'
          return (
            <span key={d.date} className={`week-day${d.counted ? ' on' : ''}${d.frozen ? ' frozen' : ''}${isToday ? ' today' : ''}`} title={d.date} aria-label={`${d.date}: ${state}`}>
              <span className="dot" aria-hidden="true">{d.counted ? '✓' : d.frozen ? '❄' : ''}</span>
              <span aria-hidden="true">{WEEKDAY[new Date(y, m - 1, day).getDay()]}</span>
            </span>
          )
        })}
      </div>
      <p className="note small">
        {freezes >= MAX_FREEZES
          ? 'Streak freeze saved: one missed day won’t break your streak.'
          : `${FREEZE_EVERY - towardFreeze} more complete day${s(FREEZE_EVERY - towardFreeze)} in a row earn${FREEZE_EVERY - towardFreeze === 1 ? 's' : ''} a streak freeze, which covers one missed day.`}
      </p>
    </div>
  )
}
