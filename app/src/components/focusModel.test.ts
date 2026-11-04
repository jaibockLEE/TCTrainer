import { describe, expect, it } from 'vitest'
import type { BoardData, FocusSettings } from '../lib/leaderboard'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { booksOf, canSaveFocus, draftFromSettings, entryFor, focusLessonsOf, focusOn, focusSupportLine, isFocusHidden, lessonLabel, lessonLabelPlain, savedMessage, slideAt, practiceRows, slidesFor, toggleChapter, upcomingNote } from './focusModel'

describe('Study tab carousel model', () => {
  const g = (enabled: boolean, lessons: string[]) => ({ focus: { enabled, lessons } })
  it('merges the focus of switched-on groups without repeats, in lesson order', () => {
    expect(focusLessonsOf([g(true, ['2-4', '2-3']), g(false, ['9-9']), g(true, ['2-3', '1-1', 'bogus'])])).toEqual(['1-1', '2-3', '2-4'])
    expect(focusLessonsOf(null)).toEqual([])
    expect(focusLessonsOf([])).toEqual([])
  })
  it('shows the focus slide first unless hidden, and only the continue slide when there is no focus', () => {
    expect(slidesFor({ focus: ['2-3'], focusHidden: false, hasContinue: true })).toEqual(['focus', 'continue', 'goal'])
    expect(slidesFor({ focus: ['2-3'], focusHidden: true, hasContinue: true })).toEqual(['continue', 'goal'])
    expect(slidesFor({ focus: [], focusHidden: false, hasContinue: true })).toEqual(['continue', 'goal'])
    expect(slidesFor({ focus: [], focusHidden: false, hasContinue: false })).toEqual(['goal'])
  })
  it('puts the practice slide last, and only when a lesson is finished', () => {
    expect(slidesFor({ focus: ['2-3'], focusHidden: false, hasContinue: true, hasPractice: true })).toEqual(['focus', 'continue', 'goal', 'practice'])
    expect(slidesFor({ focus: [], focusHidden: false, hasContinue: true, hasPractice: true })).toEqual(['continue', 'goal', 'practice'])
    expect(slidesFor({ focus: ['2-3'], focusHidden: true, hasContinue: true, hasPractice: false })).toEqual(['continue', 'goal'])
  })
  it('always has the goal slide, between continue and practice, whatever else is missing', () => {
    expect(slidesFor({ focus: [], focusHidden: false, hasContinue: false, hasPractice: false })).toEqual(['goal'])
    expect(slidesFor({ focus: [], focusHidden: false, hasContinue: false, hasPractice: true })).toEqual(['goal', 'practice'])
    expect(slidesFor({ focus: ['1-1'], focusHidden: false, hasContinue: false })).toEqual(['focus', 'goal'])
    expect(slidesFor({ focus: ['1-1'], focusHidden: false, hasContinue: true, hasPractice: true })).toEqual(['focus', 'continue', 'goal', 'practice'])
  })
  it('orders finished lessons by lowest mastery, caps the rows and counts them all', () => {
    const e = (book: number, lesson: number) => ({ id: `${book}-${lesson}`, book, lesson, title: { zh: '', pinyin: '', en: '' } }) as LessonIndexEntry
    const idx = [e(1, 1), e(1, 2), e(2, 1), e(2, 2), e(2, 3), e(3, 1)]
    const pct: Record<string, number> = { '1-1': 80, '1-2': 20, '2-1': 20, '2-2': 5, '2-3': 99, '3-1': 0 }
    const r = practiceRows(idx, (x) => x.id !== '3-1', (x) => pct[x.id]!)
    expect(r.rows.map((x) => x.entry.id)).toEqual(['2-2', '1-2', '2-1', '1-1'])
    expect(r.total).toBe(5)
    expect(practiceRows(idx, () => false, () => 0)).toEqual({ rows: [], total: 0 })
    expect(practiceRows(idx, () => true, (x) => pct[x.id]!, 2).rows.map((x) => x.entry.id)).toEqual(['3-1', '2-2'])
  })
  it('finds the slide a scroll position rests on', () => {
    expect(slideAt(0, 300, 2)).toBe(0)
    expect(slideAt(170, 300, 2)).toBe(1)
    expect(slideAt(900, 300, 2)).toBe(1)
    expect(slideAt(10, 0, 2)).toBe(0)
  })
  it('the hide is remembered for one week key only', () => {
    expect(isFocusHidden('2026-10-26', '2026-10-26')).toBe(true)
    expect(isFocusHidden('2026-10-26', '2026-11-02')).toBe(false)
    expect(isFocusHidden(null, '2026-11-02')).toBe(false)
  })
})

const NOW = Date.UTC(2026, 10, 1, 12) // Sunday 2026-11-01, week of 2026-10-26
const entry = (book: number, lesson: number): LessonIndexEntry => ({
  id: `${book}-${lesson}`, book, lesson, title: { zh: '', pinyin: '', en: `Title ${book}-${lesson}` }, bytes: 1, audioBytes: 1, hasAudio: true, steps: 15,
})
const settings = (enabled: boolean, lessons: string[], extra: Partial<FocusSettings> = {}): FocusSettings => ({ week: '2026-10-26', canManage: true, focus: { enabled, lessons, from: '2026-10-26' }, ...extra })
const board = (xp: number, week = '2026-10-26'): BoardData => ({
  group: { id: 'g', name: 'G', memberCount: 3 }, week, view: 'focus', generatedAt: 1, rows: [],
  me: { key: 'k', nickname: 'n', avatar: 'a', xp, activeDays: 0 },
})

describe('labels', () => {
  it('names a chapter as Book and Lesson', () => {
    expect(lessonLabel('2-3')).toBe('Book 2 · Lesson 3')
    expect(lessonLabelPlain('2-3')).toBe('Book 2 lesson 3')
    expect(lessonLabel('weird')).toBe('weird')
  })
  it('groups the index by book and finds an entry', () => {
    const idx = [entry(2, 2), entry(1, 3), entry(2, 1), entry(1, 1)]
    expect(booksOf(idx).map((b) => [b.book, b.lessons.map((l) => l.lesson)])).toEqual([[1, [1, 3]], [2, [1, 2]]])
    expect(entryFor(idx, '2-1')?.lesson).toBe(1)
    expect(entryFor(idx, '9-9')).toBeUndefined()
  })
})

describe('toggleChapter', () => {
  it('adds in book/lesson order, removes, and refuses a sixth', () => {
    expect(toggleChapter(['2-3'], '1-2')).toEqual({ lessons: ['1-2', '2-3'], refused: false })
    expect(toggleChapter(['1-2', '2-3'], '1-2')).toEqual({ lessons: ['2-3'], refused: false })
    const five = ['1-1', '1-2', '1-3', '1-4', '1-5']
    expect(toggleChapter(five, '1-6')).toEqual({ lessons: five, refused: true })
    expect(toggleChapter(five, '1-5').lessons).toHaveLength(4) // removing still works at the limit
  })
})

describe('canSaveFocus', () => {
  const saved = settings(true, ['2-3'])
  it('needs 1 to 5 chapters when on, and something to change', () => {
    expect(canSaveFocus({ enabled: true, lessons: [], from: 'now' }, saved)).toBe(false)
    expect(canSaveFocus({ enabled: true, lessons: ['2-3', '2-4'], from: 'now' }, saved)).toBe(true)
    expect(canSaveFocus({ enabled: true, lessons: ['2-3'], from: 'now' }, saved)).toBe(false) // unchanged
    expect(canSaveFocus({ enabled: true, lessons: ['2-3'], from: 'next' }, saved)).toBe(true) // same list, later start
    expect(canSaveFocus({ enabled: false, lessons: [], from: 'now' }, saved)).toBe(true) // switching off
    expect(canSaveFocus({ enabled: true, lessons: ['1-1', '1-2', '1-3', '1-4', '1-5', '1-6'], from: 'now' }, saved)).toBe(false)
    expect(canSaveFocus({ enabled: true, lessons: ['2-4'], from: 'now' }, null)).toBe(false) // not loaded yet
  })
  it('starts from what is saved', () => {
    expect(draftFromSettings(saved)).toEqual({ enabled: true, lessons: ['2-3'], from: 'now' })
  })
})

describe('calm copy', () => {
  it('confirms a save without pressure', () => {
    expect(savedMessage('Class 3B', { enabled: true, lessons: ['2-3'], from: 'now' }, NOW)).toBe('Focus saved. Class 3B will see this chapter this week.')
    expect(savedMessage('Class 3B', { enabled: true, lessons: ['2-3', '2-4'], from: 'next' }, NOW)).toBe('Focus saved. Class 3B will see these 2 chapters from next week (2 Nov).')
    expect(savedMessage('Class 3B', { enabled: false, lessons: [], from: 'now' }, NOW)).toMatch(/off for Class 3B/)
  })
  it('notes a saved change that has not started', () => {
    expect(upcomingNote(settings(true, ['2-3']))).toBe('')
    expect(upcomingNote(settings(true, ['2-3'], { upcoming: { enabled: true, lessons: ['3-1'], from: '2026-11-02' } }))).toBe('Saved: from 2 Nov the focus is Book 3 · Lesson 1.')
    expect(upcomingNote(settings(true, ['2-3'], { upcoming: { enabled: false, lessons: [], from: '2026-11-02' } }))).toBe('Saved: the focus switches off on 2 Nov.')
  })
  it('support lines are encouraging and never mention losing, falling or time left', () => {
    const lines = [focusSupportLine(board(0), NOW), focusSupportLine(board(55), NOW), focusSupportLine(board(55, '2026-10-19'), NOW), focusSupportLine(board(0, '2026-10-12'), NOW)]
    expect(lines[0]).toBe('Practice a focus chapter and your focus XP starts here.')
    expect(lines[1]).toBe('This week you have earned 55 XP in the focus chapters.')
    expect(lines[2]).toBe('Last week you earned 55 XP in the focus chapters.')
    expect(lines[3]).toBe('In the week of 12 Oct you earned 0 XP in the focus chapters.')
    for (const l of lines) expect(l).not.toMatch(/overtaken|lost|losing|streak|hurry|ends in|left to|behind|miss/i)
  })
  it('focusOn is true only for an enabled focus', () => {
    expect(focusOn({ focus: { enabled: true } })).toBe(true)
    expect(focusOn({ focus: { enabled: false } })).toBe(false)
    expect(focusOn(undefined)).toBe(false)
  })
})
