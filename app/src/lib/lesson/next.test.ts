import { describe, expect, it } from 'vitest'
import type { LessonProgress } from '../db'
import type { LessonIndexEntry } from './load'
import { nextGuided } from './next'

const e = (book: number, lesson: number): LessonIndexEntry => ({ id: `${book}-${lesson}`, book, lesson, title: { zh: '課', pinyin: 'ke', en: 'L' }, bytes: 1, audioBytes: 0, hasAudio: false, steps: 20 })
const done = (id: string, acc = 0.9): [string, LessonProgress] => [id, { lessonId: id, completedAt: new Date(), runs: 1, bestAccuracy: acc, lastAccuracy: acc, xpTotal: 1, missed: {} }]
const index = [e(4, 2), e(1, 1), e(1, 2), e(4, 1)]

describe('nextGuided', () => {
  it('is null for an empty index', () => expect(nextGuided([], new Map(), [])).toBeNull())
  it('picks the earliest uncompleted lesson', () => {
    const n = nextGuided(index, new Map([done('1-1')]), [])!
    expect(n.entry.id).toBe('1-2')
    expect(n).toMatchObject({ position: 2, inBook: 2, completed: 1, allDone: false })
  })
  it('prefers ticked lessons', () => {
    expect(nextGuided(index, new Map(), ['4-2', '4-1'])!.entry.id).toBe('4-1')
    expect(nextGuided(index, new Map([done('4-1')]), ['4-1', '4-2'])!.entry.id).toBe('4-2')
  })
  it('falls back to the earliest when the ticked ones are all completed', () => {
    expect(nextGuided(index, new Map([done('4-1'), done('4-2')]), ['4-1', '4-2'])!.entry.id).toBe('1-1')
  })
  it('suggests the weakest lesson when everything is completed', () => {
    const n = nextGuided(index, new Map([done('1-1', 0.9), done('1-2', 0.5), done('4-1', 0.8), done('4-2', 1)]), [])!
    expect(n.entry.id).toBe('1-2')
    expect(n.allDone).toBe(true)
  })
})
