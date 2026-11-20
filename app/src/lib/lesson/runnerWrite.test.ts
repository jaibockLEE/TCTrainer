// The write-word step in the runner: reps not right/wrong, skip, no hearts, no requeue, XP once per day, resume.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { db } from '../db'
import { hasProgressed, loadRun, parseSnapshot, restoreState, saveRun, snapshotOf } from './resume'
import { initRun, runReducer, summarize, type RunAction, type RunState } from './runner'
import type { ExerciseStep, PlanStep, WriteStep } from './steps'
import { XP_WRITE_CHAR, heartCostFor } from './xp'
import { gradeCharacter, gradeWordWriting, qualifiedWrite } from './writeScore'
import { Rating } from 'ts-fsrs'

/** A write-word step for the characters of `chars` (the test ids carry them so two steps of one word stay distinct). */
const wr = (chars: string, wordId = 'w1'): WriteStep => ({ id: `write-word:${wordId}:${chars}`, type: 'write-word', phase: 'write', attempt: 0, wordId, chars: [...chars], reps: 5 })
const choice = (n: number): ExerciseStep => ({
  id: `vocab-choice:w${n}`, type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: `w${n}`, mode: 'hanzi-meaning', options: ['a', 'b'], answer: 'a',
})
const init = (plan: PlanStep[], extra: Partial<Parameters<typeof initRun>[1]> = {}) => initRun(plan, { seed: 5, now: 1000, ...extra })
const rep = (mistakes = 0, assisted = false): RunAction => ({ type: 'WRITE_REP', mistakes, assisted })
const run = (s: RunState, ...a: RunAction[]) => a.reduce(runReducer, s)
const times = (n: number, a: RunAction) => Array.from({ length: n }, () => a)
const right: RunAction = { type: 'ANSWER', result: { correct: true, ms: 100, verdict: { correct: true, expected: 'a' } } }
const wrong: RunAction = { type: 'ANSWER', result: { correct: false, ms: 100, verdict: { correct: false, expected: 'a' } } }
const next: RunAction = { type: 'CONTINUE' }

describe('scoring rules scaled by stroke count', () => {
  const all = (m: number, strokes?: number) => Array.from({ length: 5 }, () => ({ mistakes: m, assisted: false, strokes }))
  it('dense characters may average more mistakes and still qualify / rate Good', () => {
    expect(qualifiedWrite(all(3, 11))).toBe(true)       // 11-15 strokes: allowance 3
    expect(qualifiedWrite(all(4, 11))).toBe(false)
    expect(qualifiedWrite(all(4, 16))).toBe(true)       // 16-20 strokes: allowance 4
    expect(qualifiedWrite(all(3, 10))).toBe(false)      // 6-10 strokes: allowance 2, the old limit
    expect(gradeCharacter(all(4, 16))).toBe(Rating.Good)
    expect(gradeCharacter(all(5, 16))).toBe(Rating.Hard)
    expect(gradeCharacter(all(8, 16))).toBe(Rating.Hard)
    expect(gradeCharacter(all(9, 16))).toBe(Rating.Again)
    expect(gradeCharacter(all(3, 4))).toBe(Rating.Hard)  // few strokes: the old gentle rule
  })
  it('the reducer keeps the stroke count on each rep and qualifies by it', () => {
    let s = init([wr('燒')])
    s = run(s, ...times(5, { type: 'WRITE_REP', mistakes: 4, assisted: false, strokes: 16 }))
    expect(s.writes[0].reps.every((r) => r.strokes === 16)).toBe(true)
    expect(s.writes[0].qualified).toBe(true)
    let t = init([wr('燒')])
    t = run(t, ...times(5, rep(4)))                        // no stroke count (old clients / saved runs): the old limit
    expect(t.writes[0].qualified).toBe(false)
    expect(t.writes[0].reps[0]).toEqual({ mistakes: 4, assisted: false })
  })
})

describe('scoring rules', () => {
  it('qualifies with >= 3 unassisted reps and mean mistakes <= 2', () => {
    const reps = (...ms: [number, boolean?][]) => ms.map(([mistakes, assisted]) => ({ mistakes, assisted: !!assisted }))
    expect(qualifiedWrite(reps([0], [0], [0], [0], [0]))).toBe(true)
    expect(qualifiedWrite(reps([0], [0], [0], [9, true], [9, true]))).toBe(false)   // mean 3.6
    expect(qualifiedWrite(reps([0], [0], [0], [3, true], [3, true]))).toBe(true)     // mean 1.2, 3 unassisted
    expect(qualifiedWrite(reps([0], [0], [0, true], [0, true], [0, true]))).toBe(false)  // only 2 unassisted
    expect(qualifiedWrite(reps([3], [3], [3], [3], [3]))).toBe(false)               // mean 3
  })
  it('rates Good <= 2, Hard 3-5, Again more, never Easy; the word gets its worst character', () => {
    const all = (m: number, a = false) => Array.from({ length: 5 }, () => ({ mistakes: m, assisted: a }))
    expect(gradeCharacter(all(0))).toBe(Rating.Good)
    expect(gradeCharacter(all(2))).toBe(Rating.Good)
    expect(gradeCharacter(all(3))).toBe(Rating.Hard)
    expect(gradeCharacter(all(5))).toBe(Rating.Hard)
    expect(gradeCharacter(all(6))).toBe(Rating.Again)
    expect(gradeCharacter(all(0, true))).toBe(Rating.Again)
    const out = [{ char: 'a', reps: all(0) }, { char: 'b', reps: all(4) }]
    expect(gradeWordWriting(['a', 'b'], out)).toBe(Rating.Hard)
    expect(gradeWordWriting(['a', 'b'], [out[0]])).toBeNull()
    expect(gradeWordWriting(['a', 'b'], [out[0], { char: 'b', reps: [], skipped: true }])).toBeNull()
    expect(gradeWordWriting(['a'], [{ char: 'a', reps: all(0).slice(0, 4) }])).toBeNull()
  })
  it('costs no heart', () => {
    expect(heartCostFor(wr('一'))).toBe(0)
  })
})

describe('WRITE_REP', () => {
  it('stores progress in partial and resolves the step at the 5th rep', () => {
    let s = init([wr('一'), choice(1)])
    expect(s.total).toBe(2)
    s = run(s, rep(1), rep(0, true))
    expect(s.partial).toEqual({ stepId: 'write-word:w1:一', rep: 2, ci: 0, reps: [[{ mistakes: 1, assisted: false }, { mistakes: 0, assisted: true }]] })
    expect(s.status).toBe('asking')
    expect(s.resolved).toBe(0)
    s = run(s, rep(), rep(), rep())
    expect(s.partial).toBeNull()
    expect(s.status).toBe('feedback')
    expect(s.resolved).toBe(1)
    expect(s.writes).toHaveLength(1)
    expect(s.writes[0]).toMatchObject({ stepId: 'write-word:w1:一', char: '一', skipped: false, qualified: true, assisted: true, xp: XP_WRITE_CHAR })
    expect(s.writes[0].reps).toHaveLength(5)
    expect(s.hearts).toBe(5)
    s = run(s, next)
    expect(s.current?.id).toBe('vocab-choice:w1')
    expect(s.partial).toBeNull()
  })

  it('ignores a rep when no write step is current, and extra reps after the step resolved', () => {
    const s = init([choice(1), wr('一')])
    expect(run(s, rep())).toBe(s)
    const done = run(init([wr('一')]), ...times(5, rep()))
    expect(run(done, rep())).toBe(done)
  })

  it('clamps bad mistake counts', () => {
    const s = run(init([wr('一')]), { type: 'WRITE_REP', mistakes: -3, assisted: false }, { type: 'WRITE_REP', mistakes: NaN, assisted: false }, { type: 'WRITE_REP', mistakes: 2.6, assisted: false })
    expect(s.partial?.reps[0].map((r) => r.mistakes)).toEqual([0, 0, 3])
  })

  it('does not requeue, cost hearts, or touch graded/accuracy/flawless', () => {
    let s = init([wr('一'), choice(1)])
    s = run(s, ...times(5, rep(9, true)), next)   // unqualified
    expect(s.writes[0]).toMatchObject({ qualified: false, xp: 0 })
    expect(s.queue.map((q) => q.id)).toEqual(['vocab-choice:w1'])
    expect(s.hearts).toBe(5)
    s = run(s, right, next)
    expect(s.phase).toBe('done')
    const sum = summarize(s)
    expect(sum).toMatchObject({ graded: 1, firstTryCorrect: 1, accuracy: 1, wrongAnswers: 0, flawless: true, skipped: 0, heartsLost: 0, total: 2, resolved: 2 })
    expect(sum.writing).toMatchObject({ done: 1, qualified: 0, skipped: 0, xp: 0 })
    expect(sum.writing.characters).toHaveLength(1)
  })

  it('a wrong exercise elsewhere still costs half a heart; the write step is not requeued with it', () => {
    let s = init([choice(1), wr('一')])
    s = run(s, wrong, next)
    expect(s.mistakes).toBe(1)
    s = run(s, ...times(5, rep()), next)
    expect(s.queue.map((q) => q.id)).toEqual(['vocab-choice:w1'])
    expect(s.queue[0].attempt).toBe(1)
  })
})

describe('write XP', () => {
  it('pays XP_WRITE_CHAR per qualified character in raw xp, and the repeat discount applies', () => {
    const plan = [wr('一'), wr('二')]
    const s = run(init(plan), ...times(5, rep()), next, ...times(5, rep()), next)
    expect(s.phase).toBe('done')
    const sum = summarize(s)
    expect(sum.writing).toMatchObject({ done: 2, qualified: 2, xp: 2 * XP_WRITE_CHAR })
    expect(s.xp).toBe(2 * XP_WRITE_CHAR + s.bonus.completion + s.bonus.flawless)
    const half = summarize(run(init(plan, { repeatToday: 1 }), ...times(5, rep()), next, ...times(5, rep()), next))
    expect(half.xp).toBe(Math.round(sum.xp / 2))
  })

  it('pays nothing for a character that already paid today, once per run per character', () => {
    const s = run(init([wr('一'), wr('二')], { writeXpPaid: ['一'] }), ...times(5, rep()), next, ...times(5, rep()), next)
    expect(s.writes.map((w) => w.xp)).toEqual([0, XP_WRITE_CHAR])
    expect(s.writeXpPaid).toEqual(['一', '二'])
    // The same character twice in a plan (two words) pays once.
    const dup = run(init([wr('一', 'a'), wr('一', 'b')]), ...times(5, rep()), next, ...times(5, rep()), next)
    expect(dup.writes.map((w) => w.xp)).toEqual([XP_WRITE_CHAR, 0])
  })
})

describe('SKIP', () => {
  it('skips a write step with no XP, no requeue, and not as a mic skip', () => {
    let s = init([wr('一'), wr('二'), choice(1)])
    s = run(s, rep(), rep(), { type: 'SKIP' })
    expect(s.partial).toBeNull()
    expect(s.skipped).toBe(0)
    expect(s.skipWriting).toBe(false)
    expect(s.writes).toEqual([{ stepId: 'write-word:w1:一', wordId: 'w1', char: '一', reps: [], skipped: true, qualified: false, assisted: false, xp: 0 }])
    expect(s.current?.id).toBe('write-word:w1:二')
    expect(s.resolved).toBe(1)
    expect(s.xp).toBe(0)
  })

  it('"skip the rest" drops every later write step and sets the flag', () => {
    let s = init([wr('一'), wr('二'), choice(1), wr('三')])
    s = run(s, { type: 'SKIP', rest: true })
    expect(s.skipWriting).toBe(true)
    expect(s.writes.map((w) => [w.char, w.skipped])).toEqual([['一', true], ['二', true], ['三', true]])
    expect(s.current?.id).toBe('vocab-choice:w1')
    expect(s.resolved).toBe(3)
    s = run(s, right, next)
    expect(s.phase).toBe('done')
    expect(summarize(s)).toMatchObject({ resolved: 4, total: 4, skipped: 0, writing: { done: 0, qualified: 0, skipped: 3 } })
  })

  it('still skips speak-line and ignores SKIP on other exercises', () => {
    const s = init([choice(1)])
    expect(run(s, { type: 'SKIP' })).toBe(s)
  })

  it('a restart after losing all hearts keeps unfinished writes and drops finished ones', () => {
    let s = init([choice(1), choice(2), choice(3), choice(4), choice(5), wr('一'), wr('二')], { maxHearts: 1 })
    s = run(s, wrong, next, wrong, next)
    expect(s.phase).toBe('out-of-hearts')
    s = run(s, { type: 'RESTART_EXERCISES' })
    expect(s.queue.filter((q) => q.type === 'write-word').map((q) => q.id)).toEqual(['write-word:w1:一', 'write-word:w1:二'])
    expect(s.queue.at(-1)?.type).toBe('write-word')
  })
})

describe('resume mid-write', () => {
  const roundTrip = <T>(x: T): T => JSON.parse(JSON.stringify(x))

  it('a half-written character resumes at its saved rep and finishes', () => {
    const s = run(init([choice(1), wr('一'), choice(2)]), right, next, rep(1), rep(0), rep(2))
    expect(s.partial).toMatchObject({ rep: 3, ci: 0 })
    expect(hasProgressed(init([wr('一')]))).toBe(false)
    expect(hasProgressed(run(init([wr('一')]), rep()))).toBe(true)
    const snap = parseSnapshot(roundTrip(snapshotOf(s, { recordedXp: 10, startXp: 0 })))!
    expect(snap).not.toBeNull()
    const back = restoreState(snap, 5000, 9000)
    expect(back.partial).toEqual(s.partial)
    expect(back.current?.id).toBe('write-word:w1:一')
    const done = run(back, rep(), rep(), next)
    expect(done.writes[0].reps.map((r) => r.mistakes)).toEqual([1, 0, 2, 0, 0])
    expect(done.current?.id).toBe('vocab-choice:w2')
    // Identical to never having stopped.
    expect(run(s, rep(), rep(), next)).toEqual(run(roundTrip(s), rep(), rep(), next))
  })

  it('old snapshots without the writing fields still load, with defaults', () => {
    const s = run(init([choice(1), choice(2)]), right, next)
    const old = roundTrip(snapshotOf(s, { recordedXp: 0, startXp: null })) as unknown as { state: Record<string, unknown> }
    for (const k of ['partial', 'writes', 'skipWriting', 'writeXpPaid']) delete old.state[k]
    const snap = parseSnapshot(old)!
    expect(snap).not.toBeNull()
    const back = restoreState(snap, 1000, 2000)
    expect(back).toMatchObject({ partial: null, writes: [], skipWriting: false, writeXpPaid: [] })
    expect(run(back, right, next).phase).toBe('done')
  })

  it('damaged writing fields are reset, not fatal', () => {
    const s = init([wr('一')])
    const bad = roundTrip(snapshotOf(s, { recordedXp: 0, startXp: null })) as unknown as { state: Record<string, unknown> }
    bad.state.partial = { stepId: 3, reps: 'x' }
    bad.state.writes = 'nope'
    expect(parseSnapshot(bad)!.state).toMatchObject({ partial: null, writes: [] })
  })

  it('survives the Dexie round trip', async () => {
    const s = run(init([wr('一')]), rep(1), rep(2))
    await saveRun('9-9', 123, snapshotOf(s, { recordedXp: 0, startXp: null }))
    const loaded = await loadRun('9-9', 123)
    expect(loaded?.snapshot.state.partial).toMatchObject({ rep: 2, ci: 0 })
    expect(loaded?.info.of).toBe(1)
    await db.lessonRuns.clear()
  })
})
