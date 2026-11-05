import { describe, expect, it } from 'vitest'
import {
  HEARTS, MAX_RETRIES, XP_COMPLETION, XP_CORRECT, XP_FLAWLESS, XP_RETRY, XP_SPEAK,
  applyRepeatDiscount, repeatFactor, bonusXp, heartCostFor, xpFor,
} from './xp.ts'

describe('constants', () => {
  it('match the design', () => {
    expect([HEARTS, MAX_RETRIES, XP_CORRECT, XP_SPEAK, XP_RETRY, XP_COMPLETION, XP_FLAWLESS]).toEqual([5, 2, 10, 15, 4, 20, 10])
  })
})

describe('heartCostFor', () => {
  it('is 0 for speak-line and 1 for everything else', () => {
    expect(heartCostFor({ type: 'speak-line' })).toBe(0)
    expect(heartCostFor({ type: 'match-pairs' })).toBe(1)
    expect(heartCostFor({ type: 'cloze' })).toBe(1)
    expect(heartCostFor({ type: 'vocab-choice' })).toBe(1)
  })
})

describe('xpFor', () => {
  it('pays 10 first try, 15 for speak-line, 4 on any retry', () => {
    expect(xpFor({ type: 'cloze' }, 0)).toBe(10)
    expect(xpFor({ type: 'speak-line' }, 0)).toBe(15)
    expect(xpFor({ type: 'cloze' }, 1)).toBe(4)
    expect(xpFor({ type: 'cloze' }, 2)).toBe(4)
  })
  it('a scored speak-line pays full XP at a pass, proportional XP from 40, nothing below', () => {
    expect(xpFor({ type: 'speak-line' }, 0, false, 70)).toBe(15)
    expect(xpFor({ type: 'speak-line' }, 0, false, 100)).toBe(15)
    expect(xpFor({ type: 'speak-line' }, 0, false, 60)).toBe(9)
    expect(xpFor({ type: 'speak-line' }, 0, false, 40)).toBe(6)
    expect(xpFor({ type: 'speak-line' }, 0, false, 39)).toBe(0)
    expect(xpFor({ type: 'speak-line' }, 0, true, 90)).toBe(0)
  })
  it('partial speak XP goes through the same repeat-day taper', () => {
    expect(applyRepeatDiscount(xpFor({ type: 'speak-line' }, 0, false, 60), true)).toBe(5) // 9 x 0.5 rounded
    expect(applyRepeatDiscount(xpFor({ type: 'speak-line' }, 0, false, 60), 3)).toBe(0)
  })
  it('the score is ignored for other step types', () => {
    expect(xpFor({ type: 'cloze' }, 0, false, 10)).toBe(10)
  })
  it('pays nothing when a hint was used', () => {
    expect(xpFor({ type: 'listen-pick' }, 0, true)).toBe(0)
    expect(xpFor({ type: 'listen-pick' }, 1, true)).toBe(0)
  })
})

describe('bonusXp', () => {
  it('gives 20, plus 10 when flawless', () => {
    expect(bonusXp({ flawless: false, heartsOff: false })).toEqual({ completion: 20, flawless: 0 })
    expect(bonusXp({ flawless: true, heartsOff: false })).toEqual({ completion: 20, flawless: 10 })
  })
  it('gives nothing without hearts', () => {
    expect(bonusXp({ flawless: true, heartsOff: true })).toEqual({ completion: 0, flawless: 0 })
  })
})

describe('applyRepeatDiscount', () => {
  it('halves and rounds on a repeat day only', () => {
    expect(applyRepeatDiscount(100, false)).toBe(100)
    expect(applyRepeatDiscount(100, true)).toBe(50)
    expect(applyRepeatDiscount(33, true)).toBe(17)
    expect(applyRepeatDiscount(0, true)).toBe(0)
  })
})

describe('repeat taper', () => {
  it('is 100%, 50%, 25%, then 0 for earlier runs of the same lesson today', () => {
    expect([0, 1, 2, 3, 9].map(repeatFactor)).toEqual([1, 0.5, 0.25, 0, 0])
    expect([0, 1, 2, 3].map((n) => applyRepeatDiscount(100, n))).toEqual([100, 50, 25, 0])
    expect(applyRepeatDiscount(10, 2)).toBe(3)
  })
})
