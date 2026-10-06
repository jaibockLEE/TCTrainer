import { EXERCISES } from '../lib/exercises'
import { exerciseProgress, GOAL_ANSWERS, type DailyProgress } from '../lib/progress'

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** Today's goal (every exercise at least once) and the daily streak. */
export function DailyGoal({ progress }: { progress: DailyProgress | null }) {
  if (!progress) return <div className="panel daily-goal" aria-busy="true" />
  const { today, done, streak, best, todayCounts, week } = progress
  const complete = done.length === EXERCISES.length

  const message = complete
    ? `Daily goal complete! Come back tomorrow to keep your streak going.`
    : todayCounts
      ? `${EXERCISES.length - done.length} more to finish today's goal.`
      : streak > 0
        ? `Practise today to keep your ${streak}-day streak.`
        : 'Do any exercise to start a streak.'

  return (
    <div className={`panel daily-goal${complete ? ' complete' : ''}`}>
      <div className="goal-head">
        <div>
          <h2>Today's goal</h2>
          <p className="goal-count">{done.length} of {EXERCISES.length} exercises</p>
        </div>
        <div className={`streak${todayCounts ? ' lit' : ''}`} title={`Best streak: ${best} day${best === 1 ? '' : 's'}`}>
          <span className="flame" aria-hidden="true">🔥</span>
          <span className="streak-days">{streak}</span>
          <span className="streak-label">day{streak === 1 ? '' : 's'}</span>
        </div>
      </div>

      <div className="goal-bar" role="list" aria-label="Exercises done today">
        {EXERCISES.map((e) => {
          const p = exerciseProgress(today, e.id)
          return (
            <div
              key={e.id}
              role="listitem"
              className={`goal-seg${p >= 1 ? ' done' : ''}`}
              aria-label={`${e.name}: ${p >= 1 ? 'done' : `${Math.round(p * GOAL_ANSWERS)} of ${GOAL_ANSWERS}`}`}
            >
              <span className="goal-fill" style={{ width: `${p * 100}%` }} />
              <span className="goal-icon" lang="zh-TW" aria-hidden="true">{e.icon}</span>
            </div>
          )
        })}
      </div>

      <p className="goal-message">{message}</p>

      <div className="week" aria-label="Practice in the last seven days">
        {week.map((d, i) => {
          const [y, m, day] = d.date.split('-').map(Number)
          const isToday = i === week.length - 1
          return (
            <span key={d.date} className={`week-day${d.counted ? ' on' : ''}${isToday ? ' today' : ''}`} title={d.date}>
              <span className="dot" aria-hidden="true">{d.counted ? '✓' : ''}</span>
              {WEEKDAY[new Date(y, m - 1, day).getDay()]}
            </span>
          )
        })}
      </div>
      <p className="note small">An exercise counts once you answer {GOAL_ANSWERS} cards or finish a session.</p>
    </div>
  )
}
