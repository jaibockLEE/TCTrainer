/**
 * Leaderboard anti-cheat (design C5): pure plausibility checks over synced data. They bound what an honest client can
 * produce; they cannot prove a review happened. All limits are parameters; the defaults mirror the app's real award
 * constants (app/src/lib/xp/award.ts and lesson/xp.ts, copied here because shared code cannot import app code; a test in
 * the app suite, app/src/lib/syncShared.test.ts, fails if they drift).
 */

/** Mirrors of the app constants. */
export const AWARD = {
  /** lesson/xp.ts */
  XP_CORRECT: 10,
  XP_SPEAK: 15,
  XP_COMPLETION: 20,
  XP_FLAWLESS: 10,
  XP_WRITE_CHAR: 6,
  /** award.ts */
  XP_NEW_WORD: 5,
  XP_REVIEW_RETAINED: 5,
  XP_GOAL: 10,
  DAILY_QUIET_CAP: 400,
  QUIET_RATE: 0.25,
} as const

export interface DayXpLimits {
  /** XP per day (without the goal cheer) earned at the full rate. */
  quietCap: number
  /** Share of XP counted above the cap. */
  quietRate: number
  /** The once-a-day goal cheer, outside the cap. */
  goalXp: number
  /** Most minutes of real practice a day can plausibly hold. */
  activeMinutes: number
  /** Most raw (pre-cap) XP per minute of practice. */
  rawXpPerMinute: number
}

/**
 * Defaults. Arithmetic: the fastest realistic earning is about 6 first-try answers a minute at XP_CORRECT 10 = 60 raw
 * XP per minute (a speak line pays 15 but takes longer; a written character pays 6 and takes 10+ s; a review pays at
 * most 5 and a lesson run adds 20 + 10 once). With at most 6 h = 360 min of practice a day that is 21,600 raw XP; the
 * first 400 count in full, the rest at 25%: 400 + 21,200 * 0.25 = 5,700, plus the 10 goal cheer = 5,710.
 */
export const DEFAULT_DAY_LIMITS: DayXpLimits = {
  quietCap: AWARD.DAILY_QUIET_CAP,
  quietRate: AWARD.QUIET_RATE,
  goalXp: AWARD.XP_GOAL,
  activeMinutes: 360,
  rawXpPerMinute: 60,
}

/** The most XP one local day can plausibly hold (see DEFAULT_DAY_LIMITS for the arithmetic). */
export function maxPlausibleDayXp(limits: Partial<DayXpLimits> = {}): number {
  const l = { ...DEFAULT_DAY_LIMITS, ...limits }
  const raw = Math.max(0, l.activeMinutes * l.rawXpPerMinute)
  const full = Math.min(raw, l.quietCap)
  return Math.round(full + (raw - full) * l.quietRate) + l.goalXp
}

/** Weekly XP from up to 7 daily values, each clamped to [0, maxPlausibleDayXp]. Non-numbers count as 0. */
export function clampWeeklyXp(dailyXp: readonly unknown[], limits: Partial<DayXpLimits> = {}): number {
  const max = maxPlausibleDayXp(limits)
  let sum = 0
  for (const x of dailyXp.slice(0, 7)) sum += typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, Math.round(x))) : 0
  return sum
}

export interface ReviewRateOptions {
  /** Most reviews in any 60 s window. */
  maxPerMinute: number
  /** Rows needed before the zero-duration share is judged. */
  minRowsForShare: number
  /** Largest share of reviews with durMs 0 (or below minDurMs). */
  maxZeroShare: number
  /** A duration below this counts as "zero duration". */
  minDurMs: number
}
export const DEFAULT_RATE: ReviewRateOptions = { maxPerMinute: 40, minRowsForShare: 20, maxZeroShare: 0.5, minDurMs: 1 }

export interface RateReport { ok: boolean; reasons: string[]; maxPerMinute: number; zeroShare: number }

/** Reviews as synced: `[cardId, rating, stateBefore, tMs, durMs]`. */
export function reviewRatePlausible(rows: readonly (readonly unknown[])[], opts: Partial<ReviewRateOptions> = {}): RateReport {
  const o = { ...DEFAULT_RATE, ...opts }
  const t: number[] = []
  let zero = 0
  for (const r of rows) {
    if (typeof r[3] !== 'number' || !Number.isFinite(r[3])) continue
    t.push(r[3])
    if (typeof r[4] !== 'number' || r[4] < o.minDurMs) zero++
  }
  t.sort((a, b) => a - b)
  let peak = 0
  for (let i = 0, j = 0; j < t.length; j++) {
    while (t[j] - t[i] >= 60_000) i++
    peak = Math.max(peak, j - i + 1)
  }
  const zeroShare = t.length ? zero / t.length : 0
  const reasons: string[] = []
  if (peak > o.maxPerMinute) reasons.push(`${peak} reviews within a minute (max ${o.maxPerMinute})`)
  if (t.length >= o.minRowsForShare && zeroShare > o.maxZeroShare) reasons.push(`${Math.round(zeroShare * 100)}% of reviews have no duration`)
  return { ok: reasons.length === 0, reasons, maxPerMinute: peak, zeroShare }
}

export interface DayXpVsReviewsOptions {
  /** Most XP one guided-lesson run can pay (about 40 exercises * 15 + 20 + 10 + a dozen written characters * 6). */
  maxLessonRunXp: number
  /** Most XP one review pays. */
  maxReviewXp: number
  limits?: Partial<DayXpLimits>
}
export const DEFAULT_DAY_VS_REVIEWS: DayXpVsReviewsOptions = { maxLessonRunXp: 700, maxReviewXp: AWARD.XP_REVIEW_RETAINED }

export interface DayXpReport { ok: boolean; claimed: number; allowed: number; reasons: string[] }

/**
 * A day's XP against what the synced evidence can explain: review XP <= reviews that day * 5 (new words add 5 each, and
 * every new word is also a review, so they share that allowance), lesson XP <= lessonRuns * maxLessonRunXp, the goal
 * cheer <= 10. Without xpBy the total is held to the sum of the allowances. Never above maxPlausibleDayXp.
 */
export function dayXpVsReviews(
  day: { xp?: number; xpBy?: Record<string, number>; lessonRuns?: number },
  reviewCountThatDay: number,
  opts: Partial<DayXpVsReviewsOptions> = {},
): DayXpReport {
  const o = { ...DEFAULT_DAY_VS_REVIEWS, ...opts }
  const reviews = Math.max(0, Math.floor(reviewCountThatDay) || 0)
  const runs = Math.max(0, Math.floor(day.lessonRuns ?? 0) || 0)
  const reviewAllowed = reviews * o.maxReviewXp
  const lessonAllowed = runs * o.maxLessonRunXp
  const goalAllowed = AWARD.XP_GOAL
  const dayMax = maxPlausibleDayXp(o.limits)
  const allowed = Math.min(dayMax, reviewAllowed + lessonAllowed + goalAllowed)
  const claimed = Math.max(0, day.xp ?? 0)
  const reasons: string[] = []
  const by = day.xpBy
  if (by) {
    if ((by.review ?? 0) + (by.learn ?? 0) > reviewAllowed) reasons.push(`review/learn XP ${(by.review ?? 0) + (by.learn ?? 0)} > ${reviewAllowed} allowed by ${reviews} reviews`)
    if ((by.lesson ?? 0) > lessonAllowed) reasons.push(`lesson XP ${by.lesson} > ${lessonAllowed} allowed by ${runs} runs`)
    if ((by.goal ?? 0) > goalAllowed) reasons.push(`goal XP ${by.goal} > ${goalAllowed}`)
  }
  if (claimed > allowed) reasons.push(`day XP ${claimed} > ${allowed} explained by the evidence`)
  return { ok: reasons.length === 0, claimed, allowed, reasons }
}
