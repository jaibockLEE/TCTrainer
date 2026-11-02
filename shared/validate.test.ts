import { describe, expect, it } from 'vitest'
import { genCards, genDays, genLessons, genMastery, genReviews, seeded } from './merge/gen'
import { mergeCards, mergeDays, mergeLessons, mergeMastery } from './merge'
import { pageIdForCard, pageIdForDay, pageIdForMastery, pageNumber, pageIdFromNumber, jsonBytes, emptyPage } from './pages'
import { findForbiddenKey, MAX_CARDS_PER_PAGE, MAX_REVIEW_ROWS, validatePage } from './validate'

const NOW = Date.UTC(2026, 10, 1, 12)
const OK = Date.UTC(2026, 9, 15)
const errs = (r: { ok: boolean; errors?: string[] }) => (r.ok ? [] : (r.errors ?? []))
const chunk = (rows: unknown[]) => ({ schema: 1, deviceId: 'dev', n: 0, rows })
const goodCard = (over: Record<string, unknown> = {}) => ({
  id: 'w1:recall', wordId: 'w1', skill: 'recall', introduced: '2026-10-05', due: OK, stability: 1, difficulty: 2,
  elapsed_days: 0, scheduled_days: 1, learning_steps: 0, reps: 2, lapses: 0, state: 2, last_review: OK, ...over,
})

describe('validatePage accepts what the generators and merges produce', () => {
  it('accepts merged generated pages (also with unknown extra fields)', () => {
    for (let s = 1; s <= 60; s++) {
      const r = seeded(s)
      expect(errs(validatePage('cards', mergeCards(genCards(r), genCards(r)), { now: NOW }))).toEqual([])
      expect(errs(validatePage('days', mergeDays(genDays(r), genDays(r)), { now: NOW }))).toEqual([])
      expect(errs(validatePage('lessons', mergeLessons(genLessons(r), genLessons(r)), { now: NOW }))).toEqual([])
      expect(errs(validatePage('mastery', mergeMastery(genMastery(r), genMastery(r)), { now: NOW }))).toEqual([])
      expect(errs(validatePage('reviews', genReviews(r), { now: NOW }))).toEqual([])
    }
  })
  it('accepts empty pages', () => {
    for (const k of ['cards', 'days', 'lessons', 'mastery', 'reviews'] as const) {
      const p = emptyPage(k, k === 'days' ? '2026-10' : k === 'reviews' ? 'dev:0' : undefined)
      expect(errs(validatePage(k, p))).toEqual([])
    }
  })
})

describe('reviews bounds', () => {
  it('accepts a good row', () => expect(validatePage('reviews', chunk([['w1:recall', 3, 2, OK, 1200]]), { now: NOW }).ok).toBe(true))
  it.each([[0], [5], [2.5], ['3']])('rejects rating %s', (rating) => {
    expect(validatePage('reviews', chunk([['w1:recall', rating, 2, OK, 1]]), { now: NOW }).ok).toBe(false)
  })
  it('rejects times before 2024 and more than 5 minutes in the future', () => {
    expect(validatePage('reviews', chunk([['c', 3, 2, Date.UTC(2023, 11, 31), 1]]), { now: NOW }).ok).toBe(false)
    expect(validatePage('reviews', chunk([['c', 3, 2, NOW + 4 * 60_000, 1]]), { now: NOW }).ok).toBe(true)
    expect(validatePage('reviews', chunk([['c', 3, 2, NOW + 6 * 60_000, 1]]), { now: NOW }).ok).toBe(false)
    expect(validatePage('reviews', chunk([['c', 3, 2, NOW + 6 * 60_000, 1]])).ok).toBe(true)
  })
  it('rejects bad shapes, state and duration', () => {
    expect(validatePage('reviews', chunk([['c', 3, 2, OK]])).ok).toBe(false)
    expect(validatePage('reviews', chunk([['c', 3, 9, OK, 1]])).ok).toBe(false)
    expect(validatePage('reviews', chunk([['c', 3, 1, OK, -1]])).ok).toBe(false)
    expect(validatePage('reviews', chunk([[7, 3, 1, OK, 1]])).ok).toBe(false)
    expect(validatePage('reviews', { ...chunk([]), deviceId: 'x'.repeat(65) }).ok).toBe(false)
  })
  it('caps rows per chunk at 500', () => {
    const row = ['c', 3, 2, OK, 1]
    expect(validatePage('reviews', chunk(Array(MAX_REVIEW_ROWS).fill(row))).ok).toBe(true)
    expect(validatePage('reviews', chunk(Array(MAX_REVIEW_ROWS + 1).fill(row))).ok).toBe(false)
  })
  it('checks the chunk against its page id', () => {
    expect(validatePage('reviews', chunk([]), { pageId: 'dev:0' }).ok).toBe(true)
    expect(validatePage('reviews', chunk([]), { pageId: 'dev:1' }).ok).toBe(false)
  })
})

describe('cards bounds', () => {
  const page = (c: Record<string, unknown>) => ({ schema: 1, cards: { [String(c.id)]: c } })
  it('accepts a good card on its page and rejects it on another', () => {
    expect(validatePage('cards', page(goodCard()), { now: NOW, pageId: pageIdForCard('w1') }).ok).toBe(true)
    const other = Array.from({ length: 32 }, (_, i) => 'c' + String(i).padStart(2, '0')).find((p) => p !== pageIdForCard('w1')) as string
    expect(validatePage('cards', page(goodCard()), { pageId: other }).ok).toBe(false)
  })
  it.each([
    ['state', { state: 4 }], ['skill', { skill: 'x', id: 'w1:x' }], ['id/key', { id: 'w1:writing' }], ['reps', { reps: -1 }],
    ['stability', { stability: 'a' }], ['introduced', { introduced: '5 Oct' }], ['future last_review', { last_review: NOW + 3_600_000 }],
    ['wordId length', { wordId: 'x'.repeat(101), id: 'x'.repeat(101) + ':recall' }],
  ])('rejects a bad %s', (_n, over) => {
    const c = goodCard(over)
    const p = { schema: 1, cards: { 'w1:recall': c } }
    expect(validatePage('cards', p, { now: NOW }).ok).toBe(false)
  })
  it('caps cards per page', () => {
    const cards: Record<string, unknown> = {}
    for (let i = 0; i <= MAX_CARDS_PER_PAGE; i++) cards[`w${i}:recall`] = goodCard({ id: `w${i}:recall`, wordId: `w${i}` })
    expect(validatePage('cards', { schema: 1, cards }).ok).toBe(false)
  })
})

describe('days, lessons, mastery bounds', () => {
  const day = (over: Record<string, unknown> = {}) => ({ schema: 1, month: '2026-10', days: { '2026-10-05': { date: '2026-10-05', answers: { flashcards: 3 }, finished: ['flashcards'], xp: 30, xpBy: { review: 30 }, ...over } } })
  it('accepts a good day and checks the month and keys', () => {
    expect(validatePage('days', day(), { now: NOW, pageId: pageIdForDay('2026-10-05') }).ok).toBe(true)
    expect(validatePage('days', day(), { pageId: '2026-09' }).ok).toBe(false)
    expect(validatePage('days', day({ date: '2026-10-06' })).ok).toBe(false)
    expect(validatePage('days', { ...day(), month: '2026-9' }).ok).toBe(false)
  })
  it.each([[{ xp: -1 }], [{ xp: 1.5 }], [{ answers: { a: -2 } }], [{ complete: 'yes' }], [{ lessonMs: 90_000_000 }], [{ xpBy: { lesson: 'x' } }]])('rejects %j', (over) => {
    expect(validatePage('days', day(over)).ok).toBe(false)
  })
  const lesson = (over: Record<string, unknown> = {}) => ({ schema: 1, lessons: { '4-5': { lessonId: '4-5', completedAt: OK, runs: 2, bestAccuracy: 0.9, lastAccuracy: 1, xpTotal: 80, missed: { w1: 1 }, ...over } } })
  it('accepts a lesson and bounds accuracy 0..1', () => {
    expect(validatePage('lessons', lesson(), { now: NOW }).ok).toBe(true)
    expect(validatePage('lessons', lesson({ bestAccuracy: 1.01 })).ok).toBe(false)
    expect(validatePage('lessons', lesson({ lastAccuracy: -0.1 })).ok).toBe(false)
    expect(validatePage('lessons', lesson({ runs: -1 })).ok).toBe(false)
    expect(validatePage('lessons', lesson({ completedAt: 5 })).ok).toBe(false)
    expect(validatePage('lessons', lesson({ missed: { w1: 'a' } })).ok).toBe(false)
  })
  const mastery = (key: string, over: Record<string, unknown> = {}) => ({
    schema: 1, rows: { [key]: { key, kind: key[0] === 'w' ? 'word' : 'char', level: 1, lastGainDay: '2026-10-05', passDays: [], updatedAt: OK, ...over } },
  })
  it('bounds mastery level 0..5 for words and 0..3 for characters', () => {
    expect(validatePage('mastery', mastery('w:1-1-1', { level: 5 }), { pageId: pageIdForMastery('w:1-1-1') }).ok).toBe(true)
    expect(validatePage('mastery', mastery('w:1-1-1', { level: 6 })).ok).toBe(false)
    expect(validatePage('mastery', mastery('c:你', { level: 3 })).ok).toBe(true)
    expect(validatePage('mastery', mastery('c:你', { level: 4 })).ok).toBe(false)
    expect(validatePage('mastery', mastery('c:你', { level: -1 })).ok).toBe(false)
  })
  it('checks mastery keys, kind, passDays and the writing profile', () => {
    expect(validatePage('mastery', mastery('x:1')).ok).toBe(false)
    expect(validatePage('mastery', mastery('c:你', { kind: 'word' })).ok).toBe(false)
    expect(validatePage('mastery', mastery('c:你', { passDays: Array(11).fill('2026-10-01') })).ok).toBe(false)
    expect(validatePage('mastery', mastery('w:1', { writing: { guided: 1 } })).ok).toBe(false)
    const w = { guided: 1, reliable: 1, blind: 0, blindOk: 0, blindDays: [], requiredReliable: 3, attempts: [{ m: 1, d: '2026-10-01', mode: 'guided' }] }
    expect(validatePage('mastery', mastery('c:你', { writing: w })).ok).toBe(true)
    expect(validatePage('mastery', mastery('c:你', { writing: { ...w, attempts: [{ m: 1, d: '2026-10-01', mode: 'x' }] } })).ok).toBe(false)
  })
})

describe('structure and size', () => {
  it('rejects non-objects and unknown kinds', () => {
    expect(validatePage('cards', null).ok).toBe(false)
    expect(validatePage('cards', []).ok).toBe(false)
    expect(validatePage('nope' as 'cards', {}).ok).toBe(false)
    expect(validatePage('cards', { cards: {} }).ok).toBe(false)
  })
  it('rejects prototype-pollution keys anywhere', () => {
    const evil = JSON.parse('{"schema":1,"lessons":{},"x":{"__proto__":{"a":1}}}')
    expect(findForbiddenKey(evil)).toBe('$.x.__proto__')
    expect(validatePage('lessons', evil).ok).toBe(false)
    expect(validatePage('lessons', JSON.parse('{"schema":1,"lessons":{"constructor":{}}}')).ok).toBe(false)
  })
  it('rejects over-deep values and oversized pages', () => {
    let deep: unknown = 1
    for (let i = 0; i < 12; i++) deep = { a: deep }
    expect(validatePage('lessons', { schema: 1, lessons: {}, deep }).ok).toBe(false)
    expect(validatePage('lessons', { schema: 1, lessons: {}, blob: 'x'.repeat(1024 * 1024) }).ok).toBe(false)
  })
  it('limits the number of reported errors', () => {
    const rows = Array(500).fill(['c', 9, 9, 0, -1])
    const r = validatePage('reviews', chunk(rows))
    expect(r.ok).toBe(false)
    expect(errs(r).length).toBeLessThanOrEqual(20)
  })
  it('measures UTF-8 bytes', () => {
    expect(jsonBytes('a')).toBe(3)
    expect(jsonBytes('你')).toBe(5)
    expect(jsonBytes('😀')).toBe(6)
  })
})

describe('page ids', () => {
  it('are stable and in range', () => {
    expect(pageIdForCard('4-5-12')).toBe(pageIdForCard('4-5-12'))
    const ids = new Set<string>()
    for (let i = 0; i < 2000; i++) ids.add(pageIdForCard(`1-1-${i}`))
    expect(ids.size).toBe(32)
    expect([...ids].every((x) => /^c(0\d|[12]\d|3[01])$/.test(x))).toBe(true)
    for (let i = 0; i < 500; i++) expect(pageIdForMastery(`c:${i}`)).toMatch(/^m(0\d|1[0-5])$/)
  })
  it('match known FNV-1a values (pin the algorithm)', () => {
    // fnv1a('') = 0x811c9dc5 = 2166136261; 2166136261 % 32 = 5, % 16 = 5.
    expect(pageIdForCard('')).toBe('c05')
    expect(pageIdForMastery('')).toBe('m05')
    // fnv1a('a') = 0xe40c292c = 3826002220; % 32 = 12, % 16 = 12.
    expect(pageIdForCard('a')).toBe('c12')
    expect(pageIdForMastery('a')).toBe('m12')
  })
  it('days are YYYY-MM', () => {
    expect(pageIdForDay('2026-11-01')).toBe('2026-11')
    expect(() => pageIdForDay('2026-1-1')).toThrow(RangeError)
  })
  it('numbers round-trip for every kind but reviews', () => {
    for (const [kind, id] of [['cards', 'c07'], ['mastery', 'm15'], ['lessons', 'all'], ['days', '2026-11']] as const) {
      expect(pageIdFromNumber(kind, pageNumber(kind, id))).toBe(id)
    }
    expect(pageNumber('days', '2026-11')).toBe(2026 * 12 + 10)
    expect(pageNumber('cards', 'c32')).toBe(-1)
    expect(pageNumber('reviews', 'dev1:3')).toBe(3 * 2 ** 20 + (pageNumber('reviews', 'dev1:0')))
    expect(pageNumber('reviews', 'nodelimiter')).toBe(-1)
  })
})

describe('days: per-lesson XP bounds', () => {
  const page = (xpByLesson: unknown) => ({ schema: 1, month: '2026-10', days: { '2026-10-05': { date: '2026-10-05', answers: {}, finished: [], xp: 50, xpByLesson } } })
  it('accepts lesson ids with whole non-negative XP', () => expect(validatePage('days', page({ '1-1': 10, '2-3': 40 }), { now: NOW }).ok).toBe(true))
  it.each([[{ b2: 5 }], [{ '2-3': -1 }], [{ '2-3': 1.5 }], [{ '0-1': 3 }], [{ '2-3': 'x' }], ['nope'], [[1]]])('rejects %j', (v) => {
    expect(validatePage('days', page(v), { now: NOW }).ok).toBe(false)
  })
  it('rejects more than 40 lessons in one day', () => {
    const many = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`${1 + Math.floor(i / 20)}-${(i % 20) + 1}`, 1]))
    expect(validatePage('days', page(many), { now: NOW }).ok).toBe(false)
  })
})
