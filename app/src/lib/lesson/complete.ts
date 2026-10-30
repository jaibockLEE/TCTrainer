// Guided-lesson persistence: the per-lesson record (runs, best accuracy, XP)
// and the daily-goal hook. Per-answer counting is progress.recordLessonAnswer;
// this module runs once when a lesson ends.
import { useEffect, useState } from 'react'
import { checkDayComplete, type Completion } from '../goal'
import { db, type LessonProgress } from '../db'
import { recordLessonAnswer, recordLessonRun } from '../progress'

export interface LessonResult {
  lessonId: string
  /** First-try correct / graded steps, 0-1. */
  accuracy: number
  /** XP for the whole run (added to the lesson's total). */
  xp: number
  /** XP not yet added to today's record through recordLessonAnswer (completion bonuses). Default 0. */
  bonusXp?: number
  /** Word ids missed in this run, with how many times. */
  missed?: Record<string, number>
}

/** The lesson's record after one more finished run (pure). */
export function mergeLessonProgress(prev: LessonProgress | undefined, r: LessonResult, now: Date): LessonProgress {
  return {
    lessonId: r.lessonId,
    completedAt: now,
    runs: (prev?.runs ?? 0) + 1,
    bestAccuracy: Math.max(prev?.bestAccuracy ?? 0, r.accuracy),
    lastAccuracy: r.accuracy,
    xpTotal: (prev?.xpTotal ?? 0) + r.xp,
    missed: r.missed ?? {},
  }
}

/**
 * Records a finished run, then checks the daily goal once. Returns what to
 * celebrate if this run completed the day, otherwise null.
 */
export async function finishLesson(result: LessonResult, now = new Date()): Promise<Completion | null> {
  await db.transaction('rw', db.lessons, async () => {
    await db.lessons.put(mergeLessonProgress(await db.lessons.get(result.lessonId), result, now))
  })
  await recordLessonRun(now)
  if (result.bonusXp) await recordLessonAnswer('lesson', 0, result.bonusXp, now)
  return checkDayComplete(now)
}

/** Leaving a lesson early: nothing is marked complete, but the answers given may have completed the day. */
export function exitLesson(now = new Date()): Promise<Completion | null> {
  return checkDayComplete(now)
}

export async function getLessonProgress(lessonId: string): Promise<LessonProgress | undefined> {
  return db.lessons.get(lessonId)
}

/** All lesson records by id, for "Guided ✓" badges. Loaded once on mount. */
export function useLessonProgress(): Map<string, LessonProgress> {
  const [all, setAll] = useState<Map<string, LessonProgress>>(new Map())
  useEffect(() => {
    let live = true
    db.lessons.toArray().then((rows) => { if (live) setAll(new Map(rows.map((r) => [r.lessonId, r]))) }).catch(() => {})
    return () => { live = false }
  }, [])
  return all
}
