import { describe, expect, it } from 'vitest'
import { TOCFL_LEVELS, tocflCounts, tocflProgress } from './tocfl'

describe('the TOCFL levels table', () => {
  it('has the seven listed levels with rising cumulative totals', () => {
    expect(TOCFL_LEVELS.map((l) => l.words)).toEqual([160, 394, 741, 1226, 2399, 4741, 7517])
    expect(TOCFL_LEVELS.map((l) => l.zh)).toEqual(['準備級一級', '準備級二級', '入門級', '基礎級', '進階級', '高階級', '流利級'])
    expect(TOCFL_LEVELS.map((l) => l.cefr)).toEqual([null, null, 'A1', 'A2', 'B1', 'B2', 'C1'])
    expect(TOCFL_LEVELS.map((l) => l.band)).toEqual(['novice', 'novice', 'A', 'A', 'B', 'B', 'C'])
  })
})

describe('tocflCounts', () => {
  it('counts Recalled as the lighter part and Written + Mastered as the darker part; New, Seen, Recognised do not count', () => {
    expect(tocflCounts([100, 50, 40, 30, 20, 10])).toEqual({ recalled: 30, strong: 30, total: 60 })
    expect(tocflCounts([5, 5, 5, 0, 0, 0])).toEqual({ recalled: 0, strong: 0, total: 0 })
    expect(tocflCounts([])).toEqual({ recalled: 0, strong: 0, total: 0 })
  })
  it('ignores bad values', () => {
    expect(tocflCounts([0, 0, 0, Number.NaN, -3, 2.7])).toEqual({ recalled: 0, strong: 2, total: 2 })
  })
})

describe('tocflProgress', () => {
  it('0 words: nothing reached, aiming at Novice 1 on a 0..160 bar', () => {
    const p = tocflProgress(0, 0)
    expect(p).toMatchObject({ total: 0, reached: -1, next: 0, min: 0, max: 160, value: 0, toGo: 160, fill: 0, strongFrac: 0, recalledFrac: 0 })
  })
  it('just below Novice 1', () => {
    const p = tocflProgress(100, 59)
    expect(p).toMatchObject({ total: 159, reached: -1, next: 0, min: 0, max: 160, toGo: 1 })
    expect(p.fill).toBeCloseTo(159 / 160)
  })
  it('exactly 160 reaches Novice 1, and the bar starts over toward Novice 2 (160..394)', () => {
    const p = tocflProgress(160, 0)
    expect(p).toMatchObject({ total: 160, reached: 0, next: 1, min: 160, max: 394, value: 160, toGo: 234, fill: 0 })
  })
  it('between levels: the bar is the share of the way from the previous total to the next', () => {
    const p = tocflProgress(125, 120)
    expect(p).toMatchObject({ total: 245, reached: 0, next: 1, min: 160, max: 394, toGo: 149 })
    expect(p.fill).toBeCloseTo(85 / 234)
    // the filled part splits in proportion to the counts
    expect(p.strongFrac).toBeCloseTo((85 / 234) * (120 / 245))
    expect(p.recalledFrac).toBeCloseTo((85 / 234) * (125 / 245))
    expect(p.strongFrac + p.recalledFrac).toBeCloseTo(p.fill)
  })
  it('Novice 2 reached, next Level 1 at 741', () => {
    const p = tocflProgress(400, 0)
    expect(p).toMatchObject({ reached: 1, next: 2, min: 394, max: 741, toGo: 341, strongFrac: 0 })
  })
  it('exactly the last total reaches Level 5 with a full bar', () => {
    const p = tocflProgress(7000, 517)
    expect(p).toMatchObject({ total: 7517, reached: 6, next: -1, min: 4741, max: 7517, value: 7517, toGo: 0, fill: 1 })
  })
  it('beyond 7,517: still Level 5, the bar stays full and its value is clamped', () => {
    const p = tocflProgress(1000, 9000)
    expect(p).toMatchObject({ total: 10000, reached: 6, next: -1, value: 7517, toGo: 0, fill: 1 })
    expect(p.strongFrac).toBeCloseTo(0.9)
    expect(p.recalledFrac).toBeCloseTo(0.1)
  })
  it('every threshold, and one below it', () => {
    TOCFL_LEVELS.forEach((l, i) => {
      expect(tocflProgress(l.words, 0).reached).toBe(i)
      expect(tocflProgress(l.words - 1, 0).reached).toBe(i - 1)
    })
  })
  it('treats bad input as 0', () => {
    expect(tocflProgress(Number.NaN, -5)).toMatchObject({ total: 0, reached: -1, next: 0 })
  })
})
