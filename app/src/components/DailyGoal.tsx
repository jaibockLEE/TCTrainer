import { useState } from 'react'
import { wasFull } from '../lib/barMemory'
import { today } from '../lib/db'
import { LESSON_RECALL_MINUTES, goalFractions, overallFraction, type DailyProgress, type GoalStatus } from '../lib/goal'
import { GOAL_ANSWERS } from '../lib/progress'
import { AnimatedBar } from './AnimatedBar'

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
