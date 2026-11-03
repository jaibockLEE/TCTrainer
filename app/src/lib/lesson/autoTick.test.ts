import { describe, expect, it } from 'vitest'
import { clearedWithoutLosingHeart, lessonToAutoTick, nextLessonEntry, tickedLabel } from './autoTick'
import type { LessonIndexEntry } from './load'

const e = (book: number, lesson: number): LessonIndexEntry => ({ id: `${book}-${lesson}`, book, lesson, title: { zh: '課', pinyin: 'ke', en: 'L' }, bytes: 1, audioBytes: 0, hasAudio: false, steps: 20 })
const index = [e(2, 1), e(1, 2), e(1, 1), e(1, 3), e(2, 2)] // unsorted on purpose
const clean = { completed: true, restarts: 0, heartsLost: 0, heartsEnabled: true, heartsOff: false, wrongAnswers: 0 }

describe('cleared without losing a heart', () => {
  it('needs a completed run with no heart lost and no restart', () => {
    expect(clearedWithoutLosingHeart(clean)).toBe(true)
    expect(clearedWithoutLosingHeart({ ...clean, completed: false })).toBe(false)
    expect(clearedWithoutLosingHeart({ ...clean, heartsLost: 1 })).toBe(false)
    expect(clearedWithoutLosingHeart({ ...clean, restarts: 1 })).toBe(false)
    expect(clearedWithoutLosingHeart({ ...clean, heartsOff: true })).toBe(false)
  })
  it('a wrong answer that cost no heart does not count against it while hearts are on', () => {
    expect(clearedWithoutLosingHeart({ ...clean, wrongAnswers: 2 })).toBe(true)
  })
  it('with hearts switched off in Settings, no wrong answer is the equivalent', () => {
    const off = { ...clean, heartsEnabled: false }
    expect(clearedWithoutLosingHeart(off)).toBe(true)
    expect(clearedWithoutLosingHeart({ ...off, wrongAnswers: 1 })).toBe(false)
  })
})

describe('which lesson gets ticked', () => {
  it('is the next one in book/lesson order', () => {
    expect(nextLessonEntry(index, '1-1')!.id).toBe('1-2')
    expect(lessonToAutoTick(index, '1-2', ['1-1'], clean)!.id).toBe('1-3')
  })
  it('crosses into the next book after the last lesson of a book', () => {
    expect(lessonToAutoTick(index, '1-3', ['1-1', '1-2', '1-3'], clean)!.id).toBe('2-1')
  })
  it('is nothing after the very last lesson, or for an unknown lesson', () => {
    expect(lessonToAutoTick(index, '2-2', [], clean)).toBeNull()
    expect(nextLessonEntry(index, '9-9')).toBeNull()
  })
  it('is nothing when it is already ticked', () => {
    expect(lessonToAutoTick(index, '1-1', ['1-2'], clean)).toBeNull()
  })
  it('is nothing when a heart was lost (and nothing is ever unticked: the plan only names a lesson to add)', () => {
    expect(lessonToAutoTick(index, '1-1', [], { ...clean, heartsLost: 1 })).toBeNull()
    expect(lessonToAutoTick(index, '1-1', [], { ...clean, completed: false })).toBeNull()
  })
  it('skips a lesson the word list does not know', () => {
    expect(lessonToAutoTick(index, '1-1', [], clean, (b, l) => !(b === 1 && l === 2))).toBeNull()
  })
  it('labels the lesson, with the book only when it changed', () => {
    expect(tickedLabel({ book: 1, lesson: 3 }, 1)).toBe('Lesson 3')
    expect(tickedLabel({ book: 2, lesson: 1 }, 1)).toBe('Book 2 lesson 1')
  })
})
