// Which days count toward the streak, and the streak itself with earned
// freezes. Kept free of the word list and settings so the service worker can
// use it for notifications.
import type { DayRecord } from './db'

/** Days from this rule version on store whether they were complete (see progress.ts). */
export const DAY_RULE = 2
/** Completed days in a row that earn a streak freeze. */
export const FREEZE_EVERY = 7
/** Most freezes that can be saved up. */
export const MAX_FREEZES = 1
/** Answers in one exercise that counted a day under the old rule. */
const LEGACY_GOAL = 10

/**
 * Whether a day counts toward the streak. Days recorded before the current
 * rule keep the old one (any exercise done), so no one loses an earlier streak.
 */
export function dayCounts(day: DayRecord): boolean {
  if (day.rule === DAY_RULE) return !!day.complete
  return day.finished.length > 0 || Object.values(day.answers).some((n) => n >= LEGACY_GOAL)
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(y, m - 1, d + n)
  const pad = (x: number) => String(x).padStart(2, '0')
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
}

export interface Streak {
  /** Days in a row, including today if it counts, else up to yesterday. */
  streak: number
  best: number
  todayCounts: boolean
  /** Freezes saved up for a missed day. */
  freezes: number
  /** Missed days a freeze covered. */
  frozen: Set<string>
  /** Completed days toward the next freeze. */
  towardFreeze: number
}

/**
 * Walks every day from the first practice to `date`. Each FREEZE_EVERY
 * completed days in a row earn a freeze (up to MAX_FREEZES saved). A missed
 * day uses a saved freeze, if any, and the streak carries on without counting
 * that day; otherwise the streak resets. Today not done yet doesn't break it.
 */
export function streaks(counted: Set<string>, date: string): Streak {
  const todayCounts = counted.has(date)
  const frozen = new Set<string>()
  let streak = 0, best = 0, freezes = 0, toward = 0
  const first = [...counted].sort()[0]
  if (!first) return { streak: 0, best: 0, todayCounts, freezes: 0, frozen, towardFreeze: 0 }
  for (let d = first; d <= date; d = addDays(d, 1)) {
    if (counted.has(d)) {
      streak++
      best = Math.max(best, streak)
      if (++toward === FREEZE_EVERY) {
        freezes = Math.min(MAX_FREEZES, freezes + 1)
        toward = 0
      }
    } else if (d === date) {
      // Today isn't over yet.
    } else if (streak > 0 && freezes > 0) {
      freezes--
      frozen.add(d)
    } else {
      streak = 0
      toward = 0
    }
  }
  return { streak, best, todayCounts, freezes, frozen, towardFreeze: toward }
}
