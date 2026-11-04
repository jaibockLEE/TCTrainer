// Pure text and rows for the "Today's goal" slide. No React.
import { LESSON_RECALL_MINUTES, type GoalStatus } from '../lib/goal'

export interface GoalStepRow { id: 'reviews' | 'recall' | 'answers'; label: string; detail: string; done: boolean }

const s = (n: number) => (n === 1 ? '' : 's')

/** The three parts of the goal, in order, with short state lines. */
export function goalStepRows(status: GoalStatus, speakWriteAnswers: number): GoalStepRow[] {
  const { reviews, recall, answers } = status
  const rows: GoalStepRow[] = [
    {
      id: 'reviews', label: 'Review due words', done: reviews.ok,
      detail: reviews.ok ? (reviews.done ? `Done, ${reviews.done} reviewed` : 'Nothing due today') : `${reviews.left} review${s(reviews.left)} due${reviews.done ? `, ${reviews.done} done` : ''}`,
    },
    {
      id: 'recall', label: 'Speak, write or guided lesson', done: recall.ok,
      detail: recall.ok ? 'Done' : `${Math.round(recall.speakWrite * speakWriteAnswers)} of ${speakWriteAnswers} answers in Speaking or Writing, or a guided lesson (${LESSON_RECALL_MINUTES} min)`,
    },
    {
      id: 'answers', label: `${answers.goal} answers`, done: answers.ok,
      detail: `${answers.count} of ${answers.goal} answers today`,
    },
  ]
  // A day marked complete stays complete, so every part reads as done with it (later due cards or changed counts never undo it).
  return status.complete ? rows.map((r) => (r.done ? r : { ...r, done: true, detail: 'Done' })) : rows
}

/** The headline: "1 of 3 parts done", or "Goal met" once the day is complete. Never mentions losing or time left. */
export function goalSummary(status: GoalStatus): { title: string; line: string } {
  if (status.complete) return { title: 'Goal met', line: 'Day complete. Your streak is safe.' }
  const done = [status.reviews.ok, status.recall.ok, status.answers.ok].filter(Boolean).length
  return { title: `${done} of 3 parts done`, line: done === 0 ? 'A good place to start.' : "You're getting there." }
}
