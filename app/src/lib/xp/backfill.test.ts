import { Rating, State } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import type { DayRecord, ReviewEntry } from '../db'
import { emptyDay } from '../progress'
import { backfillDays, estimateReviewXp } from './backfill'

const at = (day: string, h = 12) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00`)
const rev = (cardId: string, rating: number, day: string, stateBefore: number = State.Review, h = 12): ReviewEntry =>
  ({ cardId, rating: rating as ReviewEntry['rating'], stateBefore, reviewedAt: at(day, h), durationMs: 1000 })

describe('estimateReviewXp', () => {
  it('uses the review rates for due (non-New) reviews only', () => {
    const m = estimateReviewXp([
      rev('a', Rating.Good, '2026-10-01'), rev('b', Rating.Hard, '2026-10-01'), rev('c', Rating.Again, '2026-10-01'),
      rev('d', Rating.Easy, '2026-10-01', State.New),
    ])
    expect(m.get('2026-10-01')).toBe(4)
  })
  it('pays a card once per day, but an Again does not use up the payment', () => {
    const m = estimateReviewXp([
      rev('a', Rating.Again, '2026-10-01', State.Review, 9), rev('a', Rating.Good, '2026-10-01', State.Learning, 10), rev('a', Rating.Good, '2026-10-01', State.Review, 11),
      rev('a', Rating.Good, '2026-10-02'),
    ])
    expect(m.get('2026-10-01')).toBe(3)
    expect(m.get('2026-10-02')).toBe(3)
  })
})

describe('backfillDays', () => {
  it('returns nothing for an empty database', () => {
    expect(backfillDays([], [])).toEqual([])
    expect(backfillDays([emptyDay('2026-10-01')], [])).toEqual([])
  })
  it('adds the estimate to existing XP, flags the day and fills xpBy.review', () => {
    const days: DayRecord[] = [{ ...emptyDay('2026-10-01'), xp: 100, xpBy: { lesson: 100 } }, emptyDay('2026-10-02')]
    const out = backfillDays(days, [rev('a', Rating.Good, '2026-10-01'), rev('b', Rating.Good, '2026-10-01'), rev('a', Rating.Good, '2026-10-02', State.New)])
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ date: '2026-10-01', xp: 106, xpBy: { lesson: 100, review: 6 }, xpBackfill: true })
    expect(out[1]).toMatchObject({ date: '2026-10-02', xpBackfill: true })
    expect(out[1].xp).toBeUndefined()
    expect(days[0].xp).toBe(100)
  })
  it('is idempotent: flagged days are skipped', () => {
    const days = [emptyDay('2026-10-01')]
    const reviews = [rev('a', Rating.Good, '2026-10-01')]
    const once = backfillDays(days, reviews)
    expect(backfillDays(once, reviews)).toEqual([])
  })
  it('creates a record for a day with reviews and none stored', () => {
    expect(backfillDays([], [rev('a', Rating.Hard, '2026-10-05')])).toEqual([
      { date: '2026-10-05', answers: {}, finished: [], xp: 1, xpBy: { review: 1 }, xpBackfill: true },
    ])
  })
  it('handles a large synthetic history', () => {
    const reviews: ReviewEntry[] = []
    const days: DayRecord[] = []
    for (let d = 1; d <= 365; d++) {
      const iso = new Date(at('2025-01-01').getTime() + d * 86_400_000)
      const key = `${iso.getFullYear()}-${String(iso.getMonth() + 1).padStart(2, '0')}-${String(iso.getDate()).padStart(2, '0')}`
      days.push(emptyDay(key))
      for (let i = 0; i < 100; i++) reviews.push(rev(`w${i}:pinyin`, i % 4 === 0 ? Rating.Again : Rating.Good, key, i < 10 ? State.New : State.Review, 8 + (i % 10)))
    }
    const out = backfillDays(days, reviews)
    expect(out).toHaveLength(365)
    // 10 New cards pay 0; of the other 90, 22 are Again (i%4==0 for i in 10..99) and 68 are Good.
    expect(out.every((d) => d.xp === 68 * 3 && d.xpBackfill)).toBe(true)
    expect(backfillDays(out, reviews)).toEqual([])
  })
})
