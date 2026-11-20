// "So close!": the first nearly right answer on a showing of a pinyin-line or word-order step earns one more try.
import { describe, expect, it } from 'vitest'
import type { ExerciseStep, PlanStep } from './steps.ts'
import { initRun, runReducer, summarize, type RunAction, type RunState, type RunVerdict } from './runner.ts'
import { parseSnapshot, restoreState, snapshotOf } from './resume.ts'
import { gradeStep } from './grade.ts'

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

describe('almost: right words in the wrong order (the reported 刷卡 / 信用卡 swap)', () => {
  const P = (h: string) => ({ h, p: '' })
  const w = (h: string) => ({ h, p: 'x' })
  const card = [w('刷卡'), P('。'), w('這'), w('是'), w('我'), w('的'), w('信用卡'), P('。')]
  const swapped = [w('信用卡'), P('。'), w('這'), w('是'), w('我'), w('的'), w('刷卡'), P('。')]
  const credit: ExerciseStep = {
    id: 'word-order:card', type: 'word-order', phase: 'dialogue', attempt: 0, prompt: { english: 'By card. This is my credit card.' },
    answer: card, bank: [...card, w('裙子'), w('貴')],
  }
  const graded = (step: ExerciseStep, placed: { h: string }[], hintsUsed = false): RunAction => {
    const verdict = gradeStep(step, { placed })
    return { type: 'ANSWER', result: { correct: verdict.correct, ms: 400, verdict, hintsUsed }, now: 2000 }
  }

  it('the first such answer is "So close!" (no heart, nothing recorded); the second wrong one counts', () => {
    const s = run(init([credit, choice(2)]), graded(credit, swapped))
    expect(s.status).toBe('almost')
    expect(s.verdict?.almost).toBe('shuffled')
    expect(s.mistakes).toBe(0)
    expect(s.results).toEqual([])
    const t = run(s, again, graded(credit, swapped))
    expect(t.status).toBe('feedback')
    expect(t.results[0]).toMatchObject({ correct: false, heartLost: true })
    expect(t.mistakes).toBe(1)
  })

  it('then right: a normal right answer with XP', () => {
    const s = run(init([credit]), graded(credit, swapped), again, graded(credit, card))
    expect(s.results[0]).toMatchObject({ correct: true, heartLost: false })
    expect(s.results[0].xp).toBeGreaterThan(0)
  })

  it('works in the "Fix your mistakes" section too (a requeued copy gets its own second chance)', () => {
    let s = run(init([credit, choice(2)]), graded(credit, swapped), again, graded(credit, swapped), next, answer(OK), next)
    if (s.fixIntro) s = run(s, next)
    const cur = s.current as ExerciseStep & { fix?: number }
    expect(cur.id).toBe(credit.id)
    expect(cur.attempt).toBe(1)
    expect(cur.fix).toBeGreaterThan(0)
    const f = run(s, graded(cur, swapped))
    expect(f.status).toBe('almost')
    expect(f.mistakes).toBe(1)
  })

  it('"Show text" taken on the almost try still means no XP for the second, right try', () => {
    const hinted = run(init([credit]), graded(credit, swapped, true), again, graded(credit, card, false))
    expect(hinted.results[0]).toMatchObject({ correct: true, hintsUsed: true, xp: 0 })
    const clean = run(init([credit]), graded(credit, swapped, false), again, graded(credit, card, false))
    expect(clean.results[0]).toMatchObject({ correct: true, hintsUsed: false })
    expect(clean.results[0].xp).toBeGreaterThan(0)
  })
})

describe('"Show text (no XP)" on a listening word-order step', () => {
  const heard = { ...order(5), prompt: { audio: { track: 't', start: 0, end: 1 } } } as ExerciseStep
  it('a right answer given after revealing the text earns no XP and costs no heart', () => {
    const s = run(init([heard]), { type: 'ANSWER', result: { correct: true, ms: 400, verdict: OK, hintsUsed: true }, now: 2000 })
    expect(s.results[0]).toMatchObject({ correct: true, hintsUsed: true, xp: 0, heartLost: false })
    expect(s.xp).toBe(0)
    expect(run(init([heard]), answer(OK)).results[0].xp).toBeGreaterThan(0)
  })
})
