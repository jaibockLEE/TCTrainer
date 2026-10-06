import { describe, expect, it } from 'vitest'
import { addDays, exerciseProgress, GOAL_ANSWERS, streaks } from './progress'

describe('dates', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-10-01', -1)).toBe('2026-09-30')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
})

describe('streaks', () => {
  const set = (...d: string[]) => new Set(d)
  it('counts consecutive days ending today', () => {
    expect(streaks(set('2026-10-04', '2026-10-05', '2026-10-06'), '2026-10-06')).toEqual({ streak: 3, best: 3, todayCounts: true })
  })
  it('keeps yesterday\'s streak alive until today is over', () => {
    expect(streaks(set('2026-10-04', '2026-10-05'), '2026-10-06')).toEqual({ streak: 2, best: 2, todayCounts: false })
  })
  it('resets after a missed day but remembers the best run', () => {
    const counted = set('2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-05', '2026-10-06')
    expect(streaks(counted, '2026-10-06')).toEqual({ streak: 2, best: 4, todayCounts: true })
    expect(streaks(counted, '2026-10-08').streak).toBe(0)
  })
  it('is zero with no practice', () => {
    expect(streaks(set(), '2026-10-06')).toEqual({ streak: 0, best: 0, todayCounts: false })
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
