import { describe, expect, it } from 'vitest'
import { clampDayLessonXp, compareLessonIds, isLessonId, lessonOfWordId, MAX_FOCUS_LESSONS, normaliseFocusLessons, parseLessonId } from './focus'
import { maxPlausibleDayXp } from './plausibility'

describe('lesson ids', () => {
  it('recognises app lesson ids only', () => {
    for (const ok of ['1-1', '2-3', '10-12', '4-5']) expect(isLessonId(ok)).toBe(true)
    for (const bad of ['b2-3', '0-1', '1-0', '2-', '-3', '2-3-4', '2_3', '', ' 2-3', 7, null, undefined]) expect(isLessonId(bad)).toBe(false)
  })
  it('derives the lesson of a word id', () => {
    expect(lessonOfWordId('b2-3-7')).toBe('2-3')
    expect(lessonOfWordId('b1-3-23')).toBe('1-3')
    expect(lessonOfWordId('b12-10-1')).toBe('12-10')
    for (const bad of ['2-3-7', 'b2-3', 'b2-3-x', '', 'sentence:5']) expect(lessonOfWordId(bad)).toBeNull()
  })
  it('parses and orders by book then lesson', () => {
    expect(parseLessonId('2-10')).toEqual({ book: 2, lesson: 10 })
    expect(parseLessonId('x')).toBeNull()
    expect(['2-10', '2-3', '1-12', '1-2'].sort(compareLessonIds)).toEqual(['1-2', '1-12', '2-3', '2-10'])
  })
})

describe('normaliseFocusLessons', () => {
  it('sorts and de-duplicates', () => {
    expect(normaliseFocusLessons(['2-3', '1-2', '2-3'])).toEqual({ ok: true, lessons: ['1-2', '2-3'] })
  })
  it('accepts exactly the maximum and refuses one more', () => {
    const five = ['1-1', '1-2', '1-3', '1-4', '1-5']
    expect(MAX_FOCUS_LESSONS).toBe(5)
    expect(normaliseFocusLessons(five).ok).toBe(true)
    expect(normaliseFocusLessons([...five, '1-6']).ok).toBe(false)
    expect(normaliseFocusLessons([...five, '1-6']).lessons).toHaveLength(5)
  })
  it('refuses junk and non-arrays', () => {
    expect(normaliseFocusLessons(['1-1', 'bogus']).ok).toBe(false)
    expect(normaliseFocusLessons('1-1').ok).toBe(false)
    expect(normaliseFocusLessons(undefined).ok).toBe(false)
    expect(normaliseFocusLessons(Array.from({ length: 5000 }, () => '1-1')).ok).toBe(false)
  })
})

describe('clampDayLessonXp', () => {
  it('passes honest values through', () => {
    expect(clampDayLessonXp({ '2-3': 40, '1-1': 10 }, 80)).toEqual({ '1-1': 10, '2-3': 40 })
  })
  it('never lets the lessons add up to more than the day', () => {
    const out = clampDayLessonXp({ '2-3': 600, '1-1': 400 }, 100)
    expect(Object.values(out).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(100)
    expect(out['2-3']).toBe(60)
    expect(out['1-1']).toBe(40)
  })
  it('a day with no XP gives nothing', () => {
    expect(clampDayLessonXp({ '2-3': 50 }, 0)).toEqual({})
    expect(clampDayLessonXp({ '2-3': 50 }, NaN)).toEqual({})
  })
  it('caps a single lesson at the plausible day maximum', () => {
    expect(clampDayLessonXp({ '2-3': 1e9 }, 1e9)['2-3']).toBe(maxPlausibleDayXp())
  })
  it('drops bad keys and bad values, rounds, ignores non-objects', () => {
    expect(clampDayLessonXp({ nope: 5, '2-3': -4, '1-1': 7.6, '3-3': 'x', '4-4': NaN }, 100)).toEqual({ '1-1': 8 })
    expect(clampDayLessonXp(null, 100)).toEqual({})
    expect(clampDayLessonXp([5], 100)).toEqual({})
    expect(clampDayLessonXp('x', 100)).toEqual({})
  })
  it('keeps at most 40 lessons (the largest)', () => {
    const many: Record<string, number> = {}
    for (let b = 1; b <= 5; b++) for (let l = 1; l <= 12; l++) many[`${b}-${l}`] = b * 10 + l
    const out = clampDayLessonXp(many, 5000)
    expect(Object.keys(out)).toHaveLength(40)
    expect(out['5-12']).toBe(62)
    expect(out['1-1']).toBeUndefined()
  })
  it('is deterministic whatever the key order', () => {
    const a = clampDayLessonXp({ '2-3': 333, '1-1': 222, '4-4': 111 }, 500)
    const b = clampDayLessonXp({ '4-4': 111, '1-1': 222, '2-3': 333 }, 500)
    expect(a).toEqual(b)
  })
})
