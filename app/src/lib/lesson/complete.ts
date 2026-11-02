// Guided-lesson persistence: the per-lesson record (runs, best accuracy, XP)
// and the daily-goal hook. Per-answer counting is progress.recordLessonAnswer;
// this module runs once when a lesson ends.
import { useEffect, useState } from 'react'
import { checkDayComplete, type Completion } from '../goal'
import { db, today, type LessonProgress } from '../db'
import { recordLessonAnswer, recordLessonRun } from '../progress'
import { notifyActivity } from '../sync'

export interface LessonResult {
  lessonId: string
  /** First-try correct / graded steps, 0-1. */
  accuracy: number
  /** XP for the whole run (added to the lesson's total). */
  xp: number
  /** XP not yet added to today's record through recordLessonAnswer (completion bonuses, or a negative correction when the repeat taper cut the run). Default 0. */
  bonusXp?: number
  /** Word ids missed in this run, with how many times. */
  missed?: Record<string, number>
}

/** Finished runs of this lesson on the local day of `now` (drives the repeat taper in lib/lesson/xp.ts). */
export function priorRunsToday(p: LessonProgress | undefined, now = new Date()): number {
  if (!p) return 0
  const date = today(now)
  if (p.runsToday) return p.runsToday.date === date ? p.runsToday.n : 0
  return today(p.completedAt) === date ? 1 : 0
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
    runsToday: { date: today(now), n: priorRunsToday(prev, now) + 1 },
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
  if (result.bonusXp) await recordLessonAnswer('lesson', 0, result.bonusXp, now, result.lessonId)
  notifyActivity() // a finished run: sync soon
  return checkDayComplete(now)
}

/**
 * Waits for the chained answer writes (GuidedLesson's `pending`) before the end-of-run summary reads the day,
 * but never longer than `ms`, so a stuck write cannot hold the summary. Resolves true when the writes settled
 * (failed or not), false on timeout; a write still in flight carries on and lands anyway.
 */
export async function settledWithin(writes: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), ms) })
  try {
    return await Promise.race([writes.then(() => true, () => true), timeout])
  } finally {
    clearTimeout(timer)
  }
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
