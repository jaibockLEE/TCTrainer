import { describe, expect, it } from 'vitest'
import { emptyPage, type CardsPage, type DaysPage, type LessonsPage, type MasteryPage, type SyncCard } from '../pages'
import type { PageKind } from '../types'
import { genCards, genDays, genLessons, genMastery, genReviews, seeded, type Rng } from './gen'
import { mergeCards, mergeDays, mergeLessons, mergeMastery, mergePage, mergeReviews } from './index'

const RUNS = 400

type Merge = (a: unknown, b: unknown) => unknown
const suites: [PageKind, Merge, (r: Rng) => unknown][] = [
  ['cards', mergeCards, genCards],
  ['reviews', mergeReviews, genReviews],
  ['days', mergeDays, genDays],
  ['lessons', mergeLessons, genLessons],
  ['mastery', mergeMastery, genMastery],
]

describe.each(suites)('%s merge properties (seeded)', (kind, merge, gen) => {
  it('is commutative, associative and idempotent, and does not mutate inputs', () => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = seeded(seed * 7919)
      const a = gen(r), b = gen(r), c = gen(r)
      const snap = JSON.stringify([a, b, c])
      const ab = merge(a, b)
      expect(merge(b, a), `commutative, seed ${seed}`).toEqual(ab)
      expect(merge(merge(a, b), c), `associative, seed ${seed}`).toEqual(merge(a, merge(b, c)))
      expect(merge(merge(a, b), merge(c, a)), `associative 2, seed ${seed}`).toEqual(merge(merge(c, b), a))
      expect(merge(ab, ab), `idempotent, seed ${seed}`).toEqual(ab)
      expect(merge(ab, a), `absorbs inputs, seed ${seed}`).toEqual(ab)
      expect(merge(ab, b), `absorbs inputs, seed ${seed}`).toEqual(ab)
      expect(JSON.stringify([a, b, c]), 'inputs untouched').toBe(snap)
      // The dispatcher is the same function.
      expect(mergePage(kind, a, b)).toEqual(ab)
    }
  })

  it('merges an empty or missing side to the other page', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const a = gen(seeded(seed))
      const norm = merge(a, a)
      expect(merge(a, undefined)).toEqual(norm)
      expect(merge(null, a)).toEqual(norm)
      expect(merge(a, {})).toEqual(norm)
      expect(merge(a, emptyPage(kind))).toEqual(norm)
    }
    expect(merge(undefined, undefined)).toEqual(merge({}, {}))
  })

  it('tolerates junk without throwing', () => {
    for (const junk of [42, 'x', [], [1, 2], { cards: 5, rows: 'x', days: [], lessons: null }]) {
      expect(() => merge(junk, junk)).not.toThrow()
    }
  })
})

const card = (over: Partial<SyncCard> = {}): SyncCard => ({
  id: 'w1:recall', wordId: 'w1', skill: 'recall', introduced: '2026-10-05', due: 1, stability: 1, difficulty: 1,
  elapsed_days: 0, scheduled_days: 1, learning_steps: 0, reps: 2, lapses: 0, state: 2, last_review: 1000, ...over,
})
const cp = (...cs: SyncCard[]): CardsPage => ({ schema: 1, cards: Object.fromEntries(cs.map((c) => [c.id, c])) })

describe('cards rules', () => {
  it('the later last_review wins whole', () => {
    const a = card({ last_review: 2000, stability: 9, reps: 1 }), b = card({ last_review: 1000, stability: 3, reps: 8 })
    expect(mergeCards(cp(a), cp(b)).cards['w1:recall'].stability).toBe(9)
  })
  it('a reviewed card beats a never-reviewed one', () => {
    const a = card({ last_review: undefined, stability: 0 }), b = card({ last_review: 5, stability: 4 })
    expect(mergeCards(cp(a), cp(b)).cards['w1:recall'].stability).toBe(4)
  })
  it('ties go to more reps, then the smaller deviceId', () => {
    const more = card({ reps: 5, stability: 7 }), less = card({ reps: 2, stability: 1 })
    expect(mergeCards(cp(less), cp(more)).cards['w1:recall'].stability).toBe(7)
    const dA = card({ deviceId: 'dA', stability: 1 }), dB = card({ deviceId: 'dB', stability: 2 })
    expect(mergeCards(cp(dB), cp(dA)).cards['w1:recall'].stability).toBe(1)
  })
  it('introduced is the min, tries and struggle the max, whoever wins', () => {
    const a = card({ last_review: 2000, introduced: '2026-10-09', tries: 1, struggle: 5 })
    const b = card({ last_review: 1000, introduced: '2026-10-02', tries: 4, struggle: 2 })
    const m = mergeCards(cp(a), cp(b)).cards['w1:recall']
    expect(m).toMatchObject({ last_review: 2000, introduced: '2026-10-02', tries: 4, struggle: 5 })
  })
  it('keeps unknown fields of the winner and other cards of either side', () => {
    const a = card({ last_review: 2000, future: { v: 1 } }), b = card({ last_review: 1000, future: 'old' })
    const other = card({ id: 'w2:recall', wordId: 'w2' })
    const m = mergeCards(cp(a), cp(b, other))
    expect(m.cards['w1:recall'].future).toEqual({ v: 1 })
    expect(Object.keys(m.cards).sort()).toEqual(['w1:recall', 'w2:recall'])
  })
  it('does not copy __proto__ keys', () => {
    const evil = JSON.parse('{"schema":1,"cards":{"__proto__":{"id":"x"},"w1:recall":{"id":"w1:recall","last_review":1,"__proto__":{"polluted":1}}}}')
    const m = mergeCards(evil, undefined)
    expect(Object.keys(m.cards)).toEqual(['w1:recall'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('reviews rules', () => {
  const chunk = (...rows: [string, number, number, number, number][]) => ({ schema: 1, deviceId: 'd', n: 0, rows })
  it('unions by cardId|tMs, dedupes and sorts', () => {
    const m = mergeReviews(chunk(['b', 3, 2, 20, 5], ['a', 3, 2, 10, 5]), chunk(['a', 3, 2, 10, 5], ['a', 1, 0, 30, 1]))
    expect(m.rows).toEqual([['a', 3, 2, 10, 5], ['b', 3, 2, 20, 5], ['a', 1, 0, 30, 1]])
  })
  it('two cards at the same instant are both kept', () => {
    expect(mergeReviews(chunk(['a', 3, 2, 10, 5]), chunk(['b', 3, 2, 10, 5])).rows).toHaveLength(2)
  })
  it('conflicting duplicates keep a deterministic one', () => {
    expect(mergeReviews(chunk(['a', 4, 2, 10, 5]), chunk(['a', 1, 2, 10, 5])).rows).toEqual([['a', 1, 2, 10, 5]])
  })
  it('drops malformed rows', () => {
    expect(mergeReviews({ rows: [['a', 3], 'x', null, ['a', 3, 2, 10, 5]] }, undefined).rows).toEqual([['a', 3, 2, 10, 5]])
  })
})

describe('days rules', () => {
  const day = (d: Record<string, unknown>): DaysPage => ({ schema: 1, month: '2026-10', days: { '2026-10-01': { date: '2026-10-01', answers: {}, finished: [], ...d } } })
  const one = (a: Record<string, unknown>, b: Record<string, unknown>) => mergeDays(day(a), day(b)).days['2026-10-01']
  it('takes the max of every numeric field, per exercise and per source', () => {
    const m = one({ answers: { flashcards: 5, writing: 1 }, xpBy: { lesson: 30, review: 5 }, xp: 35, lessonMs: 1000, lessonRuns: 1 },
      { answers: { flashcards: 2, pinyin: 4 }, xpBy: { lesson: 10, review: 12, goal: 10 }, xp: 32, lessonMs: 5000, lessonRuns: 0 })
    expect(m.answers).toEqual({ flashcards: 5, writing: 1, pinyin: 4 })
    expect(m.xpBy).toEqual({ lesson: 30, review: 12, goal: 10 })
    expect(m).toMatchObject({ lessonMs: 5000, lessonRuns: 1 })
  })
  it('xp is max(own xp, sum of xpBy)', () => {
    expect(one({ xpBy: { lesson: 30 }, xp: 30 }, { xpBy: { review: 20 }, xp: 20 }).xp).toBe(50)
    expect(one({ xpBy: { lesson: 3 }, xp: 99 }, { xpBy: { review: 2 }, xp: 5 }).xp).toBe(99)
    expect(one({ xp: 40 }, { xp: 25 }).xp).toBe(40)
    expect(one({}, {}).xp).toBeUndefined()
  })
  it('finished is a union and complete an OR', () => {
    const m = one({ finished: ['writing'], complete: false }, { finished: ['flashcards', 'writing'], complete: true })
    expect(m.finished).toEqual(['flashcards', 'writing'])
    expect(m.complete).toBe(true)
    expect(one({ complete: false }, {}).complete).toBe(false)
    expect(one({}, {}).complete).toBeUndefined()
  })
  it('xpByLesson merges per lesson by max: a repeated or reordered sync never adds twice', () => {
    const a = { xpByLesson: { '2-3': 40, '1-1': 10 }, xp: 50 }
    const b = { xpByLesson: { '2-3': 25, '4-5': 7 }, xp: 32 }
    const m = one(a, b)
    expect(m.xpByLesson).toEqual({ '1-1': 10, '2-3': 40, '4-5': 7 })
    expect(one(b, a).xpByLesson).toEqual(m.xpByLesson)
    const again = mergeDays(day(m as Record<string, unknown>), day(a)).days['2026-10-01']
    expect(again.xpByLesson).toEqual(m.xpByLesson)
    expect(one(a, {}).xpByLesson).toEqual(a.xpByLesson)
    expect(one({}, {}).xpByLesson).toBeUndefined()
  })
  it('xpBackfill ORs and unknown fields survive', () => {
    const m = one({ xpBackfill: true, extra: 1 }, { newer: 'x' })
    expect(m).toMatchObject({ xpBackfill: true, extra: 1, newer: 'x' })
  })
})

describe('lessons rules', () => {
  const les = (o: Record<string, unknown>): LessonsPage => ({ schema: 1, lessons: { '4-5': { lessonId: '4-5', completedAt: 100, runs: 1, bestAccuracy: 0.5, lastAccuracy: 0.5, xpTotal: 10, missed: {}, ...o } as LessonsPage['lessons'][string] } })
  const one = (a: Record<string, unknown>, b: Record<string, unknown>) => mergeLessons(les(a), les(b)).lessons['4-5']
  it('maxes runs, bestAccuracy, xpTotal and completedAt', () => {
    expect(one({ runs: 3, bestAccuracy: 0.9, xpTotal: 5, completedAt: 100 }, { runs: 2, bestAccuracy: 0.6, xpTotal: 50, completedAt: 200 }))
      .toMatchObject({ runs: 3, bestAccuracy: 0.9, xpTotal: 50, completedAt: 200 })
  })
  it('lastAccuracy and missed come from the later completedAt', () => {
    const m = one({ completedAt: 100, lastAccuracy: 1, missed: { w1: 2 } }, { completedAt: 200, lastAccuracy: 0.25, missed: { w9: 1 } })
    expect(m).toMatchObject({ lastAccuracy: 0.25, missed: { w9: 1 } })
  })
  it('runsToday: later date, else larger n', () => {
    expect(one({ runsToday: { date: '2026-10-01', n: 5 } }, { runsToday: { date: '2026-10-02', n: 1 } }).runsToday).toEqual({ date: '2026-10-02', n: 1 })
    expect(one({ runsToday: { date: '2026-10-02', n: 1 } }, { runsToday: { date: '2026-10-02', n: 3 } }).runsToday).toEqual({ date: '2026-10-02', n: 3 })
    expect(one({}, { runsToday: { date: '2026-10-02', n: 3 } }).runsToday).toEqual({ date: '2026-10-02', n: 3 })
  })
})

describe('mastery rules', () => {
  const mk = (o: Record<string, unknown>): MasteryPage => ({ schema: 1, rows: { 'c:你': { key: 'c:你', kind: 'char', level: 1, lastGainDay: '2026-10-01', passDays: [], updatedAt: 1, ...o } as MasteryPage['rows'][string] } })
  const one = (a: Record<string, unknown>, b: Record<string, unknown>) => mergeMastery(mk(a), mk(b)).rows['c:你']
  const prof = (guided: number, blind: number, d = '2026-10-01', extra: Record<string, unknown> = {}) => ({
    guided, reliable: 0, blind, blindOk: 0, blindDays: [], requiredReliable: 3, attempts: [{ m: 0, d, mode: 'guided' }], ...extra,
  })
  it('level is the max and never drops', () => {
    expect(one({ level: 3 }, { level: 1 }).level).toBe(3)
  })
  it('day fields come from the record with the top level, else the later date', () => {
    expect(one({ level: 3, lastGainDay: '2026-10-01', lastXpDay: '2026-10-01' }, { level: 2, lastGainDay: '2026-10-09', lastXpDay: '2026-10-09' }))
      .toMatchObject({ lastGainDay: '2026-10-01', lastXpDay: '2026-10-01' })
    expect(one({ level: 2, lastGainDay: '2026-10-01' }, { level: 2, lastGainDay: '2026-10-09' }).lastGainDay).toBe('2026-10-09')
  })
  it('passDays is the sorted union, capped to the latest 10', () => {
    const days = (from: number, n: number) => Array.from({ length: n }, (_, i) => `2026-10-${String(from + i).padStart(2, '0')}`)
    const m = one({ passDays: days(10, 8) }, { passDays: [...days(5, 8)] })
    expect(m.passDays).toEqual(days(8, 10))
    expect(one({ passDays: ['2026-10-03', '2026-10-01'] }, { passDays: ['2026-10-02', '2026-10-01'] }).passDays).toEqual(['2026-10-01', '2026-10-02', '2026-10-03'])
  })
  it('writing: the whole profile with the larger guided+blind, never spliced', () => {
    const big = prof(4, 2, '2026-10-01', { marker: 'big' }), small = prof(1, 1, '2026-10-09', { marker: 'small' })
    expect(one({ writing: small, updatedAt: 9 }, { writing: big, updatedAt: 1 }).writing).toEqual(big)
    expect(one({ writing: small }, {}).writing).toEqual(small)
  })
  it('writing ties: the profile with the later attempt, then deterministic', () => {
    const early = prof(2, 1, '2026-10-01'), late = prof(3, 0, '2026-10-05')
    expect(one({ writing: early }, { writing: late }).writing).toEqual(late)
    expect(one({ writing: late }, { writing: early }).writing).toEqual(late)
  })
  it('keeps lastWritten max and unknown fields', () => {
    expect(one({ lastWritten: 5, foo: 1 }, { lastWritten: 9 })).toMatchObject({ lastWritten: 9, foo: 1 })
  })
})

describe('mergePage', () => {
  it('keeps the larger schema', () => {
    expect(mergePage('lessons', { schema: 1, lessons: {} }, { schema: 3, lessons: {} }).schema).toBe(3)
    expect(mergePage('lessons', undefined, undefined).schema).toBe(1)
  })
})
