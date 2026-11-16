// "So close!": the first nearly right answer on a showing of a pinyin-line or word-order step earns one more try.
import { describe, expect, it } from 'vitest'
import type { ExerciseStep, PlanStep } from './steps.ts'
import { initRun, runReducer, summarize, type RunAction, type RunState, type RunVerdict } from './runner.ts'
import { parseSnapshot, restoreState, snapshotOf } from './resume.ts'

const pinyin = (n: number): ExerciseStep => ({
  id: `vocab-choice:w${n}:drill-hanzi-pinyin`, type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: `w${n}`,
  mode: 'hanzi-pinyin', pick: 'tiles', drill: true, options: ['ni', 'hao', 'ma', 'ba'], answer: 'nǐ hǎo',
})
const order = (n: number): ExerciseStep => ({
  id: `word-order:l${n}`, type: 'word-order', phase: 'dialogue', attempt: 0, prompt: { english: 'Hello' },
  answer: [{ h: '你', p: 'nǐ' }, { h: '好', p: 'hǎo' }, { h: '嗎', p: 'ma' }], bank: [{ h: '你', p: 'nǐ' }, { h: '好', p: 'hǎo' }, { h: '嗎', p: 'ma' }],
})
const choice = (n: number): ExerciseStep => ({
  id: `vocab-choice:m${n}`, type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: `m${n}`,
  mode: 'hanzi-meaning', options: ['a', 'b', 'c', 'd'], answer: 'a',
})

const OK: RunVerdict = { correct: true, expected: 'x' }
const BAD: RunVerdict = { correct: false, expected: 'x' }
const CLOSE: RunVerdict = { correct: false, expected: 'x', almost: 'tones' }
const answer = (verdict: RunVerdict): RunAction => ({ type: 'ANSWER', result: { correct: verdict.correct, ms: 400, verdict }, now: 2000 })
const again: RunAction = { type: 'TRY_AGAIN' }
const next: RunAction = { type: 'CONTINUE', now: 3000 }
const run = (s: RunState, ...actions: RunAction[]) => actions.reduce(runReducer, s)
const init = (plan: PlanStep[]) => initRun(plan, { seed: 3, now: 1000 })

describe('almost: one more try', () => {
  it('a first nearly right answer records nothing: no heart, no result, no XP, no requeue, status almost', () => {
    const s0 = init([pinyin(1), choice(2)])
    const s = run(s0, answer(CLOSE))
    expect(s.status).toBe('almost')
    expect(s.almostUsed).toBe(true)
    expect(s.verdict).toEqual(CLOSE)
    expect(s.results).toEqual([])
    expect(s.mistakes).toBe(0)
    expect(s.hearts).toBe(5)
    expect(s.xp).toBe(0)
    expect(s.queue).toEqual(s0.queue)
    expect(s.total).toBe(s0.total)
    expect(s.resolved).toBe(0)
    expect(s.shuffles).toBe(s0.shuffles)
    expect(s.current).toBe(s0.current)
  })

  it('CONTINUE and a second ANSWER do nothing while the "So close!" sheet shows; TRY_AGAIN asks the same step again', () => {
    const s = run(init([pinyin(1), choice(2)]), answer(CLOSE))
    expect(run(s, next)).toBe(s)
    expect(run(s, answer(OK))).toBe(s)
    const t = run(s, again)
    expect(t.status).toBe('asking')
    expect(t.verdict).toBeNull()
    expect(t.current?.id).toBe(s.current?.id)
    expect(t.current?.attempt).toBe(0)
    expect(t.almostUsed).toBe(true)
  })

  it('TRY_AGAIN does nothing outside the almost status', () => {
    const s = init([pinyin(1)])
    expect(run(s, again)).toBe(s)
    const f = run(s, answer(BAD))
    expect(run(f, again)).toBe(f)
  })

  it('then right: a normal right answer (full XP, first try, no heart lost)', () => {
    const s = run(init([pinyin(1), choice(2)]), answer(CLOSE), again, answer(OK))
    expect(s.status).toBe('feedback')
    expect(s.results).toHaveLength(1)
    expect(s.results[0]).toMatchObject({ correct: true, attempt: 0, heartLost: false })
    expect(s.results[0].xp).toBeGreaterThan(0)
    expect(s.hearts).toBe(5)
    const done = run(s, next, answer(OK), next)
    expect(done.phase).toBe('done')
    expect(summarize(done)).toMatchObject({ firstTryCorrect: 2, wrongAnswers: 0, flawless: true })
  })

  it('then wrong (even nearly right again): counted wrong exactly as today, with a heart and a retry later', () => {
    for (const second of [BAD, CLOSE]) {
      const plain = run(init([pinyin(1), choice(2)]), answer(BAD))
      const s = run(init([pinyin(1), choice(2)]), answer(CLOSE), again, answer(second))
      expect(s.status).toBe('feedback')
      expect(s.results).toHaveLength(1)
      expect(s.results[0]).toMatchObject({ correct: false, heartLost: true, gaveUp: false })
      expect(s.mistakes).toBe(1)
      expect(s.queue.map((q) => `${q.id}#${q.attempt}`)).toEqual(plain.queue.map((q) => `${q.id}#${q.attempt}`))
      expect(s.total).toBe(plain.total)
      expect(s.hearts).toBe(plain.hearts)
    }
  })

  it('the requeued showing gets its own second chance; the next step starts fresh', () => {
    let s = run(init([pinyin(1), choice(2)]), answer(CLOSE), again, answer(BAD))
    s = run(s, next)
    // the drill comes straight back (attempt 1) with a fresh chance
    expect(s.current?.id).toBe(pinyin(1).id)
    expect(s.current?.attempt).toBe(1)
    expect(s.almostUsed).toBe(false)
    expect(run(s, answer(CLOSE)).status).toBe('almost')
  })

  it('works for word-order too, and never for other step types (a stray almost flag is graded as wrong)', () => {
    expect(run(init([order(1)]), answer({ correct: false, expected: '你好嗎', almost: 'order' })).status).toBe('almost')
    const s = run(init([choice(1)]), answer({ ...BAD, almost: 'order' }))
    expect(s.status).toBe('feedback')
    expect(s.results[0].correct).toBe(false)
  })

  it('a plain wrong answer is not affected', () => {
    const s = run(init([pinyin(1)]), answer(BAD))
    expect(s.status).toBe('feedback')
    expect(s.mistakes).toBe(1)
  })

  it('hearts off: the second chance works the same', () => {
    const s0 = initRun([pinyin(1)], { seed: 3, now: 1000, hearts: false })
    const s = run(s0, answer(CLOSE))
    expect(s.status).toBe('almost')
    expect(run(s, again, answer(BAD)).results[0]).toMatchObject({ correct: false, heartLost: false })
  })
})

describe('almost: saved runs', () => {
  const snap = (state: RunState) => JSON.parse(JSON.stringify(snapshotOf(state, { recordedXp: 0, startXp: null })))

  it('a run saved before "almost" existed (no almostUsed) loads and gets the second chance', () => {
    const s = run(init([choice(9), pinyin(1)]), answer(OK), next)
    const raw = snap(s)
    delete raw.state.almostUsed
    const parsed = parseSnapshot(raw)
    expect(parsed).not.toBeNull()
    const back = restoreState(parsed!, 5000, 6000)
    expect(back.almostUsed).toBe(false)
    expect(back.status).toBe('asking')
    expect(run(back, answer(CLOSE)).status).toBe('almost')
  })

  it('a run left on the "So close!" sheet comes back asking the same step, its second chance used', () => {
    const s = run(init([pinyin(1), choice(2)]), answer(CLOSE))
    const back = restoreState(parseSnapshot(snap(s))!, 5000, 6000)
    expect(back.status).toBe('asking')
    expect(back.verdict).toBeNull()
    expect(back.almostUsed).toBe(true)
    expect(back.current?.id).toBe(pinyin(1).id)
    const after = run(back, answer(CLOSE))
    expect(after.status).toBe('feedback')
    expect(after.results[0].correct).toBe(false)
  })

  it('a run saved on a feedback sheet keeps it', () => {
    const s = run(init([pinyin(1), choice(2)]), answer(BAD))
    const back = restoreState(parseSnapshot(snap(s))!, 5000, 6000)
    expect(back.status).toBe('feedback')
    expect(back.verdict).toEqual(BAD)
  })
})
