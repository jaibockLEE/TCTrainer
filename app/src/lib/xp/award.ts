// The one place XP amounts are decided. Pure: no DB, no DOM. Guided-lesson rates live in
// lib/lesson/xp.ts (re-exported here); everything about reviews, new words, the goal, the
// repeat taper and the daily quiet cap is below.
import { Rating, State } from 'ts-fsrs'
import type { DayRecord, XpSource } from '../db'

export {
  XP_CORRECT, XP_SPEAK, XP_RETRY, XP_COMPLETION, XP_FLAWLESS,
  xpFor, bonusXp, applyRepeatDiscount, repeatFactor, REPEAT_FACTORS,
} from '../lesson/xp'

/**
 * A lesson id like "2-3" (Book 2 Lesson 3). A copy of isLessonId in shared/focus.ts: this file is also compiled by the
 * service-worker project, which has no @shared alias (a test in syncShared.test.ts keeps the two in step).
 */
export const isLessonKey = (s: unknown): s is string => typeof s === 'string' && /^[1-9]\d?-[1-9]\d?$/.test(s)

/** XP for each word first introduced in a guided run. */
export const XP_NEW_WORD = 5
/** Due review answered Good or Easy. */
export const XP_REVIEW_GOOD = 3
/** Due review answered Hard. */
export const XP_REVIEW_HARD = 1
/** Due review answered Again. */
export const XP_REVIEW_AGAIN = 0
/** Due review of a retained word (interval above RETAINED_DAYS) answered Good or Easy. */
export const XP_REVIEW_RETAINED = 5
export const RETAINED_DAYS = 7
/** Practice answer (Good/Easy) on a card that is not due, or on a New card, in a standalone flashcard/review session. */
export const XP_PRACTICE = 2
/** The same answered Hard. */
export const XP_PRACTICE_HARD = 1
/** Once per local day, when the daily goal completes. Cheer only; never touches the streak. */
export const XP_GOAL = 10
/** XP per local day (excluding the goal cheer) above which new XP counts at QUIET_RATE. */
export const DAILY_QUIET_CAP = 400
export const QUIET_RATE = 0.25

/** What a review answer earns before the once-a-day and quiet-cap rules. */
export function reviewXp(o: { rating: number; stateBefore: number; due: boolean; scheduledDays?: number }): number {
  if (!o.due || o.stateBefore === State.New) return 0
  if (o.rating === Rating.Good || o.rating === Rating.Easy) {
    return (o.scheduledDays ?? 0) > RETAINED_DAYS ? XP_REVIEW_RETAINED : XP_REVIEW_GOOD
  }
  return o.rating === Rating.Hard ? XP_REVIEW_HARD : XP_REVIEW_AGAIN
}

/** What a standalone practice answer earns when it is not a due review (not due yet, or a New card). Again earns nothing. */
export function practiceXp(rating: number): number {
  if (rating === Rating.Good || rating === Rating.Easy) return XP_PRACTICE
  return rating === Rating.Hard ? XP_PRACTICE_HARD : 0
}

/** `amount` after the quiet cap, given XP already earned today (excluding the goal cheer): the part above the cap counts at 25%. */
export function applyQuietCap(amount: number, earnedToday: number): number {
  if (!(amount > 0)) return 0
  const below = Math.max(0, Math.min(amount, DAILY_QUIET_CAP - Math.max(0, earnedToday)))
  return Math.round(below + (amount - below) * QUIET_RATE)
}

/** XP counted toward the quiet cap: the day's total without the goal cheer. */
export function cappedBase(day: Pick<DayRecord, 'xp' | 'xpBy'>): number {
  return Math.max(0, (day.xp ?? 0) - (day.xpBy?.goal ?? 0))
}

/**
 * Adds XP to a day record (mutates it) and returns the amount actually credited.
 * Positive amounts pass the quiet cap (the goal cheer does not); negative amounts are
 * corrections and never take the day below 0. With a valid `lessonId` (and not the goal cheer) the credited amount
 * is also recorded in `day.xpByLesson` for the per-chapter leaderboard, so that map's sum can never exceed `xp`.
 */
export function creditXp(day: DayRecord, source: XpSource, amount: number, lessonId?: string | null): number {
  const raw = Math.round(amount)
  if (!Number.isFinite(raw) || raw === 0) return 0
  let credited = raw
  if (raw > 0) credited = source === 'goal' ? raw : applyQuietCap(raw, cappedBase(day))
  else credited = -Math.min(-raw, day.xp ?? 0)
  if (credited === 0) return 0
  day.xp = (day.xp ?? 0) + credited
  day.xpBy = { ...day.xpBy, [source]: Math.max(0, (day.xpBy?.[source] ?? 0) + credited) }
  if (source !== 'goal' && isLessonKey(lessonId)) {
    const next = Math.max(0, (day.xpByLesson?.[lessonId] ?? 0) + credited)
    day.xpByLesson = { ...day.xpByLesson, [lessonId]: next }
    if (next === 0) delete day.xpByLesson[lessonId]
  }
  return credited
}
