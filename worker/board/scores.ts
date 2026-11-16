// Weekly scores: recomputed on the server from the user's synced `days` pages (never trusted from the client),
// clamped and cross-checked with the plausibility rules in shared/plausibility.ts.
import {
  clampDayLessonXp,
  clampWeeklyXp,
  dayXpVsReviews,
  maxPlausibleDayXp,
  pageNumber,
  reviewRatePlausible,
  type DaysPage,
  type ReviewRow,
  type SyncDay,
} from '../../shared'
import type { Db, Stmt } from '../db'

const DAY_MS = 24 * 60 * 60 * 1000

// ---------------------------------------------------------------- date-string arithmetic (same as app/src/lib/xp/weekly.ts)

const pad2 = (n: number) => (n < 10 ? '0' : '') + n
const utcOf = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d)
}
const fromUtc = (t: number): string => {
  const d = new Date(t)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

/** Calendar arithmetic on YYYY-MM-DD strings (UTC, so DST never matters). */
export const addDaysStr = (date: string, n: number): string => fromUtc(utcOf(date) + n * DAY_MS)

/** 0 = Monday .. 6 = Sunday. */
const dayIndexOf = (date: string): number => (new Date(utcOf(date)).getUTCDay() + 6) % 7

/** The Monday (YYYY-MM-DD) of the week containing the date. */
export const weekStartOf = (date: string): string => addDaysStr(date, -dayIndexOf(date))

/** The Monday of the current week for a clock reading (ms), by the UTC calendar date. */
export const currentWeek = (now: number): string => weekStartOf(fromUtc(now))

/** Local dates run from UTC-12 to UTC+14: the latest calendar date anywhere right now, and its week. */
const latestDate = (now: number): string => fromUtc(now + 14 * 3600_000)
const earliestDate = (now: number): string => fromUtc(now - 12 * 3600_000)
export const latestWeek = (now: number): string => weekStartOf(latestDate(now))

/**
 * The week a viewer is in by their OWN calendar. XP is recorded by local date, so a board that turned over at Monday
 * 00:00 UTC showed an empty week to everyone west of UTC (Sunday evening in America: nobody has a Monday yet) and hid the
 * newest Monday from everyone east of it. `today` is the viewer's local date (YYYY-MM-DD), accepted only when it is a date
 * that exists somewhere on Earth right now; otherwise (missing, malformed, a clock far off) the UTC week.
 */
export function viewerWeek(now: number, today: string | null | undefined): string {
  if (!today || !isDateString(today) || today < earliestDate(now) || today > latestDate(now)) return currentWeek(now)
  return weekStartOf(today)
}

/** A real calendar date in YYYY-MM-DD form. */
export const isDateString = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(utcOf(s)) === s

export const isMonday = (s: string): boolean => isDateString(s) && dayIndexOf(s) === 0

// ---------------------------------------------------------------- pure computation

export interface WeekScore {
  xp: number
  activeDays: number
  flagged: boolean
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

/** XP a day claims: its own total or the sum of its sources, whichever is larger (the same rule the day merge uses). */
function dayXp(d: SyncDay): number {
  const by = d.xpBy && typeof d.xpBy === 'object' ? Object.values(d.xpBy).reduce<number>((s, v) => s + Math.max(0, num(v)), 0) : 0
  return Math.max(0, num(d.xp), by)
}

function hasActivity(d: SyncDay): boolean {
  if (dayXp(d) > 0) return true
  const a = d.answers
  return !!a && typeof a === 'object' && Object.values(a).some((v) => num(v) > 0)
}

/** Review timestamps are UTC while days are local: a day gets the reviews of a generous 50 h window around it. */
function reviewsNear(rows: readonly ReviewRow[], date: string): ReviewRow[] {
  const from = utcOf(date) - 14 * 3600_000
  const to = utcOf(date) + DAY_MS + 12 * 3600_000
  return rows.filter((r) => typeof r[3] === 'number' && r[3] >= from && r[3] < to)
}

/**
 * Scores for the given Mondays. `days` maps date -> day (all months merged). `reviews` is the user's recent review
 * rows, or null when none are known: the review cross-checks then stay off (nothing proves them wrong), and so do they
 * for a day outside the span the known reviews cover.
 */
export function computeWeeklyScores(
  days: Record<string, SyncDay>,
  reviews: readonly ReviewRow[] | null,
  weeks: readonly string[],
): Map<string, WeekScore> {
  let lo = Infinity
  let hi = -Infinity
  for (const r of reviews ?? []) {
    if (typeof r[3] !== 'number') continue
    lo = Math.min(lo, r[3])
    hi = Math.max(hi, r[3])
  }
  const covered = (date: string) => reviews !== null && reviews.length > 0 && utcOf(date) + DAY_MS + 12 * 3600_000 > lo - DAY_MS && utcOf(date) - 14 * 3600_000 < hi + DAY_MS
  const out = new Map<string, WeekScore>()
  for (const week of weeks) {
    const daily: number[] = []
    let active = 0
    let flagged = false
    for (let i = 0; i < 7; i++) {
      const date = addDaysStr(week, i)
      const d = days[date]
      if (!d || typeof d !== 'object') {
        daily.push(0)
        continue
      }
      daily.push(dayXp(d))
      if (hasActivity(d)) active++
      if (covered(date) && dayXp(d) > 0) {
        const near = reviewsNear(reviews!, date)
        const by = d.xpBy && typeof d.xpBy === 'object' ? (d.xpBy as Record<string, number>) : undefined
        if (!dayXpVsReviews({ xp: dayXp(d), xpBy: by, lessonRuns: num(d.lessonRuns) }, near.length).ok) flagged = true
      }
    }
    if (reviews && reviews.length) {
      const weekRows = reviews.filter((r) => typeof r[3] === 'number' && r[3] >= utcOf(week) - 14 * 3600_000 && r[3] < utcOf(week) + 7 * DAY_MS + 12 * 3600_000)
      if (weekRows.length && !reviewRatePlausible(weekRows).ok) flagged = true
    }
    out.set(week, { xp: clampWeeklyXp(daily), activeDays: active, flagged })
  }
  return out
}

// ---------------------------------------------------------------- per-lesson weeks (Focus leaderboard)

/** lesson id -> XP, for one week. */
export type LessonWeek = Map<string, number>

/**
 * XP per lesson for the given Mondays, from the synced days' `xpByLesson`. Each day is cleaned and clamped by
 * clampDayLessonXp against the day's own (plausibility-clamped) XP, so a week's lesson XP can never exceed the week's
 * score. Weeks with nothing map to an empty Map.
 */
export function computeLessonWeeks(days: Record<string, SyncDay>, weeks: readonly string[]): Map<string, LessonWeek> {
  const max = maxPlausibleDayXp()
  const out = new Map<string, LessonWeek>()
  for (const week of weeks) {
    const sum: LessonWeek = new Map()
    for (let i = 0; i < 7; i++) {
      const d = days[addDaysStr(week, i)]
      if (!d || typeof d !== 'object') continue
      const clamped = clampDayLessonXp(d.xpByLesson, Math.min(max, dayXp(d)))
      for (const [lesson, xp] of Object.entries(clamped)) sum.set(lesson, (sum.get(lesson) ?? 0) + xp)
    }
    out.set(week, sum)
  }
  return out
}

// ---------------------------------------------------------------- database

/**
 * The weeks that stay writable: the current one and the two before it, plus the next one while it has already begun
 * somewhere (a viewer east of UTC can be in it, see viewerWeek). Older weeks are immutable.
 */
export const writableWeeks = (now: number): string[] => {
  const cur = currentWeek(now)
  const late = latestWeek(now)
  return [addDaysStr(cur, -14), addDaysStr(cur, -7), cur, ...(late !== cur ? [late] : [])]
}

const parse = (data: unknown): unknown => {
  try {
    return typeof data === 'string' ? JSON.parse(data) : null
  } catch {
    return null
  }
}

/**
 * Recomputes the user's per-lesson weekly XP and upserts / deletes only the rows that changed (an unchanged push writes
 * nothing). Returns how many statements were written.
 */
export async function recomputeLessonWeeks(db: Db, userId: string, days: Record<string, SyncDay>, weeks: readonly string[], now: number): Promise<number> {
  const computed = computeLessonWeeks(days, weeks)
  const existing = await db
    .prepare(`SELECT week, lesson_id, xp FROM user_lesson_weeks WHERE user_id = ? AND week IN (${weeks.map(() => '?').join(',')})`)
    .bind(userId, ...weeks)
    .all<{ week: string; lesson_id: string; xp: number }>()
  const have = new Map(existing.results.map((r) => [`${r.week}|${r.lesson_id}`, r.xp]))
  const stmts: Stmt[] = []
  for (const [week, lessons] of computed) {
    for (const [lesson, xp] of lessons) {
      if (have.get(`${week}|${lesson}`) === xp) continue
      stmts.push(
        db
          .prepare(
            `INSERT INTO user_lesson_weeks (user_id, week, lesson_id, xp, updated) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id, week, lesson_id) DO UPDATE SET xp = excluded.xp, updated = excluded.updated`,
          )
          .bind(userId, week, lesson, xp, now),
      )
    }
  }
  for (const key of have.keys()) {
    const [week, lesson] = key.split('|') as [string, string]
    if (computed.get(week)?.has(lesson)) continue
    stmts.push(db.prepare('DELETE FROM user_lesson_weeks WHERE user_id = ? AND week = ? AND lesson_id = ?').bind(userId, week, lesson))
  }
  if (stmts.length) await db.batch(stmts)
  return stmts.length
}

/**
 * Recomputes the user's scores for the current and previous two weeks from the synced pages and upserts the rows that
 * changed (so an unchanged push writes nothing). Returns how many score rows were written. The per-lesson weekly XP of
 * the Focus leaderboard is refreshed from the same pages (best effort: a missing table never fails the scores).
 */
export async function recomputeWeeklyScores(db: Db, userId: string, now: number): Promise<number> {
  const weeks = writableWeeks(now)
  const first = weeks[0]!
  const last = addDaysStr(weeks[2]!, 6)
  const months = [...new Set([first, addDaysStr(first, 14), last].map((d) => d.slice(0, 7)))]
  const nums = months.map((m) => pageNumber('days', m))
  const pages = await db
    .prepare(`SELECT data FROM pages WHERE user_id = ? AND kind = 'days' AND page IN (${nums.map(() => '?').join(',')})`)
    .bind(userId, ...nums)
    .all<{ data: string }>()
  const days: Record<string, SyncDay> = {}
  for (const p of pages.results) {
    const page = parse(p.data) as DaysPage | null
    if (page && typeof page === 'object' && page.days && typeof page.days === 'object') Object.assign(days, page.days)
  }
  const anyXp = Object.values(days).some((d) => d && typeof d === 'object' && hasActivity(d))

  let reviews: ReviewRow[] | null = null
  if (anyXp) {
    const chunks = await db
      .prepare("SELECT data FROM pages WHERE user_id = ? AND kind = 'reviews' ORDER BY seq DESC LIMIT 12")
      .bind(userId)
      .all<{ data: string }>()
    const rows: ReviewRow[] = []
    for (const c of chunks.results) {
      const chunk = parse(c.data) as { rows?: unknown } | null
      if (chunk && Array.isArray(chunk.rows)) for (const r of chunk.rows) if (Array.isArray(r)) rows.push(r as ReviewRow)
    }
    reviews = rows.length ? rows : null
  }

  const computed = computeWeeklyScores(days, reviews, weeks)
  const existing = await db
    .prepare(`SELECT week, xp, active_days, flagged FROM weekly_scores WHERE user_id = ? AND week IN (${weeks.map(() => '?').join(',')})`)
    .bind(userId, ...weeks)
    .all<{ week: string; xp: number; active_days: number; flagged: number }>()
  const have = new Map(existing.results.map((r) => [r.week, r]))
  const stmts: Stmt[] = []
  for (const week of weeks) {
    const s = computed.get(week)!
    const old = have.get(week)
    if (!old && s.xp === 0 && s.activeDays === 0) continue
    if (old && old.xp === s.xp && old.active_days === s.activeDays && !!old.flagged === s.flagged) continue
    stmts.push(
      db
        .prepare(
          `INSERT INTO weekly_scores (user_id, week, xp, active_days, flagged, updated) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, week) DO UPDATE SET xp = excluded.xp, active_days = excluded.active_days, flagged = excluded.flagged, updated = excluded.updated`,
        )
        .bind(userId, week, s.xp, s.activeDays, s.flagged ? 1 : 0, now),
    )
  }
  if (stmts.length) await db.batch(stmts)
  try {
    await recomputeLessonWeeks(db, userId, days, weeks, now)
  } catch {
    console.warn('board: per-lesson weekly XP not updated (is migration 0006 applied?)')
  }
  return stmts.length
}
