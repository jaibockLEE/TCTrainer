import { describe, expect, it } from 'vitest'
import { goalFractions, goalStatus, LESSON_RECALL_MINUTES } from './goal'
import { emptyDay } from './progress'
import { dayCounts, streaks } from './streak'

const date = '2026-10-06'
const MIN = 60_000

describe('goalStatus: recall through guided lessons', () => {
  it('is not met by lesson answers alone', () => {
    const s = goalStatus({ ...emptyDay(date), answers: { lesson: 30 } }, 0, 0, 20)
    expect(s.answers.ok).toBe(true)
    expect(s.recall.ok).toBe(false)
    expect(s.complete).toBe(false)
  })
  it('is met by LESSON_RECALL_MINUTES of active lesson time', () => {
    expect(LESSON_RECALL_MINUTES).toBe(5)
    const base = { ...emptyDay(date), answers: { lesson: 25 } }
    expect(goalStatus({ ...base, lessonMs: 5 * MIN - 1 }, 0, 0, 20).recall.ok).toBe(false)
    const s = goalStatus({ ...base, lessonMs: 5 * MIN }, 0, 0, 20)
    expect(s.recall.ok).toBe(true)
    expect(s.complete).toBe(true)
  })
  it('is met by a finished guided run', () => {
    const s = goalStatus({ ...emptyDay(date), answers: { lesson: 25 }, lessonRuns: 1 }, 0, 0, 20)
    expect(s.recall).toMatchObject({ ok: true, progress: 1 })
    expect(s.complete).toBe(true)
  })
  it('still needs reviews done and the answers goal', () => {
    const day = { ...emptyDay(date), answers: { lesson: 25 }, lessonRuns: 1 }
    expect(goalStatus(day, 5, 0, 20).complete).toBe(false)
    expect(goalStatus({ ...day, answers: { lesson: 5 } }, 0, 0, 20).complete).toBe(false)
  })
  it('progress is the max of speaking, writing and lesson time', () => {
    const day = { ...emptyDay(date), answers: { speaking: 3 }, lessonMs: 2.5 * MIN }
    const s = goalStatus(day, 0, 0, 20)
    expect(s.recall.progress).toBeCloseTo(0.5)
    expect(goalFractions(s).recall).toBeCloseTo(0.5)
    expect(goalStatus({ ...day, answers: { writing: 8 } }, 0, 0, 20).recall.progress).toBeCloseTo(0.8)
  })
  it('leaves speaking and writing working as before', () => {
    expect(goalStatus({ ...emptyDay(date), answers: { writing: 10, pinyin: 10 } }, 0, 0, 20).complete).toBe(true)
  })
})

describe('streak with guided-lesson-only days', () => {
  it('counts a stored-complete lesson-only day and extends the streak', () => {
    const lessonOnly = { ...emptyDay('2026-10-06'), answers: { lesson: 22 }, lessonRuns: 1, lessonMs: 8 * MIN }
    const status = goalStatus(lessonOnly, 0, 0, 20)
    expect(status.complete).toBe(true)
    const day = { ...lessonOnly, complete: status.complete }
    expect(dayCounts(day)).toBe(true)
    const counted = new Set(['2026-10-04', '2026-10-05', '2026-10-06'])
    expect(streaks(counted, '2026-10-06').streak).toBe(3)
  })
})
