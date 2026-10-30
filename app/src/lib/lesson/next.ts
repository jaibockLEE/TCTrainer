// Which guided lesson to suggest from the Home screen (pure; see components/GuidedPanel.tsx).
import type { LessonProgress } from '../db'
import { lessonKey } from '../vocab'
import type { LessonIndexEntry } from './load'

export interface NextGuided {
  entry: LessonIndexEntry
  /** 1-based place of the lesson among the guided lessons of its book, and how many there are. */
  position: number
  inBook: number
  /** Guided lessons completed at least once, overall. */
  completed: number
  /** Everything is completed: the suggestion is the weakest lesson to practice again. */
  allDone: boolean
}

export const sortIndex = (index: LessonIndexEntry[]) => [...index].sort((a, b) => a.book - b.book || a.lesson - b.lesson)

/**
 * The first uncompleted lesson in the ticked (active) lessons, else the
 * earliest uncompleted one. When all are completed, the one with the lowest
 * best accuracy (earliest on a tie), preferring ticked lessons.
 */
export function nextGuided(index: LessonIndexEntry[], progress: Map<string, LessonProgress>, active: string[]): NextGuided | null {
  const sorted = sortIndex(index)
  if (!sorted.length) return null
  const key = (e: LessonIndexEntry) => lessonKey(e.book, e.lesson)
  const isActive = (e: LessonIndexEntry) => active.includes(key(e))
  const open = sorted.filter((e) => !progress.has(key(e)))
  const completed = sorted.length - open.length
  let entry = open.find(isActive) ?? open[0]
  const allDone = !entry
  if (!entry) {
    const pool = sorted.some(isActive) ? sorted.filter(isActive) : sorted
    entry = pool.reduce((best, e) => ((progress.get(key(e))?.bestAccuracy ?? 0) < (progress.get(key(best))?.bestAccuracy ?? 0) ? e : best))
  }
  const book = sorted.filter((e) => e.book === entry.book)
  return { entry, position: book.indexOf(entry) + 1, inBook: book.length, completed, allDone }
}
