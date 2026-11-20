import { describe, expect, it } from 'vitest'
import { Rating } from 'ts-fsrs'
import { allowedMistakes, reliableMaxMistakes, STROKE_LENIENCY, strokeLeniency, writingThresholds } from './strokeAllowance'
import { gradeWriting, worstWritingGrade } from './grading'
import { evidenceFromAttempt } from './writeEvidence'

describe('allowedMistakes', () => {
  it('scales with the stroke count at the boundaries', () => {
    const table: [number, number][] = [[1, 0], [2, 1], [5, 1], [6, 2], [10, 2], [11, 3], [15, 3], [16, 4], [20, 4], [21, 5]]
    for (const [strokes, allowed] of table) expect(allowedMistakes(strokes), `${strokes} strokes`).toBe(allowed)
  })
  it('an unknown stroke count allows nothing (callers fall back to their old thresholds)', () => {
    for (const s of [undefined, 0, -3, NaN, Infinity]) expect(allowedMistakes(s)).toBe(0)
  })
  it('the reliable limit is 2, or the allowance when larger', () => {
    expect([undefined, 1, 5, 10, 11, 16].map((s) => reliableMaxMistakes(s))).toEqual([2, 2, 2, 2, 3, 4])
  })
  it('traced thresholds are never stricter than blank ones', () => {
    for (let s = 1; s <= 40; s++) {
      const b = writingThresholds(s, false); const t = writingThresholds(s, true)
      expect(t.good).toBeGreaterThanOrEqual(b.good)
      expect(t.hard).toBeGreaterThanOrEqual(b.hard)
      expect(b.hard).toBeGreaterThan(b.good)
    }
  })
})

describe('gradeWriting by stroke count', () => {
  const blank = (mistakes: number, strokes?: number) => gradeWriting({ checked: 1, mistakes, usedDemo: false, tracing: false, strokes })
  const traced = (mistakes: number, strokes?: number) => gradeWriting({ checked: 1, mistakes, usedDemo: false, tracing: true, strokes })

  it('blank square: <= allowed Good, up to twice the allowance (at least one more) Hard, more Again', () => {
    // [strokes, last Good, last Hard]
    const table: [number, number, number][] = [[1, 0, 1], [2, 1, 2], [5, 1, 2], [6, 2, 4], [10, 2, 4], [11, 3, 6], [15, 3, 6], [16, 4, 8]]
    for (const [s, good, hard] of table) {
      expect(blank(good, s), `${s} strokes, ${good} mistakes`).toBe(Rating.Good)
      expect(blank(good + 1, s), `${s} strokes, ${good + 1} mistakes`).toBe(Rating.Hard)
      expect(blank(hard, s), `${s} strokes, ${hard} mistakes`).toBe(Rating.Hard)
      expect(blank(hard + 1, s), `${s} strokes, ${hard + 1} mistakes`).toBe(Rating.Again)
    }
  })

  it('紅燒魚 (9, 16, 11 strokes) written in blank squares with 2, 4 and 3 mistakes is Good', () => {
    const word = [[9, 2], [16, 4], [11, 3]].map(([strokes, mistakes]) => ({ checked: 1, mistakes, usedDemo: false, tracing: false, strokes }))
    expect(worstWritingGrade(word)).toBe(Rating.Good)
  })

  it('traced: <= max(2, allowed) Good, <= max(5, 2 x allowed) Hard, more Again', () => {
    expect([2, 3, 5, 6].map((m) => traced(m, 4))).toEqual([Rating.Good, Rating.Hard, Rating.Hard, Rating.Again])
    expect([3, 4, 8, 9].map((m) => traced(m, 16))).toEqual([Rating.Good, Rating.Good, Rating.Hard, Rating.Again])
    expect([6, 7].map((m) => traced(m, 13))).toEqual([Rating.Hard, Rating.Again])  // allowed 3: Hard up to max(5, 6)
  })

  it('an unknown stroke count keeps the old thresholds', () => {
    expect([0, 1, 2].map((m) => blank(m))).toEqual([Rating.Good, Rating.Hard, Rating.Again])
    expect([2, 3, 5, 6].map((m) => traced(m))).toEqual([Rating.Good, Rating.Hard, Rating.Hard, Rating.Again])
  })

  it('the stroke demo is still Again, whatever the stroke count', () => {
    expect(gradeWriting({ checked: 1, mistakes: 0, usedDemo: true, tracing: false, strokes: 20 })).toBe(Rating.Again)
    expect(gradeWriting({ checked: 1, mistakes: 0, usedDemo: true, tracing: true, strokes: 20 })).toBe(Rating.Again)
  })
})

describe('worstWritingGrade', () => {
  const c = (mistakes: number, strokes: number, usedDemo = false) => ({ checked: 1, mistakes, usedDemo, tracing: false, strokes })
  it('the word is its worst character, each judged by its own stroke count', () => {
    expect(worstWritingGrade([c(0, 1), c(2, 9)])).toBe(Rating.Good)
    expect(worstWritingGrade([c(1, 1), c(2, 9)])).toBe(Rating.Hard)   // one-stroke character: 1 mistake is Hard
    expect(worstWritingGrade([c(0, 1), c(5, 9)])).toBe(Rating.Again)
    expect(worstWritingGrade([c(0, 16, true), c(0, 2)])).toBe(Rating.Again)
  })
  it('is undefined when no character could be checked', () => {
    expect(worstWritingGrade([])).toBeUndefined()
    expect(worstWritingGrade([{ checked: 0, mistakes: 0, usedDemo: false, tracing: false }])).toBeUndefined()
  })
})

describe('standalone character evidence', () => {
  it('qualifies with at most max(2, allowed) mistakes and no demo', () => {
    expect(evidenceFromAttempt({ mistakes: 2, demo: false }).qualified).toBe(true)
    expect(evidenceFromAttempt({ mistakes: 3, demo: false }).qualified).toBe(false)
    expect(evidenceFromAttempt({ mistakes: 3, demo: false, strokes: 11 }).qualified).toBe(true)
    expect(evidenceFromAttempt({ mistakes: 4, demo: false, strokes: 11 }).qualified).toBe(false)
    expect(evidenceFromAttempt({ mistakes: 0, demo: true, strokes: 16 })).toEqual({ qualified: false, assisted: true })
  })
})

describe('strokeLeniency (how far a stroke may stray from the model)', () => {
  it('a finger or a small box is the most lenient; a mouse on a big box a little less; both above the library default 1', () => {
    expect(strokeLeniency(true, 400)).toBe(STROKE_LENIENCY.touch)
    expect(strokeLeniency(false, 320)).toBe(STROKE_LENIENCY.touch)
    expect(strokeLeniency(false, 321)).toBe(STROKE_LENIENCY.precise)
    expect(STROKE_LENIENCY.touch).toBeGreaterThan(STROKE_LENIENCY.precise)
    expect(STROKE_LENIENCY.precise).toBeGreaterThan(1)
  })
  it('more lenient than before (lessons used 1.2 on touch, practice the default 1)', () => {
    expect(STROKE_LENIENCY.touch).toBeGreaterThan(1.2)
  })
})

describe('strokeLeniency scales with stroke count (like the mistake allowance)', () => {
  it('adds 0.1 per band of five strokes beyond the first, capped at the maximum', () => {
    expect(strokeLeniency(true, 400, 320, 1)).toBe(1.5)
    expect(strokeLeniency(true, 400, 320, 5)).toBe(1.5)
    expect(strokeLeniency(true, 400, 320, 6)).toBe(1.6)
    expect(strokeLeniency(true, 400, 320, 10)).toBe(1.6)
    expect(strokeLeniency(true, 400, 320, 11)).toBe(1.7)
    expect(strokeLeniency(true, 400, 320, 16)).toBe(1.8)
    expect(strokeLeniency(true, 400, 320, 25)).toBe(1.9) // 灣
    expect(strokeLeniency(true, 400, 320, 40)).toBe(STROKE_LENIENCY.max)
    expect(strokeLeniency(false, 400, 320, 12)).toBe(1.45)
  })
  it('an unknown stroke count adds nothing', () => {
    expect(strokeLeniency(true, 400, 320)).toBe(STROKE_LENIENCY.touch)
    expect(strokeLeniency(false, 400, 320, Number.NaN)).toBe(STROKE_LENIENCY.precise)
  })
})
