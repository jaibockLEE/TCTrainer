// buildPlan with the write block and mastery-aware planning; validate with the new flow value.
import { describe, expect, it } from 'vitest'
import strokeChars from '../../data/strokeChars.json'
import type { MasteryRecord } from '../db'
import { WORDS } from '../vocab'
import { buildPlan, type PlanContext } from './generate'
import { mulberry32 } from './rng'
import type { PlanStep, WriteStep } from './steps'
import type { LessonFile } from './types'
import { validateLesson } from './validate'
import lesson45 from '../../../public/lessons/4-5.json'

const lesson = lesson45 as unknown as LessonFile
const STROKES = new Set<string>(strokeChars as string[])
const base = (seed: number, over: Partial<PlanContext> = {}): PlanContext => ({
  words: WORDS, rng: mulberry32(seed), speakAvailable: true,
  writeCandidates: { profiles: new Map(), strokeChars: STROKES }, ...over,
})
const writes = (p: PlanStep[]) => p.filter((s): s is WriteStep => s.type === 'write-word')
const TEACH = ['intro-vocab', 'intro-text', 'intro-grammar', 'dialogue']
const lessonWords = WORDS.filter((w) => w.book === lesson.book && w.lesson === lesson.lesson)
const rec = (level: number): MasteryRecord => ({ key: '', kind: 'word', level, lastGainDay: '', passDays: [], updatedAt: 0 })

describe('buildPlan: write block', () => {
  it('plans write-word steps (5 whole-word reps, at most 6 characters in all), after the vocab block and before the dialogue exercises', () => {
    const plan = buildPlan(lesson, base(3))
    const w = writes(plan)
    expect(w.length).toBeGreaterThan(0)
    expect(w.flatMap((s) => s.chars).length).toBeLessThanOrEqual(6)
    for (const s of w) {
      expect(s).toMatchObject({ type: 'write-word', phase: 'write', attempt: 0, reps: 5, id: `write-word:${s.wordId}` })
      expect(s.chars.length).toBeGreaterThan(0)
    }
    const at = (pred: (s: PlanStep) => boolean) => plan.map(pred)
    const lastVocab = at((s) => s.phase === 'vocab').lastIndexOf(true)
    const firstWrite = plan.findIndex((s) => s.phase === 'write')
    const lastWrite = at((s) => s.phase === 'write').lastIndexOf(true)
    const firstLater = plan.findIndex((s) => s.phase === 'dialogue' && !TEACH.includes(s.type))
    expect(firstWrite).toBeGreaterThan(lastVocab)
    expect(w).toHaveLength(lastWrite - firstWrite + 1)   // contiguous
    expect(lastWrite).toBeLessThan(firstLater)
    expect(new Set(plan.map((s) => s.id)).size).toBe(plan.length)
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan)
  })

  it('writes only characters of words that were introduced earlier in the plan (or are known)', () => {
    const plan = buildPlan(lesson, base(4))
    const intro = new Set(plan.flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : [])))
    for (const s of writes(plan)) expect(intro.has(s.wordId)).toBe(true)
  })

  it('is deterministic per seed, and the choice of characters does not depend on the seed', () => {
    expect(buildPlan(lesson, base(9))).toEqual(buildPlan(lesson, base(9)))
    const ids = (seed: number) => writes(buildPlan(lesson, base(seed))).map((s) => s.id)
    expect(ids(1)).toEqual(ids(2))
  })

  it('plans nothing without candidates, when the setting is off, or when the flow has no write block', () => {
    expect(writes(buildPlan(lesson, base(3, { writeCandidates: undefined })))).toEqual([])
    expect(writes(buildPlan(lesson, base(3, { writeCandidates: { profiles: new Map(), strokeChars: STROKES, enabled: false } })))).toEqual([])
    const own = { ...lesson, generate: { flow: ['vocab', 'dialogue', 'grammar', 'speak'] as ('vocab' | 'dialogue' | 'grammar' | 'speak')[] } }
    expect(writes(buildPlan(own, base(3)))).toEqual([])
  })

  it('perRun overrides the character budget; no stroke data means no steps', () => {
    const few = writes(buildPlan(lesson, base(3, { writeCandidates: { profiles: new Map(), strokeChars: STROKES, perRun: 2 } })))
    expect(few.length).toBeGreaterThan(0)
    expect(few.flatMap((s) => s.chars).length).toBeLessThanOrEqual(4)
    expect(writes(buildPlan(lesson, base(3, { writeCandidates: { profiles: new Map(), strokeChars: new Set() } })))).toEqual([])
  })

  it('never trims write steps and does not count them toward maxExercises', () => {
    const plan = buildPlan(lesson, base(5, { maxExercises: 10 }))
    expect(writes(plan)).toHaveLength(writes(buildPlan(lesson, base(5, { maxExercises: 200 }))).length)
    const graded = plan.filter((s) => !TEACH.includes(s.type) && s.type !== 'write-word' && !(s.type === 'vocab-choice' && s.drill))
    expect(graded.length).toBeLessThanOrEqual(10)
  })

  it('leaves the non-write steps as they were before the write block existed (same seed)', () => {
    const without = buildPlan(lesson, base(12, { writeCandidates: undefined }))
    const withW = buildPlan(lesson, base(12)).filter((s) => s.type !== 'write-word')
    expect(withW).toEqual(without)
  })
})

describe('validate: write block', () => {
  const lessonJson = () => JSON.parse(JSON.stringify(lesson)) as Record<string, unknown>
  it('accepts a flow with "write" and still accepts files that never mention it', () => {
    expect(validateLesson(lessonJson()).ok).toBe(true)
    const withWrite = { ...lessonJson(), generate: { flow: ['vocab', 'write', 'dialogue', 'grammar', 'speak'] } }
    expect(validateLesson(withWrite).ok).toBe(true)
    const bad = { ...lessonJson(), generate: { flow: ['vocab', 'scribble'] } }
    expect(validateLesson(bad).ok).toBe(false)
  })
  it('does not allow an authored step in the write phase', () => {
    const l = lessonJson()
    l.steps = [{ id: 'cloze:x', type: 'cloze', phase: 'write', attempt: 0, segs: [{ h: 'a', p: 'a' }], blank: 0, options: ['a', 'b'], english: 'x' }]
    const r = validateLesson(l)
    expect(r.ok).toBe(false)
  })
})

describe('buildPlan: mastery-aware planning', () => {
  const masteryAll = (level: number) => new Map(lessonWords.map((w) => [`w:${w.repeatOf ?? w.id}`, rec(level)]))
  const choices = (p: PlanStep[]) => p.filter((s) => s.type === 'vocab-choice')

  it('is deterministic and does not change a plan when no mastery is given', () => {
    const m = masteryAll(1)
    expect(buildPlan(lesson, base(7, { mastery: m }))).toEqual(buildPlan(lesson, base(7, { mastery: m })))
    expect(buildPlan(lesson, base(7, { mastery: undefined }))).toEqual(buildPlan(lesson, base(7)))
  })

  it('gives low-level words extra quiz steps in a long lesson, and none to high-level words', () => {
    expect(lessonWords.length).toBeGreaterThan(8)
    const plain = (s: number) => choices(buildPlan(lesson, base(s, { maxExercises: 500 }))).length
    const low = (s: number) => choices(buildPlan(lesson, base(s, { maxExercises: 500, mastery: masteryAll(1) }))).length
    const high = (s: number) => choices(buildPlan(lesson, base(s, { maxExercises: 500, mastery: masteryAll(5) }))).length
    for (const s of [1, 2, 3]) {
      expect(low(s)).toBeGreaterThan(plain(s))
      expect(high(s)).toBe(plain(s))
    }
  })

  it('level >= 3 skips the intro card only for words that are also in Review', () => {
    const m = masteryAll(4)
    const intro = (p: PlanStep[]) => new Set(p.flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : [])))
    const none = intro(buildPlan(lesson, base(2, { mastery: m })))
    expect(none.size).toBeGreaterThan(0)   // not in Review: still introduced
    const review = new Set(lessonWords.map((w) => w.repeatOf ?? w.id))
    expect(intro(buildPlan(lesson, base(2, { mastery: m, reviewWordIds: review }))).size).toBe(0)
    const low = masteryAll(2)
    expect(intro(buildPlan(lesson, base(2, { mastery: low, reviewWordIds: review }))).size).toBe(none.size)
  })

  it('keeps the per-type floors when trimmed, and never quizzes a word before its intro', () => {
    for (const seed of [1, 2, 3, 4]) {
      const plan = buildPlan(lesson, base(seed, { maxExercises: 24, mastery: masteryAll(1) }))
      const count = (t: string) => plan.filter((s) => s.type === t).length
      expect(count('vocab-choice')).toBeGreaterThanOrEqual(4)
      expect(count('cloze')).toBeGreaterThanOrEqual(2)
      expect(count('listen-pick')).toBeGreaterThanOrEqual(2)
      const seen = new Set<string>()
      for (const s of plan) {
        if (s.type === 'intro-vocab') s.wordIds.forEach((id) => seen.add(id))
        if (s.type === 'vocab-choice') expect(seen.has(s.wordId)).toBe(true)
      }
    }
  })
})
