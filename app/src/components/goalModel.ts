// Pure text and rows for the "Today's goal" slide. No React.
import { LESSON_RECALL_MINUTES, type GoalStatus } from '../lib/goal'
import { tr } from '../lib/i18n'

export interface GoalStepRow { id: 'reviews' | 'recall' | 'answers'; label: string; detail: string; done: boolean }

const s = (n: number) => (n === 1 ? '' : 's')

/** The three parts of the goal, in order, with short state lines. */
export function goalStepRows(status: GoalStatus, speakWriteAnswers: number): GoalStepRow[] {
  const { reviews, recall, answers } = status
  const rows: GoalStepRow[] = [
    {
      id: 'reviews', label: tr('Review your due words', '複習到期單字'), done: reviews.ok,
      detail: reviews.ok
        ? (reviews.done ? tr(`Done, ${reviews.done} reviewed`, `完成，複習了 ${reviews.done} 個`) : tr('Nothing due today', '今天沒有到期的字'))
        : tr(`${reviews.left} review${s(reviews.left)} due${reviews.done ? `, ${reviews.done} done` : ''}`, `${reviews.left} 個到期${reviews.done ? `，完成 ${reviews.done} 個` : ''}`),
    },
    {
      id: 'recall', label: tr('Speak, write or do a lesson', '口說、書寫或上一課'), done: recall.ok,
      detail: recall.ok
        ? tr('Done', '完成')
        : tr(`${Math.round(recall.speakWrite * speakWriteAnswers)} of ${speakWriteAnswers} answers in Speaking or Writing, or a lesson (${LESSON_RECALL_MINUTES} min)`,
          `口說或書寫 ${Math.round(recall.speakWrite * speakWriteAnswers)} / ${speakWriteAnswers} 個答案，或上課（${LESSON_RECALL_MINUTES} 分鐘）`),
    },
    {
      id: 'answers', label: tr(`${answers.goal} answers`, `${answers.goal} 個答案`), done: answers.ok,
      detail: tr(`${answers.count} of ${answers.goal} answers today`, `今天 ${answers.count} / ${answers.goal} 個答案`),
    },
  ]
  // A day marked complete stays complete, so every part reads as done with it (later due cards or changed counts never undo it).
  return status.complete ? rows.map((r) => (r.done ? r : { ...r, done: true, detail: tr('Done', '完成') })) : rows
}

/** The headline: "1 of 3 parts done", or "Goal met" once the day is complete. Never mentions losing or time left. */
export function goalSummary(status: GoalStatus): { title: string; line: string } {
  if (status.complete) return { title: tr('Goal met', '目標達成'), line: tr('Day complete. Your streak is safe.', '今天完成了，連續天數保住了。') }
  const done = [status.reviews.ok, status.recall.ok, status.answers.ok].filter(Boolean).length
  return { title: tr(`${done} of 3 parts done`, `完成 ${done} / 3 部分`), line: done === 0 ? tr('A good place to start.', '從這裡開始很好。') : tr("You're getting there.", '快完成了。') }
}
