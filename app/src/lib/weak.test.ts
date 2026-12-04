import { Rating } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { LEECH_LAPSES, showsWeakTag, sinceLastMiss, TAG_MIN_LAPSES, WEAK_RETRIEVABILITY, weakReason, type ReviewMark } from './weak'

// Local times on Nov 2026 days (the day key is the local date).
const at = (day: number, h = 10) => new Date(2026, 10, day, 0, Math.round(h * 60), 0)
const r = (rating: Rating, day: number, h = 10): ReviewMark => ({ rating, reviewedAt: at(day, h) })
const KNOWN = 0.95

/** Weak reason and tag of a card with `lapses` and this history, remembered at `retr` now. */
const judge = (lapses: number, history: ReviewMark[], retr = KNOWN) => {
  const reason = weakReason({ lapses }, retr, sinceLastMiss(history))
  return { reason, tag: showsWeakTag({ lapses }, reason) }
}

describe('sinceLastMiss', () => {
  it('no miss: not missed, no right days counted', () => {
    expect(sinceLastMiss([r(Rating.Good, 1), r(Rating.Good, 2)])).toEqual({ missed: false, rightDays: 0 })
    expect(sinceLastMiss([])).toEqual({ missed: false, rightDays: 0 })
  })
  it('counts at most one right answer per local day after the last miss, in any input order', () => {
    expect(sinceLastMiss([r(Rating.Good, 3, 9), r(Rating.Again, 1), r(Rating.Good, 1, 11), r(Rating.Hard, 3, 18), r(Rating.Easy, 2)]))
      .toEqual({ missed: true, rightDays: 3 })
  })
  it('a new miss starts the count again', () => {
    expect(sinceLastMiss([r(Rating.Again, 1), r(Rating.Good, 2), r(Rating.Good, 3), r(Rating.Again, 4), r(Rating.Good, 5)]))
      .toEqual({ missed: true, rightDays: 1 })
  })
  it('accepts stored dates as strings or numbers (synced rows)', () => {
    expect(sinceLastMiss([{ rating: Rating.Again, reviewedAt: at(1).toISOString() }, { rating: Rating.Good, reviewedAt: +at(2) }]))
      .toEqual({ missed: true, rightDays: 1 })
  })
})

describe('the weak rule', () => {
  it('missed, then right twice on the same day: still weak', () => {
    expect(judge(1, [r(Rating.Again, 5, 9), r(Rating.Good, 5, 9.5), r(Rating.Good, 5, 20)]).reason).toBe('missed')
  })
  it('missed, then right on two different days: not weak', () => {
    expect(judge(1, [r(Rating.Again, 5, 9), r(Rating.Good, 6), r(Rating.Good, 8)]).reason).toBeNull()
  })
  it('a miss after recovering makes it weak again', () => {
    const h = [r(Rating.Again, 1), r(Rating.Good, 2), r(Rating.Good, 3)]
    expect(judge(2, h).reason).toBeNull()
    expect(judge(3, [...h, r(Rating.Again, 4)])).toEqual({ reason: 'missed', tag: true })
  })
  it('Hard is a pass: it counts as right', () => {
    expect(judge(1, [r(Rating.Again, 1), r(Rating.Hard, 2), r(Rating.Hard, 3)]).reason).toBeNull()
  })
  it('lapses alone never make a card weak (they never go down)', () => {
    expect(judge(9, [r(Rating.Good, 1), r(Rating.Good, 2)])).toEqual({ reason: null, tag: false })
    expect(judge(9, [])).toEqual({ reason: null, tag: false })
  })
  it('a leech (many lapses) needs three right days after its last miss', () => {
    const h = [r(Rating.Again, 1), r(Rating.Good, 2), r(Rating.Good, 3)]
    expect(judge(LEECH_LAPSES, h)).toEqual({ reason: 'leech', tag: true })
    expect(judge(LEECH_LAPSES, [...h, r(Rating.Good, 4)])).toEqual({ reason: null, tag: false })
    expect(judge(LEECH_LAPSES - 1, h).reason).toBeNull()
  })
  it('the owner\'s case: a writing card with many old lapses, right (Good or Hard, several times a day) on 3 days since the last miss, is not weak and has no tag', () => {
    const h = [
      r(Rating.Again, 10, 9), r(Rating.Again, 10, 9.2), r(Rating.Good, 10, 9.4),       // the last misses (old strict grading)
      r(Rating.Hard, 20, 8), r(Rating.Good, 20, 8.2), r(Rating.Good, 20, 19),           // day 1: several answers, one day
      r(Rating.Good, 21, 12), r(Rating.Hard, 21, 12.1),                                // day 2
      r(Rating.Good, 22, 7),                                                           // day 3
    ]
    expect(judge(8, h)).toEqual({ reason: null, tag: false })
    // Day 10's right answer after the miss counts as one day, so only after day 21 (10, 20, 21) did it reach three days.
    expect(judge(8, h.slice(0, 6))).toEqual({ reason: 'leech', tag: true })
  })
  it('likely to be forgotten now: weak, but no tag (not a "you often miss this" card)', () => {
    expect(judge(0, [], WEAK_RETRIEVABILITY - 0.01)).toEqual({ reason: 'forgetting', tag: false })
    expect(judge(4, [r(Rating.Good, 1)], 0.5)).toEqual({ reason: 'forgetting', tag: false })
    expect(judge(0, [], WEAK_RETRIEVABILITY).reason).toBeNull()
  })
  it('a missed card that is also likely forgotten is weak for the miss (tagged when missed often)', () => {
    expect(judge(3, [r(Rating.Again, 1)], 0.3)).toEqual({ reason: 'missed', tag: true })
  })
  it('the tag needs at least two lapses: a single slip is weak but not tagged', () => {
    expect(judge(TAG_MIN_LAPSES - 1, [r(Rating.Again, 1)])).toEqual({ reason: 'missed', tag: false })
    expect(judge(TAG_MIN_LAPSES, [r(Rating.Again, 1)])).toEqual({ reason: 'missed', tag: true })
    expect(judge(0, [r(Rating.Again, 1)])).toEqual({ reason: 'missed', tag: false })   // missed while still learning
  })
})
