// New words are drilled one by one right after their intro card, before any match-pairs; pinyin answers are picked by tone.
import { describe, expect, it } from 'vitest'
import { WORDS } from '../vocab'
import mini from './__fixtures__/mini.json'
import { buildPlan, DRILL_MAX_PER_BLOCK, type PlanContext } from './generate'
import { gradeStep } from './grade'
import { initRun, runReducer, summarize } from './runner'
import { mulberry32 } from './rng'
import { parseSnapshot, restoreState, snapshotOf } from './resume'
import type { ExerciseStep, PlanStep } from './steps'
import type { LessonFile } from './types'
import { XP_CORRECT, XP_DRILL, XP_RETRY, xpFor } from './xp'
import { verdictAnnouncement } from './announce'
import { syllablesOf } from '../pinyinPick'

type VC = Extract<ExerciseStep, { type: 'vocab-choice' }>
const base = mini as unknown as LessonFile
const metaOnly = (over: Partial<LessonFile> = {}): LessonFile => ({ ...base, intro: [], dialogues: [], grammar: [], steps: undefined, audio: undefined, generate: undefined, ...over })
const ctx = (seed = 1, over: Partial<PlanContext> = {}): PlanContext => ({ words: WORDS, rng: mulberry32(seed), speakAvailable: true, ...over })
const drillOf = (s: PlanStep): s is VC => s.type === 'vocab-choice' && s.drill === true
const lessonWords = (b: number, l: number) => WORDS.filter((w) => w.book === b && w.lesson === l)

describe('new words are drilled one by one, before the match', () => {
  it('each intro card is followed by its words in order: see the hanzi and build the pinyin (one drill each)', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const plan = buildPlan(metaOnly(), ctx(seed))
      plan.forEach((s, i) => {
        if (s.type !== 'intro-vocab') return
        const expected = s.wordIds.map((id) => `vocab-choice:${id}:drill-hanzi-pinyin`)
        expect(plan.slice(i + 1, i + 1 + expected.length).map((x) => x.id), `seed ${seed}`).toEqual(expected)
      })
    }
  })

  it('drill steps are vocab-choice steps with a drill flag; the pinyin one uses the tone buttons', () => {
    const plan = buildPlan(metaOnly(), ctx(1))
    const d = plan.filter(drillOf)
    expect(d.length).toBeGreaterThan(0)
    for (const s of d) {
      expect(s.phase).toBe('vocab')
      expect(s.attempt).toBe(0)
      expect(s.mode).toBe('hanzi-pinyin')
      expect(s.pick).toBe('tiles')
    }
    expect(new Set(d.map((s) => s.wordId)).size).toBe(d.length)
  })

  it('every match-pairs comes after the drill of every word in it (and of every word introduced before it)', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const plan = buildPlan(metaOnly(), ctx(seed, { maxExercises: 999 }))
      const drilled = new Set<string>()
      const introduced = new Set<string>()
      let pairs = 0
      for (const s of plan) {
        if (s.type === 'intro-vocab') s.wordIds.forEach((id) => introduced.add(id))
        if (drillOf(s)) drilled.add(s.wordId)
        if (s.type === 'match-pairs') {
          pairs++
          for (const p of s.pairs) expect(drilled.has(p.id), `${p.id} seed ${seed}`).toBe(true)
          expect([...introduced].every((id) => drilled.has(id)), `seed ${seed}`).toBe(true)
        }
      }
      expect(pairs).toBeGreaterThan(0)
    }
  })

  it('drills hold their place after trimming and shuffling, and do not count against maxExercises', () => {
    const lesson = metaOnly()
    const full = buildPlan(lesson, ctx(3, { maxExercises: 999 }))
    const small = buildPlan(lesson, ctx(3, { maxExercises: 6 }))
    const drillIds = (p: PlanStep[]) => p.filter(drillOf).map((s) => s.id)
    expect(drillIds(small)).toEqual(drillIds(full))
    expect(small.filter((s) => !['intro-vocab', 'intro-text', 'intro-grammar', 'dialogue', 'write-word'].includes(s.type) && !drillOf(s)).length).toBeLessThanOrEqual(6)
    // Still right after their card.
    small.forEach((s, i) => {
      if (s.type === 'intro-vocab') expect(drillOf(small[i + 1])).toBe(true)
    })
  })

  it('review words (known) get no drill and no intro card; only the new ones are drilled', () => {
    const lw = lessonWords(4, 5)
    const known = new Set(lw.slice(0, 6).map((w) => w.id))
    const plan = buildPlan(metaOnly(), ctx(1, { knownWordIds: known }))
    const drilled = new Set(plan.filter(drillOf).map((s) => s.wordId))
    for (const id of known) expect(drilled.has(id)).toBe(false)
    expect(drilled.size).toBeGreaterThan(0)
    const introduced = new Set(plan.flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : [])))
    for (const id of drilled) expect(introduced.has(id)).toBe(true)
  })

  it('a run of only review words has no drill, no intro card, and its match-pairs and quizzes as before', () => {
    const lw = lessonWords(4, 5)
    const plan = buildPlan(metaOnly(), ctx(2, { knownWordIds: new Set(lw.map((w) => w.id)) }))
    expect(plan.some(drillOf)).toBe(false)
    expect(plan.some((s) => s.type === 'intro-vocab')).toBe(false)
    expect(plan.some((s) => s.type === 'vocab-choice')).toBe(true)
  })

  it('a word listed twice is drilled once', () => {
    const lw = lessonWords(4, 5)
    const dup = { ...lw[0], id: `${lw[0].id}-dup`, order: 999, repeatOf: lw[0].id }
    const plan = buildPlan(metaOnly(), ctx(1, { words: [...WORDS, dup] }))
    expect(plan.filter(drillOf).filter((s) => s.wordId === lw[0].id)).toHaveLength(1)
    expect(plan.filter(drillOf).some((s) => s.wordId === dup.id)).toBe(false)
  })

  it('is deterministic for a seed', () => {
    expect(buildPlan(metaOnly(), ctx(9))).toEqual(buildPlan(metaOnly(), ctx(9)))
  })

  it('very large cards: at most DRILL_MAX_PER_BLOCK words are drilled after one card, the rest after the next, none are lost', () => {
    const lw = lessonWords(4, 5)
    expect(lw.length).toBeGreaterThan(DRILL_MAX_PER_BLOCK + 2)
    const lesson = metaOnly({ generate: { introBatch: 20 } })
    const plan = buildPlan(lesson, ctx(1, { maxExercises: 999 }))
    const afterCard: number[] = []
    let count = -1
    for (const s of plan) {
      if (s.type === 'intro-vocab') { if (count >= 0) afterCard.push(count); count = 0 } else if (drillOf(s)) count++
    }
    afterCard.push(count)
    // The last card's block also drains whatever was still waiting, so the cap holds for every block before it.
    expect(afterCard.length).toBeGreaterThan(1)
    for (const n of afterCard.slice(0, -1)) expect(n).toBeLessThanOrEqual(DRILL_MAX_PER_BLOCK)
    // Every new word is drilled exactly once, and before any match-pairs that includes it.
    const intro = plan.flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : []))
    const d = plan.filter(drillOf)
    for (const id of intro) expect(d.filter((s) => s.wordId === id)).toHaveLength(1)
    const seen = new Set<string>()
    for (const s of plan) {
      if (drillOf(s)) seen.add(s.wordId)
      if (s.type === 'match-pairs') for (const p of s.pairs) expect(seen.has(p.id)).toBe(true)
    }
  })
})

describe('pinyin steps use tone buttons', () => {
  it('every generated pinyin-answer step is built from toneless tiles that hold every syllable of its answer', () => {
    for (let seed = 1; seed <= 6; seed++) {
      for (const s of buildPlan(metaOnly(), ctx(seed, { maxExercises: 999 }))) {
        if (s.type !== 'vocab-choice' || !s.mode.endsWith('pinyin')) continue
        expect(s.pick).toBe('tiles')
        for (const o of s.options) expect(o).not.toMatch(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/)
        for (const y of syllablesOf(s.answer)) expect(s.options.filter((o) => o === y.plain).length).toBeGreaterThanOrEqual(syllablesOf(s.answer).filter((z) => z.plain === y.plain).length)
        expect(s.options.length).toBeGreaterThanOrEqual(4)
      }
    }
  })

  it('grades right only when every slot has the right sound and tone, with the reason and per-slot result when wrong', () => {
    const step: VC = { id: 'vc', type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: 'w', mode: 'hanzi-pinyin', options: ['ye', 'shi', 'xie', 'li'], answer: 'yèshì', pick: 'tiles' }
    const ok = [{ s: 'ye', tone: 4 }, { s: 'shi', tone: 4 }]
    expect(gradeStep(step, { built: ok })).toEqual({ correct: true, expected: 'yèshì', pinyinSlots: ['right', 'right'] })
    expect(gradeStep(step, { built: [{ s: 'ye', tone: 4 }, { s: 'shi', tone: 2 }] })).toEqual({ correct: false, expected: 'yèshì', pinyinSlots: ['right', 'tone'], pinyinFault: 'tone', almost: 'tones' })
    expect(gradeStep(step, { built: [{ s: 'ye', tone: 4 }, { s: 'xie', tone: 4 }] })).toEqual({ correct: false, expected: 'yèshì', pinyinSlots: ['right', 'sound'], pinyinFault: 'sound' })
    expect(gradeStep(step, { built: [{ s: 'ye', tone: 4 }] }).correct).toBe(false)
    expect(gradeStep(step, { picked: 'yèshì' }).correct).toBe(false)
  })

  it('says what was off, calmly, in the announcement', () => {
    const step: VC = { id: 'vc', type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: 'w', mode: 'hanzi-pinyin', options: ['ba', 'ma', 'pa', 'da'], answer: 'mā', pick: 'tiles' }
    expect(verdictAnnouncement(step, gradeStep(step, { built: [{ s: 'ma', tone: 3 }] }))).toBe('Not quite. Right sound, wrong tone. The answer is mā.')
    expect(verdictAnnouncement(step, gradeStep(step, { built: [{ s: 'ba', tone: 1 }] }))).toBe('Not quite. Different sound. The answer is mā.')
    expect(verdictAnnouncement(step, gradeStep(step, { built: [{ s: 'ma', tone: 1 }] }))).toBe('Correct.')
  })
})

describe('saved plans from before this change still work', () => {
  const legacy: VC = { id: 'vocab-choice:w1:hanzi-pinyin', type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: 'w1', mode: 'hanzi-pinyin', options: ['mā', 'má', 'mǎ', 'mà'], answer: 'má' }

  it('a step without pick still grades by the picked option', () => {
    expect(gradeStep(legacy, { picked: 'má' }).correct).toBe(true)
    expect(gradeStep(legacy, { picked: 'mā' })).toEqual({ correct: false, expected: 'má' })
    expect(gradeStep(legacy, { built: [{ s: 'ma', tone: 2 }] }).correct).toBe(false)
  })

  it('a saved run with such steps parses, restores and continues', () => {
    const plan: PlanStep[] = [legacy, { ...legacy, id: 'vocab-choice:w2:hanzi-meaning', mode: 'hanzi-meaning', wordId: 'w2', options: ['a', 'b'], answer: 'a' }]
    const state = runReducer(initRun(plan, { seed: 3, now: 1000 }), { type: 'ANSWER', result: { correct: true, ms: 10, verdict: { correct: true, expected: 'má' } } })
    const snap = parseSnapshot(JSON.parse(JSON.stringify(snapshotOf(state, { recordedXp: 0, startXp: null }))))
    expect(snap).not.toBeNull()
    const back = restoreState(snap!, 2000, 3000)
    expect(back.plan).toEqual(plan)
    expect(runReducer(runReducer(back, { type: 'CONTINUE' }), { type: 'ANSWER', result: { correct: true, ms: 10, verdict: { correct: true, expected: 'a' } } }).results).toHaveLength(2)
  })

  it('a saved run with new-style steps survives the round trip too', () => {
    const plan = buildPlan(metaOnly(), ctx(4))
    const state = initRun(plan, { seed: 4, now: 1000 })
    const snap = parseSnapshot(JSON.parse(JSON.stringify(snapshotOf(state, { recordedXp: 0, startXp: null }))))
    expect(snap?.state.plan).toEqual(plan)
  })
})

describe('the runner: drills repeat at once, pay a little less', () => {
  const drill = (n: number): VC => ({ id: `vocab-choice:w${n}:drill-hanzi-meaning`, type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: `w${n}`, mode: 'hanzi-meaning', options: ['a', 'b', 'c', 'd'], answer: 'a', drill: true })
  const plain = (n: number): VC => ({ ...drill(n), id: `vocab-choice:w${n}:hanzi-meaning`, drill: undefined })
  const bad = { type: 'ANSWER', result: { correct: false, ms: 1, verdict: { correct: false, expected: 'a' } } } as const
  const good = { type: 'ANSWER', result: { correct: true, ms: 1, verdict: { correct: true, expected: 'a' } } } as const

  it('a wrong drill answer comes back as the very next step, a wrong ordinary one at the end', () => {
    const s = runReducer(initRun([drill(1), drill(2), drill(3)], { seed: 1, now: 0 }), bad)
    expect(s.queue.map((x) => `${x.id}#${x.attempt}`)).toEqual([
      'vocab-choice:w1:drill-hanzi-meaning#0', 'vocab-choice:w1:drill-hanzi-meaning#1', 'vocab-choice:w2:drill-hanzi-meaning#0', 'vocab-choice:w3:drill-hanzi-meaning#0',
    ])
    const after = runReducer(s, { type: 'CONTINUE' })
    expect(after.current?.attempt).toBe(1)
    expect((after.current as VC).drill).toBe(true)
    const o = runReducer(initRun([plain(1), plain(2)], { seed: 1, now: 0 }), bad)
    expect(o.queue.map((x) => x.id)).toEqual(['vocab-choice:w1:hanzi-meaning', 'vocab-choice:w2:hanzi-meaning', 'vocab-choice:w1:hanzi-meaning'])
  })

  it('still costs a heart and stops repeating after MAX_RETRIES, like any step (the third showing is in the Fix your mistakes section)', () => {
    const next = { type: 'CONTINUE' } as const
    let s = initRun([drill(1), drill(2)], { seed: 1, now: 0 })
    s = runReducer(s, bad)
    expect(s.mistakes).toBe(1)
    expect(s.hearts).toBe(5)
    s = runReducer(runReducer(s, next), bad)        // the at-once repeat, missed again: it goes to the section
    expect(s.queue.map((x) => `${x.id}#${x.attempt}${x.fix ? ` fix ${x.fix}` : ''}`)).toEqual([
      'vocab-choice:w1:drill-hanzi-meaning#1', 'vocab-choice:w2:drill-hanzi-meaning#0', 'vocab-choice:w1:drill-hanzi-meaning#2 fix 1',
    ])
    s = runReducer(runReducer(s, next), good)       // w2
    s = runReducer(s, next)
    expect(s.fixIntro).toBe(true)                   // the section's card
    s = runReducer(runReducer(s, next), bad)
    expect(s.results.filter((r) => !r.correct)).toHaveLength(3)
    expect(s.queue.map((x) => x.id)).toEqual(['vocab-choice:w1:drill-hanzi-meaning'])
    expect(s.results.at(-1)).toMatchObject({ gaveUp: true, fix: true, attempt: 2 })
  })

  it('a missed drill that is right on its at-once repeat is still asked once more in the section (retry XP)', () => {
    const next = { type: 'CONTINUE' } as const
    let s = initRun([drill(1), drill(2)], { seed: 1, now: 0 })
    s = runReducer(runReducer(s, bad), next)
    expect(s.current?.attempt).toBe(1)
    s = runReducer(s, good)                         // fixed at once...
    expect(s.results.at(-1)).toMatchObject({ correct: true, attempt: 1, xp: Math.min(XP_RETRY, XP_DRILL), gaveUp: false })
    expect(s.total).toBe(4)                         // ...and a follow-up copy waits at the end
    expect(s.resolved).toBe(0)
    expect(s.queue.at(-1)).toMatchObject({ id: 'vocab-choice:w1:drill-hanzi-meaning', attempt: 2, fix: 1, drill: true })
    s = runReducer(runReducer(s, next), good)       // w2
    s = runReducer(s, next)
    expect(s.fixIntro).toBe(true)
    s = runReducer(runReducer(s, next), good)
    expect(s.results.at(-1)).toMatchObject({ correct: true, attempt: 2, fix: true, xp: Math.min(XP_RETRY, XP_DRILL) })
    s = runReducer(s, next)
    expect(s.phase).toBe('done')
    expect(summarize(s)).toMatchObject({ resolved: 2, total: 4, missed: ['vocab-choice:w1:drill-hanzi-meaning'], gaveUp: [], fixes: { total: 1, fixed: 1 } })
    // A drill right the first time adds nothing; an at-once repeat that is the third showing (attempt 2) adds nothing either.
    expect(runReducer(initRun([drill(1)], { seed: 1, now: 0 }), good).queue).toHaveLength(1)
    const third = runReducer(initRun([{ ...drill(1), attempt: 2 }], { seed: 1, now: 0 }), good)
    expect(third.queue).toHaveLength(1)
  })

  it('pays XP_DRILL for a first-try drill answer, the retry rate after a miss, and the usual XP for ordinary steps', () => {
    expect(XP_DRILL).toBeLessThan(XP_CORRECT)
    expect(runReducer(initRun([drill(1)], { seed: 1, now: 0 }), good).results[0].xp).toBe(XP_DRILL)
    expect(runReducer(initRun([plain(1)], { seed: 1, now: 0 }), good).results[0].xp).toBe(XP_CORRECT)
    expect(xpFor({ type: 'vocab-choice', drill: true }, 1)).toBe(Math.min(XP_RETRY, XP_DRILL))
    expect(xpFor({ type: 'vocab-choice', drill: true }, 0, true)).toBe(0)
  })
})
