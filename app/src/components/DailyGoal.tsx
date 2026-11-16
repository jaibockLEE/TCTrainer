import { useState } from 'react'
import { wasFull } from '../lib/barMemory'
import { today } from '../lib/db'
import { LESSON_RECALL_MINUTES, goalFractions, overallFraction, type DailyProgress, type GoalStatus } from '../lib/goal'
import { GOAL_ANSWERS } from '../lib/progress'
import { AnimatedBar } from './AnimatedBar'
import { tr } from '../lib/i18n'

function Step({ id, done, label, detail, progress, doneText = tr('Done', '完成') }: { id: string; done: boolean; label: string; detail: string; progress: number; doneText?: string }) {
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
  return m < 1 ? tr('under 1 min', '不到 1 分鐘') : tr(`${m} min`, `${m} 分鐘`)
}

/** The three parts of today's goal, with bars that fill up as they're shown. */
export function GoalSteps({ status }: { status: GoalStatus }) {
  const { reviews, recall, answers } = status
  const fraction = goalFractions(status)
  const date = today()
  const s = (n: number) => (n === 1 ? '' : 's')
  return (
    <ul className="goal-steps" aria-label={tr("Today's goal", '今天的目標')}>
      <Step
        id={`${date}:reviews`}
        done={reviews.ok}
        label={tr('Review your due words', '複習到期單字')}
        doneText={reviews.done ? tr(`Done (${reviews.done} reviewed)`, `完成（複習了 ${reviews.done} 個）`) : tr('Nothing due today', '今天沒有到期的字')}
        detail={tr(`${reviews.left} review${s(reviews.left)} due${reviews.done ? ` (${reviews.done} done)` : ''}`, `${reviews.left} 個到期${reviews.done ? `（完成 ${reviews.done} 個）` : ''}`)}
        progress={fraction.reviews}
      />
      <Step
        id={`${date}:recall`}
        done={recall.ok}
        label={tr('Speak, write or do a lesson', '口說、書寫或上一課')}
        doneText={recall.lessonRuns > 0
          ? tr('Done (lesson finished)', '完成（上完一課）')
          : recall.lessonMs >= LESSON_RECALL_MINUTES * 60_000 ? tr(`Done (${LESSON_RECALL_MINUTES} min of lessons)`, `完成（上課 ${LESSON_RECALL_MINUTES} 分鐘）`) : tr('Done', '完成')}
        detail={tr(`${Math.round(recall.speakWrite * GOAL_ANSWERS)} of ${GOAL_ANSWERS} answers in Speaking or Writing. Or finish a lesson, or do ${LESSON_RECALL_MINUTES} min of one (Lessons: ${lessonMinutesText(recall.lessonMs)} today).`,
          `口說或書寫 ${Math.round(recall.speakWrite * GOAL_ANSWERS)} / ${GOAL_ANSWERS} 個答案。或上完一課，或上課 ${LESSON_RECALL_MINUTES} 分鐘（今天上課：${lessonMinutesText(recall.lessonMs)}）。`)}
        progress={fraction.recall}
      />
      <Step
        id={`${date}:answers`}
        done={answers.ok}
        label={tr(`${answers.goal} answers`, `${answers.goal} 個答案`)}
        detail={tr(`${answers.count} of ${answers.goal} answers today`, `今天 ${answers.count} / ${answers.goal} 個答案`)}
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
      <h2>{tr("Today's goal", '今天的目標')}</h2>
      <AnimatedBar id={`${today()}:overall`} value={overallFraction(status)} className="overall" />
      <GoalSteps status={status} />
      <p className="goal-message" role="status">
        {status.complete ? tr('Day complete! Your streak is safe.', '今天完成了！連續天數保住了。') : tr(`${left} part${left === 1 ? '' : 's'} of today's goal left. You're getting there!`, `今天的目標還剩 ${left} 部分，快完成了！`)}
      </p>
    </div>
  )
}
