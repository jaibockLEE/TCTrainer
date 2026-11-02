import { describe, expect, it } from 'vitest'
import type { LessonProgress } from '../db'
import type { LessonIndexEntry } from './load'
import { nextGuided } from './next'
import { RESUME_VERSION } from './resume'

const e = (book: number, lesson: number): LessonIndexEntry => ({ id: `${book}-${lesson}`, book, lesson, title: { zh: '課', pinyin: 'ke', en: 'L' }, bytes: 1, audioBytes: 0, hasAudio: false, steps: 20 })
const done = (id: string, acc = 0.9, at = 0): [string, LessonProgress] => [id, { lessonId: id, completedAt: new Date(1_700_000_000_000 + at * 1000), runs: 1, bestAccuracy: acc, lastAccuracy: acc, xpTotal: 1, missed: {} }]
const index = [e(4, 2), e(1, 1), e(1, 2), e(4, 1)]

describe('nextGuided', () => {
  it('is null for an empty index', () => expect(nextGuided([], new Map(), [])).toBeNull())
  it('with no history starts at Book 1 Lesson 1, or the first ticked book', () => {
    expect(nextGuided(index, new Map(), [])!.entry.id).toBe('1-1')
    expect(nextGuided(index, new Map(), ['4-2', '4-1'])!.entry.id).toBe('4-1')
  })
  it('continues after the most recently completed lesson, ignoring ticks', () => {
    const ix = [e(1, 1), e(1, 2), e(2, 1), e(2, 2), e(2, 3)]
    const n = nextGuided(ix, new Map([done('1-1', 0.9, 1), done('1-2', 0.9, 2), done('2-1', 0.9, 3), done('2-2', 0.9, 4)]), ['1-1', '1-2'])!
    expect(n.entry.id).toBe('2-3')
    expect(n).toMatchObject({ position: 3, inBook: 3, completed: 4, allDone: false })
  })
  it('crosses into the next book after the last lesson of a book', () => {
    const ix = [e(1, 1), e(1, 2), e(2, 1)]
    expect(nextGuided(ix, new Map([done('1-1', 0.9, 1), done('1-2', 0.9, 2)]), [])!.entry.id).toBe('2-1')
  })
  it('skips lessons that do not exist', () => {
    const ix = [e(1, 1), e(1, 3), e(3, 1)]
    expect(nextGuided(ix, new Map([done('1-1')]), [])!.entry.id).toBe('1-3')
    expect(nextGuided(ix, new Map([done('1-3', 0.9, 1), done('1-1', 0.9, 0)]), [])!.entry.id).toBe('3-1')
  })
  it('skips completed lessons after the latest, then wraps to the earliest open one', () => {
    const ix = [e(1, 1), e(1, 2), e(1, 3), e(1, 4)]
    // Latest is 1-2; 1-3 is done too (earlier); so 1-4.
    expect(nextGuided(ix, new Map([done('1-3', 0.9, 1), done('1-2', 0.9, 2)]), [])!.entry.id).toBe('1-4')
    // Latest is 1-4 (last lesson): wrap to the earliest uncompleted, 1-2.
    expect(nextGuided(ix, new Map([done('1-1', 0.9, 1), done('1-3', 0.9, 2), done('1-4', 0.9, 3)]), [])!.entry.id).toBe('1-2')
  })
  it('follows completion time, not lesson order, when done out of order', () => {
    const ix = [e(1, 1), e(1, 2), e(1, 3), e(2, 1), e(2, 2)]
    expect(nextGuided(ix, new Map([done('2-1', 0.9, 5), done('1-1', 0.9, 9)]), ['2-1'])!.entry.id).toBe('1-2')
  })
  it('a run in progress takes priority', () => {
    const ix = [e(1, 1), e(1, 2), e(1, 3)]
    const runs = new Map([['1-1', { lessonId: '1-1', savedAt: Date.now(), v: RESUME_VERSION, sig: 1, at: 3, of: 20 }]])
    const n = nextGuided(ix, new Map([done('1-2')]), [], runs)!
    expect(n.entry.id).toBe('1-1')
    expect(n.resume).toBeDefined()
  })
  it('suggests the weakest lesson when everything is completed', () => {
    const n = nextGuided(index, new Map([done('1-1', 0.9), done('1-2', 0.5), done('4-1', 0.8), done('4-2', 1)]), [])!
    expect(n.entry.id).toBe('1-2')
    expect(n.allDone).toBe(true)
  })
})
