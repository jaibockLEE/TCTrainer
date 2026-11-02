import { Rating, State } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { emptyDay } from '../progress'
import {
  DAILY_QUIET_CAP, RETAINED_DAYS, XP_COMPLETION, XP_CORRECT, XP_FLAWLESS, XP_GOAL, XP_NEW_WORD, XP_RETRY, XP_SPEAK,
  applyQuietCap, bonusXp, creditXp, repeatFactor, reviewXp, xpFor,
} from './award'

const due = (rating: number, scheduledDays = 0, stateBefore: number = State.Review) => reviewXp({ rating, stateBefore, due: true, scheduledDays })

describe('guided-lesson rates (re-exported)', () => {
  it('keeps the table', () => {
    expect([XP_CORRECT, XP_SPEAK, XP_RETRY, XP_COMPLETION, XP_FLAWLESS, XP_NEW_WORD, XP_GOAL]).toEqual([10, 15, 4, 20, 10, 5, 10])
    expect(xpFor({ type: 'cloze' }, 0, true)).toBe(0)
    expect(bonusXp({ flawless: true, heartsOff: true })).toEqual({ completion: 0, flawless: 0 })
  })
})

describe('reviewXp', () => {
  it('pays Good/Easy 3, Hard 1, Again 0 on a due card', () => {
    expect(due(Rating.Good)).toBe(3)
    expect(due(Rating.Easy)).toBe(3)
    expect(due(Rating.Hard)).toBe(1)
    expect(due(Rating.Again)).toBe(0)
  })
  it('pays 5 for Good/Easy after an interval above 7 days; Hard stays 1', () => {
    expect(due(Rating.Good, RETAINED_DAYS)).toBe(3)
    expect(due(Rating.Good, RETAINED_DAYS + 1)).toBe(5)
    expect(due(Rating.Easy, 90)).toBe(5)
    expect(due(Rating.Hard, 90)).toBe(1)
    expect(due(Rating.Again, 90)).toBe(0)
  })
  it('pays nothing for cards that are not due or are New', () => {
    expect(reviewXp({ rating: Rating.Good, stateBefore: State.Review, due: false, scheduledDays: 30 })).toBe(0)
    expect(due(Rating.Good, 0, State.New)).toBe(0)
    expect(due(Rating.Easy, 30, State.New)).toBe(0)
  })
  it('counts learning and relearning cards as due reviews', () => {
    expect(due(Rating.Good, 0, State.Learning)).toBe(3)
    expect(due(Rating.Hard, 0, State.Relearning)).toBe(1)
  })
})

describe('applyQuietCap', () => {
  it('is full below the cap and 25% above it', () => {
    expect(applyQuietCap(10, 0)).toBe(10)
    expect(applyQuietCap(10, DAILY_QUIET_CAP - 10)).toBe(10)
    expect(applyQuietCap(10, DAILY_QUIET_CAP)).toBe(3) // 2.5 rounds up
    expect(applyQuietCap(40, DAILY_QUIET_CAP + 100)).toBe(10)
    expect(applyQuietCap(0, 0)).toBe(0)
  })
  it('splits an amount that straddles the cap', () => {
    expect(applyQuietCap(20, DAILY_QUIET_CAP - 10)).toBe(10 + 3)
  })
})

describe('repeat taper', () => {
  it('is 100/50/25/0', () => {
    expect([0, 1, 2, 3].map(repeatFactor)).toEqual([1, 0.5, 0.25, 0])
  })
})

describe('creditXp', () => {
  it('adds to xp and the per-source breakdown', () => {
    const d = emptyDay('2026-10-06')
    expect(creditXp(d, 'review', 3)).toBe(3)
    expect(creditXp(d, 'lesson', 10)).toBe(10)
    expect(d.xp).toBe(13)
    expect(d.xpBy).toEqual({ review: 3, lesson: 10 })
  })
  it('applies the quiet cap above 400 but not to the goal cheer, which also stays out of the cap base', () => {
    const d = { ...emptyDay('2026-10-06'), xp: 400, xpBy: { lesson: 400 } }
    expect(creditXp(d, 'review', 4)).toBe(1)
    expect(creditXp(d, 'goal', XP_GOAL)).toBe(10)
    expect(d.xp).toBe(411)
    const fresh = emptyDay('2026-10-06')
    creditXp(fresh, 'goal', XP_GOAL)
    expect(creditXp(fresh, 'lesson', 400)).toBe(400)
  })
  it('attributes credited XP (after the quiet cap) to a lesson, never the goal cheer', () => {
    const d = emptyDay('2026-10-06')
    expect(creditXp(d, 'lesson', 10, '2-3')).toBe(10)
    expect(creditXp(d, 'review', 3, '2-3')).toBe(3)
    expect(creditXp(d, 'learn', 5, '1-1')).toBe(5)
    expect(creditXp(d, 'goal', XP_GOAL, '2-3')).toBe(10)
    expect(creditXp(d, 'review', 3)).toBe(3) // no lesson: counts for the day only
    expect(creditXp(d, 'review', 3, 'bogus')).toBe(3)
    expect(d.xpByLesson).toEqual({ '2-3': 13, '1-1': 5 })
    expect(Object.values(d.xpByLesson!).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(d.xp!)
  })
  it('attributes the capped amount, not the raw one', () => {
    const d = { ...emptyDay('2026-10-06'), xp: 400, xpBy: { lesson: 400 } }
    expect(creditXp(d, 'review', 4, '2-3')).toBe(1)
    expect(d.xpByLesson).toEqual({ '2-3': 1 })
  })
  it('a correction lowers the lesson entry, never below 0, and removes an empty entry', () => {
    const d = emptyDay('2026-10-06')
    creditXp(d, 'lesson', 6, '2-3')
    expect(creditXp(d, 'lesson', -4, '2-3')).toBe(-4)
    expect(d.xpByLesson).toEqual({ '2-3': 2 })
    creditXp(d, 'lesson', -50, '2-3')
    expect(d.xpByLesson).toEqual({})
  })
  it('treats negative amounts as corrections that never go below 0', () => {
    const d = { ...emptyDay('2026-10-06'), xp: 5, xpBy: { lesson: 5 } }
    expect(creditXp(d, 'lesson', -8)).toBe(-5)
    expect(d.xp).toBe(0)
    expect(d.xpBy).toEqual({ lesson: 0 })
    expect(creditXp(d, 'lesson', 0)).toBe(0)
    expect(creditXp(d, 'lesson', NaN)).toBe(0)
  })
})
