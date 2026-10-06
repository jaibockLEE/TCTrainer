// Daily goal and streak. An exercise counts as done for the day once the
// student answers GOAL_ANSWERS cards in it or finishes a session of it; a day
// counts towards the streak once any exercise is done.
import { db, today, type DayRecord, type Skill } from './db'
import { EXERCISES, exerciseOf, type Exercise } from './exercises'

export const GOAL_ANSWERS = 10

const emptyDay = (date: string): DayRecord => ({ date, answers: {}, finished: [] })

export async function recordAnswer(skill: Skill, now = new Date()) {
  const date = today(now)
  const exercise = exerciseOf(skill)
  await db.transaction('rw', db.days, async () => {
    const day = (await db.days.get(date)) ?? emptyDay(date)
    day.answers[exercise] = (day.answers[exercise] ?? 0) + 1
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

const dayCounts = (day: DayRecord | undefined) => EXERCISES.some((e) => exerciseProgress(day, e.id) >= 1)

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return today(new Date(y, m - 1, d + n))
}

/** Current and best streak, given the dates (YYYY-MM-DD) that count as practised. */
export function streaks(counted: Set<string>, date: string): { streak: number; best: number; todayCounts: boolean } {
  const todayCounts = counted.has(date)
  let streak = 0
  // Today not done yet doesn't break the streak; it runs up to yesterday.
  for (let d = todayCounts ? date : addDays(date, -1); counted.has(d); d = addDays(d, -1)) streak++

  let best = 0
  for (const d of counted) {
    if (counted.has(addDays(d, -1))) continue // only count runs from their first day
    let run = 0
    for (let x = d; counted.has(x); x = addDays(x, 1)) run++
    best = Math.max(best, run)
  }
  return { streak, best, todayCounts }
}

export interface DailyProgress {
  today: DayRecord
  /** Exercises done today. */
  done: Exercise[]
  /** Consecutive days with practice, including today if done, else up to yesterday. */
  streak: number
  best: number
  /** Whether today already counts towards the streak. */
  todayCounts: boolean
  /** The last seven days, oldest first. */
  week: { date: string; counted: boolean }[]
}

export async function dailyProgress(now = new Date()): Promise<DailyProgress> {
  const date = today(now)
  const days = new Map((await db.days.toArray()).map((d) => [d.date, d]))
  const day = days.get(date) ?? emptyDay(date)
  const counted = new Set([...days.values()].filter(dayCounts).map((d) => d.date))

  const { streak, best, todayCounts } = streaks(counted, date)

  const week = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(date, i - 6)
    return { date: d, counted: counted.has(d) }
  })
  return {
    today: day,
    done: EXERCISES.filter((e) => exerciseProgress(day, e.id) >= 1).map((e) => e.id),
    streak,
    best,
    todayCounts,
    week,
  }
}
