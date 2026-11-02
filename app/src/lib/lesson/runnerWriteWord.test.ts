// Whole-word reps in the runner (write-word with several characters): rep order, mid-word resume, skip, XP per
// qualified character, and runs saved by the version that had one write-char step per character.
import { describe, expect, it } from 'vitest'
import { hasProgressed, parseSnapshot, restoreState, snapshotOf } from './resume'
import { initRun, runReducer, summarize, writePosition, type RunAction, type RunState } from './runner'
import type { ExerciseStep, PlanStep, WriteStep } from './steps'
import { XP_WRITE_CHAR } from './xp'

const wr = (chars: string, wordId = 'w1'): WriteStep => ({ id: `write-word:${wordId}:${chars}`, type: 'write-word', phase: 'write', attempt: 0, wordId, chars: [...chars], reps: 5 })
const choice = (n: number): ExerciseStep => ({
  id: `vocab-choice:w${n}`, type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: `w${n}`, mode: 'hanzi-meaning', options: ['a', 'b'], answer: 'a',
})
const init = (plan: PlanStep[], extra: Partial<Parameters<typeof initRun>[1]> = {}) => initRun(plan, { seed: 5, now: 1000, ...extra })
const rep = (mistakes = 0, assisted = false): RunAction => ({ type: 'WRITE_REP', mistakes, assisted })
const run = (s: RunState, ...a: RunAction[]) => a.reduce(runReducer, s)
const times = (n: number, a: RunAction) => Array.from({ length: n }, () => a)
const right: RunAction = { type: 'ANSWER', result: { correct: true, ms: 100, verdict: { correct: true, expected: 'a' } } }
const next: RunAction = { type: 'CONTINUE' }
const roundTrip = <T>(x: T): T => JSON.parse(JSON.stringify(x))
/** Writes numbered by mistakes, so the order they were stored in can be read back. */
const seq = (n: number): RunAction[] => Array.from({ length: n }, (_, k) => rep(k))

describe('whole-word reps', () => {
  const word = () => wr('學校', 'w9')

  it('writePosition follows from the per-character counts', () => {
    const r = { mistakes: 0, assisted: false }
    expect(writePosition([[], []])).toEqual({ rep: 0, ci: 0 })
    expect(writePosition([[r], []])).toEqual({ rep: 0, ci: 1 })
    expect(writePosition([[r], [r]])).toEqual({ rep: 1, ci: 0 })
    expect(writePosition([[r, r, r], [r, r]])).toEqual({ rep: 2, ci: 1 })
  })

  it('writes character 1, character 2, then rep 2 ... for 5 reps (10 character writes), as one step', () => {
    let s = init([word(), choice(1)])
    expect(s.total).toBe(2)
    const pos: [number, number][] = []
    for (let k = 0; k < 9; k++) {
      s = run(s, rep(k))
      pos.push([s.partial!.rep, s.partial!.ci])
      expect(s.status).toBe('asking')
    }
    // after each write, where the next one goes (full passes done, characters done in this pass)
    expect(pos).toEqual([[0, 1], [1, 0], [1, 1], [2, 0], [2, 1], [3, 0], [3, 1], [4, 0], [4, 1]])
    s = run(s, rep(9))
    expect(s.partial).toBeNull()
    expect(s.status).toBe('feedback')
    expect(s.resolved).toBe(1)
    expect(s.writes.map((w) => [w.char, w.stepId, w.reps.map((r) => r.mistakes)])).toEqual([
      ['學', 'write-word:w9:學校', [0, 2, 4, 6, 8]],
      ['校', 'write-word:w9:學校', [1, 3, 5, 7, 9]],
    ])
    expect(s.hearts).toBe(5)
    expect(run(s, next).current?.id).toBe('vocab-choice:w1')
    expect(run(s, rep())).toBe(s)   // an extra report after the step resolved is ignored
  })

  it('pays XP per qualified character, once per day each', () => {
    const clean = run(init([word()]), ...times(10, rep()), next)
    expect(clean.writes.map((w) => [w.qualified, w.xp])).toEqual([[true, XP_WRITE_CHAR], [true, XP_WRITE_CHAR]])
    expect(summarize(clean).writing).toMatchObject({ done: 2, qualified: 2, xp: 2 * XP_WRITE_CHAR })
    // 校 is written with 3 mistakes every rep: only 學 qualifies.
    const mixed = run(init([word()]), ...Array.from({ length: 10 }, (_, k) => rep(k % 2 ? 3 : 0)), next)
    expect(mixed.writes.map((w) => [w.qualified, w.xp])).toEqual([[true, XP_WRITE_CHAR], [false, 0]])
    // 學 already paid today.
    const paid = run(init([word()], { writeXpPaid: ['學'] }), ...times(10, rep()), next)
    expect(paid.writes.map((w) => w.xp)).toEqual([0, XP_WRITE_CHAR])
    expect(paid.writeXpPaid).toEqual(['學', '校'])
  })

  it('a run with no requested help has every rep unassisted for both characters (5 of 5)', () => {
    const s = run(init([word()]), ...times(10, rep()))
    expect(s.writes.map((w) => w.reps.filter((r) => !r.assisted).length)).toEqual([5, 5])
    expect(s.writes.every((w) => !w.assisted && w.qualified)).toBe(true)
  })

  it('one requested Show me marks that character write assisted and nothing else', () => {
    const writes: RunAction[] = Array.from({ length: 10 }, (_, k) => rep(0, k === 5))   // write 5 = character 2 of rep 3
    const s = run(init([word()]), ...writes)
    expect(s.writes.map((w) => w.reps.filter((r) => r.assisted).length)).toEqual([0, 1])
    expect(s.writes[1].reps[2].assisted).toBe(true)
    expect(s.writes.map((w) => [w.qualified, w.assisted])).toEqual([[true, false], [true, true]])
  })

  it('resumes mid-word at the saved rep and character, and finishes identically', () => {
    const s = run(init([choice(1), word(), choice(2)]), right, next, ...seq(5))
    expect(s.partial).toMatchObject({ stepId: 'write-word:w9:學校', rep: 2, ci: 1 })
    expect(s.partial!.reps.map((r) => r.length)).toEqual([3, 2])
    expect(hasProgressed(run(init([word()]), rep()))).toBe(true)
    const snap = parseSnapshot(roundTrip(snapshotOf(s, { recordedXp: 0, startXp: null })))!
    const back = restoreState(snap, 5000, 9000)
    expect(back.partial).toEqual(s.partial)
    expect(back.current?.id).toBe('write-word:w9:學校')
    const rest = seq(10).slice(5)
    const done = run(back, ...rest, next)
    expect(done.writes.map((w) => w.reps.map((r) => r.mistakes))).toEqual([[0, 2, 4, 6, 8], [1, 3, 5, 7, 9]])
    expect(done.current?.id).toBe('vocab-choice:w2')
    expect(run(s, ...rest, next)).toEqual(run(roundTrip(s), ...rest, next))
  })

  it('skip drops the whole word (one skipped entry per character); skip the rest drops later words too', () => {
    const plan = () => [word(), wr('三', 'w3'), choice(1), wr('四五', 'w4')]
    let s = run(init(plan()), rep(), rep(), { type: 'SKIP' })
    expect(s.partial).toBeNull()
    expect(s.writes.map((w) => [w.char, w.skipped, w.xp])).toEqual([['學', true, 0], ['校', true, 0]])
    expect(s.current?.id).toBe('write-word:w3:三')
    s = run(init(plan()), rep(), { type: 'SKIP', rest: true })
    expect(s.skipWriting).toBe(true)
    expect(s.writes.map((w) => w.char).join('')).toBe('學校三四五')
    expect(s.writes.every((w) => w.skipped)).toBe(true)
    expect(s.resolved).toBe(3)
    expect(s.current?.id).toBe('vocab-choice:w1')
    expect(summarize(run(s, right, next)).writing).toMatchObject({ done: 0, skipped: 5 })
  })
})

describe('snapshots saved before whole-word reps (write-char steps)', () => {
  const oldStep = (char: string, wordId = 'w1') => ({ id: `write-char:${wordId}:${char}`, type: 'write-char', phase: 'write', attempt: 0, wordId, char, reps: 5 })
  type Saved = { state: Record<string, unknown> & { plan: unknown[]; queue: unknown[]; current: unknown } }

  it('loads: each write-char step becomes a one-character write-word step with the same id, and the run finishes', () => {
    const base = init([choice(1), wr('一'), wr('二')])
    const snap = roundTrip(snapshotOf(run(base, right, next, rep(1), rep(0)), { recordedXp: 0, startXp: null })) as unknown as Saved
    // Rewrite the saved run the way the previous version stored it.
    const swap = (x: unknown) => ((x as { type: string }).type === 'write-word' ? oldStep((x as { chars: string[] }).chars[0]) : x)
    snap.state.plan = snap.state.plan.map(swap)
    snap.state.queue = snap.state.queue.map(swap)
    snap.state.current = swap(snap.state.current)
    snap.state.partial = { stepId: 'write-char:w1:一', rep: 2, reps: [{ mistakes: 1, assisted: true }, { mistakes: 0, assisted: false }] }
    const parsed = parseSnapshot(snap)!
    expect(parsed).not.toBeNull()
    const back = restoreState(parsed, 1000, 2000)
    expect(back.plan.map((p) => p.type)).toEqual(['vocab-choice', 'write-word', 'write-word'])
    expect(back.queue.map((p) => p.id)).toEqual(['write-char:w1:一', 'write-char:w1:二'])
    expect(back.current).toMatchObject({ type: 'write-word', id: 'write-char:w1:一', chars: ['一'], reps: 5 })
    expect((back.current as { char?: string }).char).toBeUndefined()
    expect(back.partial).toEqual({ stepId: 'write-char:w1:一', rep: 2, ci: 0, reps: [[{ mistakes: 1, assisted: true }, { mistakes: 0, assisted: false }]] })
    const done = run(back, rep(), rep(), rep(), next, ...times(5, rep()), next)
    expect(done.phase).toBe('done')
    expect(done.writes.map((w) => [w.char, w.reps.length, w.qualified])).toEqual([['一', 5, true], ['二', 5, true]])
    expect(done.writes[0].reps.slice(0, 2)).toEqual([{ mistakes: 1, assisted: true }, { mistakes: 0, assisted: false }])
  })

  it('an old partial that does not fit its step is dropped, not fatal', () => {
    const snap = roundTrip(snapshotOf(init([wr('一')]), { recordedXp: 0, startXp: null })) as unknown as Saved
    snap.state.partial = { stepId: 'write-word:w1:一', rep: 1, reps: [[{ mistakes: 0, assisted: false }], [{ mistakes: 0, assisted: false }]] }   // two characters' reps for a 1-char step
    expect(parseSnapshot(snap)!.state.partial).toBeNull()
  })
})
