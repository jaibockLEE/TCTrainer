import { DAILY_GOALS, REVIEW_CAP, type DailyProgress } from '../lib/goal'
import { GOAL_ANSWERS } from '../lib/progress'
import { updateSettings } from '../lib/settings'
import { FREEZE_EVERY, MAX_FREEZES } from '../lib/streak'

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const GOAL_NAMES: Record<number, string> = { 20: 'Casual', 40: 'Regular', 60: 'Serious' }

function Step({ done, label, detail, progress, doneText = 'Done' }: { done: boolean; label: string; detail: string; progress: number; doneText?: string }) {
  return (
    <li className={`goal-step${done ? ' done' : ''}`}>
      <span className="goal-check" aria-hidden="true">{done ? '✓' : ''}</span>
      <span className="goal-step-text">
        <span className="goal-step-label">{label}</span>
        <span className="goal-step-detail">{done ? doneText : detail}</span>
        <span className="goal-step-bar" aria-hidden="true"><span style={{ width: `${Math.round(Math.min(1, progress) * 100)}%` }} /></span>
      </span>
    </li>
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

      <ul className="goal-steps" aria-label="Today's goal">
        <Step
          done={reviews.ok}
          label="Review due words"
          doneText={reviews.done ? `Done (${reviews.done} reviewed)` : 'Nothing due today'}
          detail={`${reviews.left} review${s(reviews.left)} due${reviews.done ? ` (${reviews.done} done)` : ''}`}
          progress={reviews.left + reviews.done ? Math.max(reviews.done / (reviews.done + reviews.left), reviews.done / REVIEW_CAP) : 1}
        />
        <Step
          done={recall.ok}
          label="Speak or write"
          detail={`${Math.round(recall.progress * GOAL_ANSWERS)} of ${GOAL_ANSWERS} answers in Speaking or Writing`}
          progress={recall.progress}
        />
        <Step
          done={answers.ok}
          label={`${answers.goal} answers`}
          detail={`${answers.count} of ${answers.goal} answers today`}
          progress={answers.count / answers.goal}
        />
      </ul>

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
