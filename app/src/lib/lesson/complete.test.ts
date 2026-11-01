import { describe, expect, it, vi } from 'vitest'
import { goalStatus } from '../goal'
import { emptyDay, exerciseProgress } from '../progress'
import { mergeLessonProgress, priorRunsToday, settledWithin } from './complete'

const now = new Date('2026-10-06T12:00:00Z')

describe('mergeLessonProgress', () => {
  it('starts a record on the first run', () => {
    expect(mergeLessonProgress(undefined, { lessonId: '4-5', accuracy: 0.8, xp: 150, missed: { a: 2 } }, now))
      .toEqual({ lessonId: '4-5', completedAt: now, runs: 1, bestAccuracy: 0.8, lastAccuracy: 0.8, xpTotal: 150, missed: { a: 2 }, runsToday: { date: '2026-10-06', n: 1 } })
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

describe('priorRunsToday', () => {
  const run = { lessonId: '4-5', accuracy: 1, xp: 10 }
  it('counts finished runs on the same local day and resets the next day', () => {
    expect(priorRunsToday(undefined, now)).toBe(0)
    const one = mergeLessonProgress(undefined, run, now)
    const two = mergeLessonProgress(one, run, now)
    expect([priorRunsToday(one, now), priorRunsToday(two, now)]).toEqual([1, 2])
    expect(priorRunsToday(two, new Date('2026-10-07T12:00:00Z'))).toBe(0)
    expect(mergeLessonProgress(two, run, new Date('2026-10-07T12:00:00Z')).runsToday).toEqual({ date: '2026-10-07', n: 1 })
  })
  it('falls back to completedAt for records from before runsToday', () => {
    expect(priorRunsToday({ lessonId: 'x', completedAt: now, runs: 3, bestAccuracy: 1, lastAccuracy: 1, xpTotal: 0, missed: {} }, now)).toBe(1)
  })
})

describe('settledWithin (summary waits for the answer writes)', () => {
  it('waits for a slow write chain, so the count is there when the summary reads it', async () => {
    let written = 0
    const chain = new Promise<void>((r) => setTimeout(() => { written++; r() }, 30))
    expect(await settledWithin(chain, 1000)).toBe(true)
    expect(written).toBe(1)
  })
  it('counts a failed write as settled', async () => {
    expect(await settledWithin(Promise.reject(new Error('quota')), 1000)).toBe(true)
  })
  it('gives up after the timeout so a stuck write cannot hang the summary', async () => {
    vi.useFakeTimers()
    try {
      const p = settledWithin(new Promise(() => {}), 5000)
      await vi.advanceTimersByTimeAsync(5000)
      expect(await p).toBe(false)
    } finally { vi.useRealTimers() }
  })
})
