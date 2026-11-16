// After a flawless guided lesson, the next lesson in sequence joins the study list (the ticked lessons). Pure.
import { LESSON_SUMMARY } from '../l10n/lesson'
import { lessonKey } from '../vocab'
import type { LessonIndexEntry } from './load'
import { sortIndex } from './next'
import type { RunSummary } from './runner'

/**
 * The run was cleared without losing a heart. Defined on the finished summary:
 * - the lesson was completed (not left early);
 * - no restart ("start over") and no heart lost, and the learner did not choose "continue without hearts";
 * - with hearts switched off in Settings no heart can be lost, so no wrong answer at all stands in for it.
 * (Skipped speaking steps and handwriting do not count against it.)
 */
export function clearedWithoutLosingHeart(s: Pick<RunSummary, 'completed' | 'restarts' | 'heartsLost' | 'heartsEnabled' | 'heartsOff' | 'wrongAnswers'>): boolean {
  if (!s.completed || s.restarts > 0 || s.heartsOff) return false
  return s.heartsEnabled ? s.heartsLost === 0 : s.wrongAnswers === 0
}

/** The lesson after `doneKey` in book/lesson order (the order next.ts uses), crossing into the next book; null for the last one. */
export function nextLessonEntry(index: LessonIndexEntry[], doneKey: string): LessonIndexEntry | null {
  const sorted = sortIndex(index)
  const i = sorted.findIndex((e) => lessonKey(e.book, e.lesson) === doneKey)
  return i >= 0 ? (sorted[i + 1] ?? null) : null
}

/** The lesson to add to the study list after this run, or null (not flawless, last lesson, already ticked, not a known lesson). */
export function lessonToAutoTick(
  index: LessonIndexEntry[], doneKey: string, active: readonly string[], summary: Parameters<typeof clearedWithoutLosingHeart>[0],
  exists: (book: number, lesson: number) => boolean = () => true,
): LessonIndexEntry | null {
  if (!clearedWithoutLosingHeart(summary)) return null
  const next = nextLessonEntry(index, doneKey)
  if (!next || !exists(next.book, next.lesson)) return null
  return active.includes(lessonKey(next.book, next.lesson)) ? null : next
}

/** "Lesson 3", or "Book 2 lesson 1" when the lesson is in another book than the one just finished. */
export const tickedLabel = (next: Pick<LessonIndexEntry, 'book' | 'lesson'>, doneBook: number): string =>
  next.book === doneBook ? LESSON_SUMMARY.lesson(next.lesson) : LESSON_SUMMARY.bookLesson(next.book, next.lesson)
