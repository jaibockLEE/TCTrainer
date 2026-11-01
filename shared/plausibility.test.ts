import { describe, expect, it } from 'vitest'
import { AWARD, clampWeeklyXp, dayXpVsReviews, DEFAULT_DAY_LIMITS, maxPlausibleDayXp, reviewRatePlausible } from './plausibility'

describe('maxPlausibleDayXp', () => {
  it('follows the documented arithmetic', () => {
    // 360 min * 60 raw/min = 21,600; 400 full + 21,200 * 25% = 5,700; + 10 goal.
    expect(maxPlausibleDayXp()).toBe(5710)
  })
  it('is parameterised', () => {
    expect(maxPlausibleDayXp({ activeMinutes: 0 })).toBe(10)
    expect(maxPlausibleDayXp({ activeMinutes: 5, rawXpPerMinute: 60 })).toBe(300 + 10) // below the quiet cap everything counts
    expect(maxPlausibleDayXp({ activeMinutes: 100, rawXpPerMinute: 10, quietRate: 0.5, quietCap: 400, goalXp: 0 })).toBe(700)
  })
  it('is above the quiet cap plus the goal and mirrors the app constants', () => {
    expect(maxPlausibleDayXp()).toBeGreaterThan(AWARD.DAILY_QUIET_CAP + AWARD.XP_GOAL)
    expect(DEFAULT_DAY_LIMITS.quietCap).toBe(400)
    expect(DEFAULT_DAY_LIMITS.quietRate).toBe(0.25)
    expect(DEFAULT_DAY_LIMITS.goalXp).toBe(10)
  })
})

describe('clampWeeklyXp', () => {
  it('sums seven days, clamping each', () => {
    expect(clampWeeklyXp([100, 200, 0, 0, 0, 0, 50])).toBe(350)
    expect(clampWeeklyXp([1e9, -5, 'x', NaN, 10])).toBe(5710 + 10)
  })
  it('ignores days beyond seven and honours limits', () => {
    expect(clampWeeklyXp([1, 1, 1, 1, 1, 1, 1, 1000])).toBe(7)
    expect(clampWeeklyXp([9999, 9999], { activeMinutes: 0 })).toBe(20)
  })
})

describe('reviewRatePlausible', () => {
  const t0 = Date.UTC(2026, 10, 1)
  const rows = (n: number, gap: number, dur = 1500) => Array.from({ length: n }, (_, i) => ['c' + i, 3, 2, t0 + i * gap, dur])
  it('accepts a human pace', () => {
    const r = reviewRatePlausible(rows(100, 4000))
    expect(r.ok).toBe(true)
    expect(r.maxPerMinute).toBe(15)
  })
  it('flags bursts over the per-minute limit', () => {
    const r = reviewRatePlausible(rows(60, 500))
    expect(r.ok).toBe(false)
    expect(r.maxPerMinute).toBe(60)
    expect(reviewRatePlausible(rows(60, 500), { maxPerMinute: 60 }).ok).toBe(true)
  })
  it('flags a mass of zero-duration reviews, but only with enough rows', () => {
    expect(reviewRatePlausible(rows(30, 5000, 0)).ok).toBe(false)
    expect(reviewRatePlausible(rows(5, 5000, 0)).ok).toBe(true)
    expect(reviewRatePlausible(rows(30, 5000, 0), { maxZeroShare: 1 }).ok).toBe(true)
  })
  it('handles empty and malformed input', () => {
    expect(reviewRatePlausible([])).toEqual({ ok: true, reasons: [], maxPerMinute: 0, zeroShare: 0 })
    expect(reviewRatePlausible([['a'], [1, 2, 3, 'x']]).ok).toBe(true)
  })
})

describe('dayXpVsReviews', () => {
  it('explains review XP by the reviews that day', () => {
    expect(dayXpVsReviews({ xp: 50, xpBy: { review: 50 } }, 10).ok).toBe(true) // 10 * 5
    const r = dayXpVsReviews({ xp: 60, xpBy: { review: 60 } }, 10)
    expect(r.ok).toBe(false)
    expect(r.allowed).toBe(60) // 50 reviews + 10 goal
  })
  it('allows lesson XP per run and the goal cheer once', () => {
    expect(dayXpVsReviews({ xp: 700, xpBy: { lesson: 700 }, lessonRuns: 1 }, 0).ok).toBe(true)
    expect(dayXpVsReviews({ xp: 701, xpBy: { lesson: 701 }, lessonRuns: 1 }, 0).ok).toBe(false)
    expect(dayXpVsReviews({ xp: 10, xpBy: { goal: 10 } }, 0).ok).toBe(true)
    expect(dayXpVsReviews({ xp: 20, xpBy: { goal: 20 } }, 0).ok).toBe(false)
  })
  it('holds a day without xpBy to the sum of the allowances', () => {
    expect(dayXpVsReviews({ xp: 60 }, 10).ok).toBe(true)
    expect(dayXpVsReviews({ xp: 61 }, 10).ok).toBe(false)
    expect(dayXpVsReviews({ xp: 0 }, 0).ok).toBe(true)
  })
  it('never allows more than the plausible day maximum', () => {
    const r = dayXpVsReviews({ xp: 100000 }, 100000)
    expect(r.allowed).toBe(maxPlausibleDayXp())
    expect(r.ok).toBe(false)
  })
  it('is parameterised', () => {
    expect(dayXpVsReviews({ xp: 101 }, 10, { maxReviewXp: 9 }).ok).toBe(false)
    expect(dayXpVsReviews({ xp: 101 }, 10, { maxReviewXp: 10 }).ok).toBe(true)
  })
})
