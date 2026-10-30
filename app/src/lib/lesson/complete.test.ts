import { describe, expect, it } from 'vitest'
import { goalStatus } from '../goal'
import { emptyDay, exerciseProgress } from '../progress'
import { mergeLessonProgress } from './complete'

const now = new Date('2026-10-06T12:00:00Z')

describe('mergeLessonProgress', () => {
  it('starts a record on the first run', () => {
    expect(mergeLessonProgress(undefined, { lessonId: '4-5', accuracy: 0.8, xp: 150, missed: { a: 2 } }, now))
      .toEqual({ lessonId: '4-5', completedAt: now, runs: 1, bestAccuracy: 0.8, lastAccuracy: 0.8, xpTotal: 150, missed: { a: 2 } })
  })
  it('keeps the best accuracy, sums XP and counts runs', () => {
    const first = mergeLessonProgress(undefined, { lessonId: '4-5', accuracy: 0.9, xp: 100 }, now)
    const next = mergeLessonProgress(first, { lessonId: '4-5', accuracy: 0.6, xp: 40, missed: { b: 1 } }, now)
    expect(next).toMatchObject({ runs: 2, bestAccuracy: 0.9, lastAccuracy: 0.6, xpTotal: 140, missed: { b: 1 } })
  })
})

describe('lesson answers and the daily goal', () => {
  it('count toward the answers goal but not the recall rule', () => {
    const day = { ...emptyDay('2026-10-06'), answers: { lesson: 20 }, xp: 200 }
    expect(exerciseProgress(day, 'speaking')).toBe(0)
    const status = goalStatus(day, 0, 0, 20)
    expect(status.answers.ok).toBe(true)
    expect(status.recall.ok).toBe(false)
    expect(status.complete).toBe(false)
  })
  it('speaking answers advance the recall rule', () => {
    const day = { ...emptyDay('2026-10-06'), answers: { lesson: 12, speaking: 10 } }
    expect(goalStatus(day, 0, 0, 20).complete).toBe(true)
  })
})
