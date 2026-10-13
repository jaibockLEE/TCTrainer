import { describe, expect, it } from 'vitest'
import { goalStatus, REVIEW_CAP } from './goal'
import { exerciseProgress, GOAL_ANSWERS } from './progress'
import { addDays, dayCounts, DAY_RULE, streaks } from './streak'

describe('dates', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-10-01', -1)).toBe('2026-09-30')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
})

/** Consecutive dates from `start`, `n` of them. */
const run = (start: string, n: number) => Array.from({ length: n }, (_, i) => addDays(start, i))

describe('streaks', () => {
  const set = (...d: string[]) => new Set(d)
  it('counts consecutive days ending today', () => {
    expect(streaks(set('2026-10-04', '2026-10-05', '2026-10-06'), '2026-10-06')).toMatchObject({ streak: 3, best: 3, todayCounts: true })
  })
  it("keeps yesterday's streak alive until today is over", () => {
    expect(streaks(set('2026-10-04', '2026-10-05'), '2026-10-06')).toMatchObject({ streak: 2, best: 2, todayCounts: false })
  })
  it('resets after a missed day but remembers the best run', () => {
    const counted = set('2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-05', '2026-10-06')
    expect(streaks(counted, '2026-10-06')).toMatchObject({ streak: 2, best: 4, todayCounts: true })
    expect(streaks(counted, '2026-10-08').streak).toBe(0)
  })
  it('is zero with no practice', () => {
    expect(streaks(set(), '2026-10-06')).toMatchObject({ streak: 0, best: 0, todayCounts: false, freezes: 0 })
  })
})

describe('streak freezes', () => {
  it('earns one freeze for seven complete days in a row', () => {
    const s = streaks(new Set(run('2026-10-01', 7)), '2026-10-07')
    expect(s).toMatchObject({ streak: 7, freezes: 1, towardFreeze: 0 })
    expect(streaks(new Set(run('2026-10-01', 6)), '2026-10-06')).toMatchObject({ freezes: 0, towardFreeze: 6 })
  })
  it('covers one missed day without breaking the streak', () => {
    const counted = new Set([...run('2026-10-01', 7), '2026-10-09'])
    const s = streaks(counted, '2026-10-09')
    expect(s).toMatchObject({ streak: 8, freezes: 0 })
    expect([...s.frozen]).toEqual(['2026-10-08'])
  })
  it('a second missed day in a row breaks the streak', () => {
    const counted = new Set([...run('2026-10-01', 7), '2026-10-10'])
    expect(streaks(counted, '2026-10-10')).toMatchObject({ streak: 1, best: 7, freezes: 0 })
  })
  it('saves at most one freeze', () => {
    expect(streaks(new Set(run('2026-10-01', 21)), '2026-10-21').freezes).toBe(1)
  })
  it("doesn't use a freeze for today, which isn't over", () => {
    expect(streaks(new Set(run('2026-10-01', 7)), '2026-10-08')).toMatchObject({ streak: 7, freezes: 1 })
  })
})

describe('which days count', () => {
  it('keeps the old rule for days recorded before the new one', () => {
    expect(dayCounts({ date: '2026-10-01', answers: { pinyin: 10 }, finished: [] })).toBe(true)
    expect(dayCounts({ date: '2026-10-01', answers: { pinyin: 3 }, finished: [] })).toBe(false)
    expect(dayCounts({ date: '2026-10-01', answers: {}, finished: ['meaning'] })).toBe(true)
  })
  it('counts new-rule days only when complete', () => {
    expect(dayCounts({ date: '2026-10-14', answers: { pinyin: 30 }, finished: ['pinyin'], rule: DAY_RULE, complete: false })).toBe(false)
    expect(dayCounts({ date: '2026-10-14', answers: {}, finished: [], rule: DAY_RULE, complete: true })).toBe(true)
  })
})

describe('daily goal', () => {
  const day = (answers: Record<string, number>, finished: string[] = []) => ({ date: '2026-10-14', answers, finished, rule: DAY_RULE })
  it('needs due reviews, a recall exercise and the chosen number of answers', () => {
    expect(goalStatus(day({ pinyin: 30 }), 0, 0, 20)).toMatchObject({ complete: false, recall: { ok: false } })
    expect(goalStatus(day({ pinyin: 10, speaking: 10 }), 0, 0, 20).complete).toBe(true)
    expect(goalStatus(day({ pinyin: 10, speaking: 10 }), 0, 0, 40)).toMatchObject({ complete: false, answers: { count: 20, ok: false } })
    expect(goalStatus(day({ pinyin: 10, writing: 10 }), 5, 12, 20)).toMatchObject({ complete: false, reviews: { left: 5, ok: false } })
  })
  it('a finished Speaking or Writing session counts as the recall exercise', () => {
    expect(goalStatus(day({ meaning: 18, writing: 3 }, ['writing']), 0, 0, 20).complete).toBe(true)
  })
  it('caps the reviews needed after a break', () => {
    expect(goalStatus(day({ pinyin: 40, speaking: 10 }), 120, REVIEW_CAP, 20).reviews.ok).toBe(true)
    expect(goalStatus(day({ pinyin: 40, speaking: 10 }), 120, REVIEW_CAP - 1, 20).reviews.ok).toBe(false)
  })
})

describe('exercise progress', () => {
  it('fills with answers and completes on the goal or a finished session', () => {
    const day = { date: '2026-10-06', answers: { pinyin: 4, meaning: GOAL_ANSWERS + 3 }, finished: ['writing'] }
    expect(exerciseProgress(day, 'pinyin')).toBeCloseTo(0.4)
    expect(exerciseProgress(day, 'meaning')).toBe(1)
    expect(exerciseProgress(day, 'writing')).toBe(1)
    expect(exerciseProgress(day, 'speaking')).toBe(0)
    expect(exerciseProgress(undefined, 'pinyin')).toBe(0)
  })
})
