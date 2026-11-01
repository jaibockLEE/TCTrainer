import { describe, expect, it } from 'vitest'
import type { MasteryRecord } from '../lib/mastery'
import { levelHistogram } from '../lib/mastery'
import { BOOKS, findLesson } from '../lib/vocab'
import {
  LEVEL_NAMES, bookRows, bookRowSummary, chooseSuggestion, formatPct, histogramModel, lessonHistogram, lessonMasteryView, levelLabel, levelName,
  masterySpoken, masteryText, movedUpView, segmentWidths, suggestionText, wordLevel, wordsMovedUp,
} from './masteryView'

const rec = (wordId: string, level: number): [string, MasteryRecord] => [`w:${wordId}`, { key: `w:${wordId}`, kind: 'word', level, lastGainDay: '2026-10-01', passDays: [], updatedAt: 0 }]
const mapOf = (rows: [string, number][]) => new Map(rows.map(([id, l]) => rec(id, l)))
const lessonIds = (book: number, lesson: number) => findLesson(book, lesson)!.words.filter((w) => !w.repeatOf).map((w) => w.id)
const fill = (book: number, lesson: number, level: number) => lessonIds(book, lesson).map((id): [string, number] => [id, level])

describe('labels', () => {
  it('names the six levels', () => {
    expect([...LEVEL_NAMES]).toEqual(['New', 'Seen', 'Recognised', 'Recalled', 'Written', 'Mastered'])
    expect(levelName(3)).toBe('Recalled')
    expect(levelLabel(3)).toBe('Level 3 of 5: Recalled')
    expect(levelLabel(9)).toBe('Level 5 of 5: Mastered')
    expect(levelLabel(-1)).toBe('Level 0 of 5: New')
  })
  it('formats percents', () => {
    expect(formatPct(61.6)).toBe('62%')
    expect(formatPct(-3)).toBe('0%')
    expect(formatPct(140)).toBe('100%')
    expect(formatPct(Number.NaN)).toBe('0%')
    expect(masteryText(62)).toBe('Mastery 62%')
    expect(masterySpoken(62)).toBe('Mastery 62 percent')
    expect(masterySpoken(90, 'mastered')).toBe('Mastery 90 percent, Mastered')
  })
})

describe('lesson values', () => {
  it('reads levels with zero for unseen words', () => {
    const m = mapOf([['b4-3-1', 4]])
    expect(wordLevel(m, 'b4-3-1')).toBe(4)
    expect(wordLevel(m, 'b4-3-2')).toBe(0)
  })
  it('counts a lesson histogram over study words', () => {
    const m = mapOf([['b4-3-1', 5], ['b4-3-2', 2], ['b4-3-3', 2]])
    const h = lessonHistogram(4, 3, m)
    expect(h[5]).toBe(1)
    expect(h[2]).toBe(2)
    expect(h.reduce((a, b) => a + b, 0)).toBe(lessonIds(4, 3).length)
  })
  it('gives the Mastered badge at >= 85% with >= 80% of words at level >= 4', () => {
    expect(lessonMasteryView(4, 3, mapOf(fill(4, 3, 5))).badge).toBe('mastered')
    const ids = lessonIds(4, 3)
    // Everyone at level 4 is 80%: not enough for the 85% rule.
    expect(lessonMasteryView(4, 3, mapOf(fill(4, 3, 4))).badge).toBeNull()
    // A fifth of the words sit at level 1: mean mastery stays under 85%.
    const mixed = mapOf(ids.map((id, i): [string, number] => [id, i % 5 === 0 ? 1 : 5]))
    expect(lessonMasteryView(4, 3, mixed).badge).toBeNull()
  })
  it('flags a started lesson from level 1', () => {
    expect(lessonMasteryView(4, 3, new Map()).started).toBe(false)
    expect(lessonMasteryView(4, 3, mapOf([['b4-3-1', 1]])).started).toBe(true)
  })
})

describe('chooseSuggestion', () => {
  const cands = [{ book: 4, lesson: 3 }, { book: 4, lesson: 4 }, { book: 1, lesson: 1 }]
  it('returns null when nothing has been started', () => {
    expect(chooseSuggestion(cands, new Map())).toBeNull()
  })
  it('picks the lowest-mastery started lesson', () => {
    const m = mapOf([...fill(4, 3, 3), ['b1-1-1', 1]])
    const s = chooseSuggestion(cands, m)
    expect(s && [s.book, s.lesson]).toEqual([1, 1])
    expect(s?.text).toMatch(/^Strengthen Lesson 1 in Book 1 \(\d+% mastered\)$/)
  })
  it('skips the Continue target, unstarted lessons and Mastered lessons', () => {
    const m = mapOf([...fill(4, 3, 3), ['b1-1-1', 1], ...fill(4, 4, 5)])
    expect(chooseSuggestion(cands, m, { book: 1, lesson: 1 })).toMatchObject({ book: 4, lesson: 3 })
    expect(chooseSuggestion([{ book: 1, lesson: 1 }], m, { book: 1, lesson: 1 })).toBeNull()
    expect(chooseSuggestion([{ book: 4, lesson: 4 }], m)).toBeNull()
  })
  it('breaks ties toward the earlier lesson', () => {
    const m = mapOf([['b4-3-1', 2], ['b4-4-1', 2]])
    const a = lessonMasteryView(4, 3, m).pct
    const b = lessonMasteryView(4, 4, m).pct
    const s = chooseSuggestion([{ book: 4, lesson: 4 }, { book: 4, lesson: 3 }], m)
    expect(s?.lesson).toBe(a <= b ? 3 : 4)
  })
  it('words the line neutrally', () => {
    expect(suggestionText(4, 3, 39.6)).toBe('Strengthen Lesson 3 in Book 4 (40% mastered)')
  })
})

describe('book rows and histogram', () => {
  it('aggregates per book with level counts that sum to the book total', () => {
    const m = mapOf([...fill(4, 3, 5), ['b1-1-1', 2]])
    const rows = bookRows(BOOKS, m, (b) => levelHistogram(m, b))
    expect(rows.map((r) => r.book)).toEqual([...BOOKS].sort((a, b) => a - b))
    const b4 = rows.find((r) => r.book === 4)!
    expect(b4.counts[5]).toBe(lessonIds(4, 3).length)
    expect(b4.pct).toBeGreaterThan(0)
    expect(b4.counts.reduce((a, c) => a + c, 0)).toBe(b4.total)
    expect(bookRowSummary(b4)).toContain('Book 4: mastery')
    expect(bookRowSummary(b4)).toContain(`${b4.counts[5]} Mastered`)
  })
  it('turns counts into stacked widths that sum to 100', () => {
    const w = segmentWidths([5, 5, 0, 0, 0, 10])
    expect(w).toEqual([25, 25, 0, 0, 0, 50])
    expect(segmentWidths([0, 0, 0, 0, 0, 0]).every((x) => x === 0)).toBe(true)
  })
  it('scales six bars on one axis starting at 0', () => {
    const m = histogramModel([120, 30, 10, 0, 5, 1])
    expect(m.bars).toHaveLength(6)
    expect(m.ticks[0].value).toBe(0)
    expect(m.top).toBeGreaterThanOrEqual(120)
    expect(m.ticks[m.ticks.length - 1].value).toBe(m.top)
    const base = m.box.height - m.box.bottom
    for (const b of m.bars) expect(b.y + b.height).toBeCloseTo(base)
    expect(m.bars[0].height).toBeGreaterThan(m.bars[1].height)
    expect(m.bars[3].height).toBe(2) // an empty level keeps a stub
    expect(m.summary).toContain('120 New')
    expect(m.summary).toContain('1 Mastered')
  })
  it('copes with all zeros', () => {
    const m = histogramModel([0, 0, 0, 0, 0, 0])
    expect(m.top).toBeGreaterThan(0)
    expect(m.bars.every((b) => Number.isFinite(b.y) && b.height === 2)).toBe(true)
  })
})

describe('words moved up', () => {
  it('lists only words whose level rose, biggest rise first', () => {
    const before = mapOf([['b4-3-1', 2], ['b4-3-2', 3], ['b4-3-3', 4]])
    const after = mapOf([['b4-3-1', 4], ['b4-3-2', 3], ['b4-3-3', 5], ['b4-3-4', 1]])
    const moves = wordsMovedUp(before, after)
    expect(moves.map((m) => [m.wordId, m.from, m.to])).toEqual([['b4-3-1', 2, 4], ['b4-3-3', 4, 5], ['b4-3-4', 0, 1]])
  })
  it('ignores characters and unchanged or equal data', () => {
    const a = new Map([...mapOf([['b4-3-1', 2]]), ['c:嘗', { key: 'c:嘗', kind: 'char' as const, level: 2, lastGainDay: '', passDays: [], updatedAt: 0 }]])
    expect(wordsMovedUp(mapOf([['b4-3-1', 2]]), a)).toEqual([])
    expect(movedUpView([])).toBeNull()
  })
  it('caps the listed words at five but counts all of them', () => {
    const ids = lessonIds(4, 3).slice(0, 7)
    const v = movedUpView(wordsMovedUp(new Map(), mapOf(ids.map((id): [string, number] => [id, 2]))))!
    expect(v.total).toBe(7)
    expect(v.heading).toBe('7 words moved up')
    expect(v.items).toHaveLength(5)
    expect(v.items[0].text).toMatch(/ is now Recognised$/)
  })
  it('uses the singular for one word', () => {
    const v = movedUpView(wordsMovedUp(new Map(), mapOf([['b4-3-2', 4]])))!
    expect(v.heading).toBe('1 word moved up')
    expect(v.items[0].text).toBe('棟 is now Written')
  })
})
