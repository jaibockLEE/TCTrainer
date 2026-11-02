// Per-day records of what the student did: answers per exercise and finished
// sessions. What makes a day complete is in goal.ts; the streak in streak.ts.
import { db, today, type DayRecord, type Skill } from './db'
import { exerciseOf, type Exercise } from './exercises'
import { DAY_RULE } from './streak'
import { creditXp } from './xp/award'
import { notifyXpChanged } from './xp/events'

/** Answers in one exercise that count it as done for the day (as does finishing a session). */
export const GOAL_ANSWERS = 10

export const emptyDay = (date: string): DayRecord => ({ date, answers: {}, finished: [], rule: DAY_RULE, complete: false })

export async function recordAnswer(skill: Skill, now = new Date()) {
  const date = today(now)
  const exercise = exerciseOf(skill)
  await db.transaction('rw', db.days, async () => {
    const day = (await db.days.get(date)) ?? emptyDay(date)
    day.answers[exercise] = (day.answers[exercise] ?? 0) + 1
    await db.days.put(day)
  })
}

/**
 * Guided-lesson answers (`lesson`, or `speaking` for speak-line steps) and XP
 * for the day (the quiet cap applies; a negative xp is a correction). `lessonId` attributes the XP to a chapter for the Focus leaderboard. Answers rated through rate() are counted there already.
 */
export async function recordLessonAnswer(kind: 'lesson' | 'speaking', n: number, xp: number, now = new Date(), lessonId?: string) {
  const date = today(now)
  let credited = 0
  await db.transaction('rw', db.days, async () => {
    const day = (await db.days.get(date)) ?? emptyDay(date)
    day.answers[kind] = (day.answers[kind] ?? 0) + n
    try { credited = creditXp(day, 'lesson', xp, lessonId) } catch { /* XP is best effort */ }
    await db.days.put(day)
  })
  if (credited !== 0) notifyXpChanged()
}

/** Adds active guided-lesson time to the day. */
export async function recordLessonTime(ms: number, now = new Date()) {
  if (!(ms > 0)) return
  const date = today(now)
  await db.transaction('rw', db.days, async () => {
    const day = (await db.days.get(date)) ?? emptyDay(date)
    day.lessonMs = (day.lessonMs ?? 0) + Math.round(ms)
    await db.days.put(day)
  })
}

/** Notes a finished guided-lesson run on the day. */
export async function recordLessonRun(now = new Date()) {
  const date = today(now)
  await db.transaction('rw', db.days, async () => {
    const day = (await db.days.get(date)) ?? emptyDay(date)
    day.lessonRuns = (day.lessonRuns ?? 0) + 1
    await db.days.put(day)
  })
}

export async function recordFinished(exercise: Exercise, now = new Date()) {
  const date = today(now)
  await db.transaction('rw', db.days, async () => {
    const day = (await db.days.get(date)) ?? emptyDay(date)
    if (!day.finished.includes(exercise)) day.finished.push(exercise)
    await db.days.put(day)
  })
}

/** How far along an exercise is today, 0–1 (1 = done). */
export function exerciseProgress(day: DayRecord | undefined, exercise: Exercise): number {
  if (!day) return 0
  if (day.finished.includes(exercise)) return 1
  return Math.min(1, (day.answers[exercise] ?? 0) / GOAL_ANSWERS)
}

export { addDays, streaks } from './streak'
