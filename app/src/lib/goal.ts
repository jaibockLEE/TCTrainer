// The daily goal: what makes a study day complete, so it counts toward the
// streak. A day is complete when all three are true:
//  1. Reviews: every review due in the ticked lessons is done (or at least
//     REVIEW_CAP reviews today, so a backlog after a break can't block a day).
//     Spaced repetition only keeps words if they're reviewed when due.
//  2. Recall: a Speaking or Writing exercise is done (GOAL_ANSWERS answers or
//     a finished session), or guided-lesson work: a finished guided run today
//     or LESSON_RECALL_MINUTES of active lesson time. Producing a word builds
//     stronger memory than recognizing it, and guided lessons have the
//     student produce words too.
//  3. Answers: at least the student's chosen number of answers today.
import { State } from 'ts-fsrs'
import { notifyActivity } from './sync'
import { db, today, type DayRecord, type Skill } from './db'
import { EXERCISES, type Exercise } from './exercises'
import { emptyDay, exerciseProgress } from './progress'
import { getSettings } from './settings'
import { dueCards } from './srs'
import { creditXp, XP_GOAL } from './xp/award'
import { notifyXpChanged } from './xp/events'
import { addDays, dayCounts, DAY_RULE, streaks, type Streak } from './streak'

export const REVIEW_CAP = 50
/** Minutes of active guided-lesson time that satisfy the recall part of the goal. */
export const LESSON_RECALL_MINUTES = 5
const LESSON_RECALL_MS = LESSON_RECALL_MINUTES * 60_000
export const DAILY_GOALS = [20, 40, 60] as const
/** Used until the student picks a goal. */
export const DEFAULT_GOAL = 20
const ALL_SKILLS: Skill[] = ['recognition', 'recall', 'listening', 'pinyin', 'meaning', 'speaking', 'writing']

export interface GoalStatus {
  /** Reviews still due, and reviews answered today. */
  reviews: { left: number; done: number; ok: boolean }
  /** The furthest along of Speaking, Writing and guided-lesson work, 0–1. */
  recall: { progress: number; ok: boolean; lessonMs: number; lessonRuns: number; speakWrite: number }
  answers: { count: number; goal: number; ok: boolean }
  complete: boolean
}

export function goalStatus(day: DayRecord | undefined, dueReviews: number, reviewsDone: number, goal: number): GoalStatus {
  const reviews = { left: dueReviews, done: reviewsDone, ok: dueReviews === 0 || reviewsDone >= REVIEW_CAP }
  const lessonMs = day?.lessonMs ?? 0
  const lessonRuns = day?.lessonRuns ?? 0
  const lesson = lessonRuns > 0 ? 1 : Math.min(1, lessonMs / LESSON_RECALL_MS)
  const speakWrite = Math.max(exerciseProgress(day, 'speaking'), exerciseProgress(day, 'writing'))
  const progress = Math.max(speakWrite, lesson)
  const recall = { progress, ok: progress >= 1, lessonMs, lessonRuns, speakWrite }
  const count = day ? Object.values(day.answers).reduce((a, b) => a + b, 0) : 0
  const answers = { count, goal, ok: count >= goal }
  return { reviews, recall, answers, complete: reviews.ok && recall.ok && answers.ok }
}

/** How far along each part of the goal is, 0–1 (can pass 1), for the progress bars. */
export function goalFractions(status: GoalStatus) {
  const { reviews, recall, answers } = status
  return {
    reviews: reviews.left + reviews.done ? Math.max(reviews.done / (reviews.done + reviews.left), reviews.done / REVIEW_CAP) : 1,
    recall: recall.progress,
    answers: answers.count / answers.goal,
  }
}

/** The whole goal as one number, 0–1: the average of its three parts, full only when the day is complete. */
export function overallFraction(status: GoalStatus): number {
  const parts = Object.values(goalFractions(status)).map((v) => Math.min(1, v))
  return status.complete ? 1 : Math.min(0.99, parts.reduce((a, c) => a + c, 0) / parts.length)
}

const startOfDay = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate())

/** Today's record and how far along the goal is. */
async function todayStatus(now: Date): Promise<{ day: DayRecord; status: GoalStatus }> {
  const date = today(now)
  const day = (await db.days.get(date)) ?? emptyDay(date)
  const due = (await dueCards(ALL_SKILLS, now)).filter((c) => c.state !== State.New).length
  const answered = await db.reviews.where('reviewedAt').between(startOfDay(now), now, true, true).toArray()
  const reviewsDone = answered.filter((r) => r.stateBefore !== State.New).length
  const goal = getSettings().dailyGoal ?? DEFAULT_GOAL
  const status = goalStatus(day, due, reviewsDone, goal)
  // A day already marked complete stays complete: later due cards (a failed word coming back) never undo it.
  if (day.rule === DAY_RULE && day.complete) status.complete = true
  return { day, status }
}

export interface DayStats {
  answers: number
  /** Share of today's answers that were right, 0–1. */
  accuracy: number
  /** Review time plus guided-lesson time. */
  minutes: number
  /** Of those, minutes in guided lessons. */
  lessonMinutes: number
}

async function dayStats(now: Date, lessonMs = 0): Promise<DayStats> {
  const answered = await db.reviews.where('reviewedAt').between(startOfDay(now), now, true, true).toArray()
  const right = answered.filter((r) => r.rating !== 1).length
  // An answer left open for long (the student walked away) counts as a minute at most.
  const ms = answered.reduce((t, r) => t + Math.min(r.durationMs, 60_000), 0)
  return { answers: answered.length, accuracy: answered.length ? right / answered.length : 0, minutes: Math.max(1, Math.round((ms + lessonMs) / 60_000)), lessonMinutes: Math.round(lessonMs / 60_000) }
}

export interface Completion {
  stats: DayStats
  streak: Streak
  /** This completion earned a streak freeze. */
  earnedFreeze: boolean
  /** Cheer XP granted for completing the goal (0 if already granted today). Never affects the streak. */
  goalXp?: number
}

/**
 * Marks today complete once the goal is met. Returns what to celebrate the
 * first time it happens, otherwise null.
 */
export async function checkDayComplete(now = new Date()): Promise<Completion | null> {
  // Already complete: skip the heavier queries (this runs after every answer).
  const existing = await db.days.get(today(now))
  if (existing?.rule === DAY_RULE && existing.complete) return null
  const { day, status } = await todayStatus(now)
  if (!status.complete || (day.rule === DAY_RULE && day.complete)) return null
  const before = await streakNow(now)
  const done: DayRecord = { ...day, rule: DAY_RULE, complete: true }
  let goalXp = 0
  // The cheer is XP only: it is written to the day's xp fields, never to what dayCounts/DAY_RULE read.
  if (!done.xpBy?.goal) { try { goalXp = creditXp(done, 'goal', XP_GOAL) } catch { /* best effort */ } }
  await db.days.put(done)
  notifyActivity() // goal reached: sync soon
  if (goalXp) notifyXpChanged()
  const streak = await streakNow(now)
  return { stats: await dayStats(now, day.lessonMs ?? 0), streak, earnedFreeze: streak.freezes > before.freezes, goalXp }
}

/** The dates that count for the streak (lib/streak.ts dayCounts over db.days); also used by the active-learner prompt. */
export async function countedDays(): Promise<Set<string>> {
  return new Set((await db.days.toArray()).filter(dayCounts).map((d) => d.date))
}

/** The streak as of `now` (for the counter in the header). */
export async function streakNow(now: Date): Promise<Streak> {
  return streaks(await countedDays(), today(now))
}

export interface DailyProgress extends Streak {
  today: DayRecord
  status: GoalStatus
  /** Whether the student has picked a daily goal yet. */
  goalChosen: boolean
  /** Exercises done today (GOAL_ANSWERS answers or a finished session). */
  done: Exercise[]
  /** The last seven days, oldest first. */
  week: { date: string; counted: boolean; frozen: boolean }[]
}

export async function dailyProgress(now = new Date()): Promise<DailyProgress> {
  const date = today(now)
  const { day, status } = await todayStatus(now)
  const counted = await countedDays()
  const streak = streaks(counted, date)
  return {
    ...streak,
    today: day,
    status,
    goalChosen: getSettings().dailyGoal != null,
    done: EXERCISES.filter((e) => exerciseProgress(day, e.id) >= 1).map((e) => e.id),
    week: Array.from({ length: 7 }, (_, i) => {
      const d = addDays(date, i - 6)
      return { date: d, counted: counted.has(d), frozen: streak.frozen.has(d) }
    }),
  }
}
