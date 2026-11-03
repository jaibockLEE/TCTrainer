// Which guided lesson to suggest from the Home screen (pure; see components/StudyCarousel.tsx).
import type { LessonProgress } from '../db'
import { lessonKey } from '../vocab'
import type { LessonIndexEntry } from './load'
import { usable, type ResumeInfo } from './resume'

export interface NextGuided {
  entry: LessonIndexEntry
  /** 1-based place of the lesson among the guided lessons of its book, and how many there are. */
  position: number
  inBook: number
  /** Guided lessons completed at least once, overall. */
  completed: number
  /** Everything is completed: the suggestion is the weakest lesson to practice again. */
  allDone: boolean
  /** The suggested lesson has a run in progress (the button says Resume). */
  resume?: ResumeInfo
}

export const sortIndex = (index: LessonIndexEntry[]) => [...index].sort((a, b) => a.book - b.book || a.lesson - b.lesson)

/**
 * The lesson right after the most recently completed one, in book/lesson order
 * (the ticked lessons are ignored). If that one is already completed, the first
 * uncompleted lesson after it, then the earliest uncompleted one overall. With
 * no history: the first lesson of the first book that has a ticked lesson, else
 * the very first. When everything is completed, the lesson with the lowest best
 * accuracy (earliest on a tie). A run in progress always comes first.
 */
export function nextGuided(index: LessonIndexEntry[], progress: Map<string, LessonProgress>, active: string[], runs?: ReadonlyMap<string, ResumeInfo>, now = Date.now()): NextGuided | null {
  const sorted = sortIndex(index)
  if (!sorted.length) return null
  const key = (e: LessonIndexEntry) => lessonKey(e.book, e.lesson)
  // A run in progress comes first (the most recently saved one), so Continue picks up where the student left.
  let resumeEntry: LessonIndexEntry | undefined
  for (const e of sorted) {
    const info = runs?.get(key(e))
    if (usable(info, e.bytes, now) && (!resumeEntry || info.savedAt > runs!.get(key(resumeEntry))!.savedAt)) resumeEntry = e
  }
  const isDone = (e: LessonIndexEntry) => progress.has(key(e))
  const completed = sorted.filter(isDone).length
  let last = -1
  let lastAt = -Infinity
  sorted.forEach((e, i) => {
    const t = new Date(progress.get(key(e))?.completedAt ?? 0).getTime()
    if (isDone(e) && t >= lastAt) { last = i; lastAt = t }
  })
  let entry: LessonIndexEntry | undefined = resumeEntry
  if (!entry) {
    if (last < 0) {
      const firstBook = Math.min(...sorted.filter((e) => active.includes(key(e))).map((e) => e.book))
      entry = sorted.find((e) => e.book === firstBook) ?? sorted[0]
    } else {
      entry = sorted.slice(last + 1).find((e) => !isDone(e)) ?? sorted.find((e) => !isDone(e))
    }
  }
  const allDone = !entry
  if (!entry) {
    entry = sorted.reduce((best, e) => ((progress.get(key(e))?.bestAccuracy ?? 0) < (progress.get(key(best))?.bestAccuracy ?? 0) ? e : best))
  }
  const book = sorted.filter((e) => e.book === entry.book)
  return { entry, position: book.indexOf(entry) + 1, inBook: book.length, completed, allDone, ...(resumeEntry ? { resume: runs!.get(key(resumeEntry)) } : {}) }
}
