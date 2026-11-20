// "Fix your mistakes": missed questions come back in a section after every regular step, opened by an ungraded card.
import { describe, expect, it } from 'vitest'
import type { ExerciseStep, PlanStep, WriteStep } from './steps.ts'
import { comboOf } from '../combo.ts'
import { fixLeft, initRun, isExerciseStep, repeatsAtOnce, runReducer, summarize, type RunAction, type RunState } from './runner.ts'
import { parseSnapshot, restoreState, snapshotOf } from './resume.ts'
import { MAX_RETRIES, XP_RETRY } from './xp.ts'

const OK = { correct: true, expected: 'x' }
const BAD = { correct: false, expected: 'x' }
type VC = Extract<ExerciseStep, { type: 'vocab-choice' }>
const choice = (n: number): VC => ({
  id: `vocab-choice:w${n}`, type: 'vocab-choice', phase: 'vocab', attempt: 0,
  wordId: `w${n}`, mode: 'hanzi-meaning', options: ['a', 'b', 'c', 'd'], answer: 'a',
})
const drill = (n: number): VC => ({ ...choice(n), id: `vocab-choice:w${n}:drill-hanzi-meaning`, drill: true })
const speak = (n: number): ExerciseStep => ({
  id: `speak-line:l${n}`, type: 'speak-line', phase: 'speak', attempt: 0, lineId: `l${n}`, hanzi: '你好', pinyin: 'nǐ hǎo', english: 'hello',
})
const pairs = (n: number): ExerciseStep => ({
  id: `match-pairs:${n}`, type: 'match-pairs', phase: 'vocab', attempt: 0, rightKind: 'english',
  pairs: [{ id: 'a', left: '一', right: 'one' }, { id: 'b', left: '二', right: 'two' }, { id: 'c', left: '三', right: 'three' }],
})
const teach = (n: number): PlanStep => ({ id: `intro-text:${n}`, type: 'intro-text', phase: 'vocab', attempt: 0, title: 't', body: ['b'] })
const write = (): WriteStep => ({ id: 'write-word:w9', type: 'write-word', phase: 'write', attempt: 0, wordId: 'w9', chars: ['一'], reps: 1 })

const init = (plan: PlanStep[], extra: Partial<Parameters<typeof initRun>[1]> = {}) => initRun(plan, { seed: 7, now: 1000, ...extra })
const run = (s: RunState, ...actions: RunAction[]) => actions.reduce(runReducer, s)
const right: RunAction = { type: 'ANSWER', result: { correct: true, ms: 500, verdict: OK } }
const wrong: RunAction = { type: 'ANSWER', result: { correct: false, ms: 500, verdict: BAD } }
const next: RunAction = { type: 'CONTINUE' }
const ids = (s: RunState) => s.queue.map((x) => `${x.id}#${x.attempt}${x.fix ? ` fix ${x.fix}` : ''}`)

/** Plays a run to the end, answering by `decide(step)`; returns every state on the way. */
function playAll(plan: PlanStep[], decide: (s: ExerciseStep, st: RunState) => boolean, extra: Partial<Parameters<typeof initRun>[1]> = {}): RunState[] {
  let s = init(plan, extra)
  const seen = [s]
  for (let guard = 0; s.phase !== 'done' && guard < 400; guard++) {
    const cur = s.current
    let a: RunAction
    if (s.phase === 'out-of-hearts') a = { type: 'CONTINUE_WITHOUT_HEARTS' }
    else if (s.fixIntro || s.status === 'feedback' || !cur || !isExerciseStep(cur)) a = next
    else if (cur.type === 'speak-line') a = { type: 'SKIP' }
    else a = decide(cur, s) ? right : wrong
    s = runReducer(s, a)
    seen.push(s)
  }
  return seen
}

describe('the Fix your mistakes section', () => {
  it('missed questions come back after every regular step (write and speaking steps included), numbered in order', () => {
    const plan: PlanStep[] = [teach(1), choice(1), pairs(1), choice(2), write(), speak(1), choice(3)]
    let s = run(init(plan), next, wrong)                       // w1 missed
    expect(ids(s).at(-1)).toBe('vocab-choice:w1#1 fix 1')
    s = run(s, next, wrong)                                    // pairs missed
    expect(ids(s)).toEqual([
      'match-pairs:1#0', 'vocab-choice:w2#0', 'write-word:w9#0', 'speak-line:l1#0', 'vocab-choice:w3#0',
      'vocab-choice:w1#1 fix 1', 'match-pairs:1#1 fix 2',
    ])
    expect(s.fixTotal).toBe(2)
    expect(fixLeft(s)).toBe(2)
    // The regular steps: none of them is marked, and the card does not come up among them.
    s = run(s, next, right, next, { type: 'SKIP' })            // w2, then the writing skipped
    expect(s.current?.id).toBe('speak-line:l1')
    expect(s.fixIntro).toBe(false)
    s = run(s, { type: 'SKIP' }, right)                        // speaking skipped, w3
    expect(s.fixStarted).toBe(false)
    s = run(s, next)
    expect(s.fixIntro).toBe(true)
    expect(s.current).toMatchObject({ id: 'vocab-choice:w1', fix: 1 })
  })

  it('the card is ungraded: no heart, XP, result, streak, accuracy or progress change; answers and skips wait for Continue', () => {
    let s = run(init([choice(1), choice(2), speak(1)]), wrong, next, right, next, { type: 'SKIP' })
    expect(s.fixIntro).toBe(true)
    expect(s.phase).toBe('practice')
    expect(s.status).toBe('asking')
    // While the card is up nothing else counts.
    expect(run(s, right)).toBe(s)
    expect(run(s, wrong)).toBe(s)
    expect(run(s, { type: 'SKIP' })).toBe(s)
    expect(run(s, { type: 'WRITE_REP', mistakes: 0, assisted: false })).toBe(s)
    const keep = (x: RunState) => ({
      hearts: x.hearts, mistakes: x.mistakes, xp: x.xp, results: x.results, total: x.total, resolved: x.resolved,
      progress: x.progress, current: x.current, queue: x.queue, shuffles: x.shuffles, combo: comboOf(x.results), summary: summarize(x),
    })
    const before = keep(s)
    s = run(s, next)
    expect(s.fixIntro).toBe(false)
    expect(keep(s)).toEqual(before)
    s = run(s, right, next)
    expect(s.phase).toBe('done')
    expect(summarize(s)).toMatchObject({ graded: 2, firstTryCorrect: 1, accuracy: 0.5, wrongAnswers: 1, fixes: { total: 1, fixed: 1 } })
    expect(s.results.map((r) => [r.stepId, r.attempt, r.correct, r.xp, !!r.fix])).toEqual([
      ['vocab-choice:w1', 0, false, 0, false], ['vocab-choice:w2', 0, true, 10, false], ['vocab-choice:w1', 1, true, XP_RETRY, true],
    ])
  })

  it('appears exactly once, and only when something was missed (a flawless run looks as before)', () => {
    const plan: PlanStep[] = [teach(1), drill(1), choice(1), pairs(1), choice(2), speak(1)]
    const flawless = playAll(plan, () => true)
    expect(flawless.at(-1)?.phase).toBe('done')
    expect(flawless.some((s) => s.fixIntro || s.fixStarted || (s.fixTotal ?? 0) > 0)).toBe(false)
    expect(flawless.some((s) => s.queue.some((q) => q.fix))).toBe(false)
    expect(summarize(flawless.at(-1)!).fixes).toEqual({ total: 0, fixed: 0 })
    // Every first showing wrong, every retry wrong too: the section runs to the retry cap with one card.
    const missed = playAll(plan, () => false)
    expect(missed.at(-1)?.phase).toBe('done')
    const cards = missed.filter((s, i) => s.fixIntro && !missed[i - 1]?.fixIntro)
    expect(cards).toHaveLength(1)
    // When the card comes up every regular step is behind: only section steps are left.
    expect(cards[0].queue.every((q) => !!q.fix)).toBe(true)
    expect(fixLeft(cards[0])).toBe(4)                           // the drill, w1, the pairs and w2 (speaking never comes back)
  })

  it('a question missed again in the section comes back later in the section, up to the retry cap', () => {
    let s = run(init([choice(1), choice(2)]), wrong, next, wrong, next)
    expect(s.fixIntro).toBe(true)
    s = run(s, next)
    expect(s.current).toMatchObject({ id: 'vocab-choice:w1', attempt: 1, fix: 1 })
    s = run(s, wrong)
    expect(ids(s)).toEqual(['vocab-choice:w1#1 fix 1', 'vocab-choice:w2#1 fix 2', 'vocab-choice:w1#2 fix 3'])
    expect(s.fixTotal).toBe(3)                                  // "Mistake 1 of 3" now
    expect(s.results.at(-1)).toMatchObject({ fix: true, gaveUp: false })
    s = run(s, next)
    expect(s.fixIntro).toBe(false)                              // no second card
    expect(s.current).toMatchObject({ id: 'vocab-choice:w2', fix: 2 })
    s = run(s, right, next)
    expect(s.current).toMatchObject({ id: 'vocab-choice:w1', attempt: MAX_RETRIES, fix: 3 })
    s = run(s, wrong)                                           // the third showing: given up, nothing more queued
    expect(s.queue).toHaveLength(1)
    expect(s.results.at(-1)?.gaveUp).toBe(true)
    s = run(s, next)
    expect(s.phase).toBe('done')
    expect(summarize(s)).toMatchObject({ fixes: { total: 2, fixed: 1 }, gaveUp: ['vocab-choice:w1'], heartsLost: 4 })
  })

  it('a new word\'s drill repeats at once on its first miss only; the section gets it after that', () => {
    let s = run(init([drill(1), choice(2)]), wrong)
    expect(ids(s)).toEqual(['vocab-choice:w1:drill-hanzi-meaning#0', 'vocab-choice:w1:drill-hanzi-meaning#1', 'vocab-choice:w2#0'])
    expect(s.fixTotal).toBe(0)
    expect(repeatsAtOnce(s.queue[0])).toBe(true)
    expect(repeatsAtOnce(s.queue[1])).toBe(false)
    s = run(s, next)
    expect(s.fixIntro).toBe(false)                              // the at-once repeat is not part of the section
    s = run(s, wrong)
    expect(ids(s)).toEqual(['vocab-choice:w1:drill-hanzi-meaning#1', 'vocab-choice:w2#0', 'vocab-choice:w1:drill-hanzi-meaning#2 fix 1'])
    expect(repeatsAtOnce(s.queue[2])).toBe(false)
  })

  it('out of hearts: Continue without hearts opens the section with its card when it is next; Restart clears it', () => {
    // Two hearts = four tries: the fourth mistake is the last regular step's.
    const plan = () => init([choice(1), choice(2), choice(3), choice(4)], { maxHearts: 2 })
    let s = run(plan(), wrong, next, wrong, next, wrong, next, wrong, next)
    expect(s.phase).toBe('out-of-hearts')
    expect(s.fixIntro).toBe(false)
    expect(s.fixStarted).toBe(false)
    const out = s
    s = run(out, { type: 'CONTINUE_WITHOUT_HEARTS' })
    expect(s.fixIntro).toBe(true)
    expect(s.current).toMatchObject({ id: 'vocab-choice:w1', fix: 1 })
    expect(fixLeft(s)).toBe(4)
    const r = run(out, { type: 'RESTART_EXERCISES' })
    expect([r.fixTotal, r.fixStarted, r.fixIntro]).toEqual([0, false, false])
    expect(r.queue.some((q) => q.fix)).toBe(false)
  })

  it('is deterministic and survives a JSON round trip at every point (the card included)', () => {
    const plan: PlanStep[] = [teach(1), drill(1), choice(1), pairs(1), choice(2), speak(1)]
    let n = 0
    const decide = () => n++ % 3 !== 0
    const a = playAll(plan, decide)
    n = 0
    const b = playAll(plan, decide)
    expect(b).toEqual(a)
    expect(a.some((s) => s.fixIntro)).toBe(true)
    for (const s of a) {
      if (s.phase === 'done') continue
      const snap = parseSnapshot(JSON.parse(JSON.stringify(snapshotOf(s, { recordedXp: 0, startXp: null }))))
      expect(snap).not.toBeNull()
      expect(restoreState(snap!, s.startedAt, s.startedAt)).toEqual(s)
    }
  })
})

describe('runs saved before the section', () => {
  /** A saved run as an older app version wrote it: no section fields, no numbers on the retries or results. */
  const legacy = (s: RunState) => {
    const raw = JSON.parse(JSON.stringify(snapshotOf(s, { recordedXp: 0, startXp: null })))
    delete raw.state.fixTotal; delete raw.state.fixStarted; delete raw.state.fixIntro
    for (const q of [...raw.state.queue, raw.state.current, ...raw.state.plan]) if (q) delete q.fix
    for (const r of raw.state.results) delete r.fix
    return raw
  }
  const resume = (raw: unknown) => {
    const snap = parseSnapshot(raw)
    expect(snap).not.toBeNull()
    return restoreState(snap!, 0, 0)
  }

  it('their retries become the section (in queue order) and its card shows when it is reached', () => {
    const s = run(init([choice(1), choice(2), choice(3)]), wrong, next, wrong, next)
    let back = resume(legacy(s))
    expect(ids(back)).toEqual(['vocab-choice:w3#0', 'vocab-choice:w1#1 fix 1', 'vocab-choice:w2#1 fix 2'])
    expect([back.fixTotal, back.fixStarted, back.fixIntro]).toEqual([2, false, false])
    expect(back.current).toBe(back.queue[0])
    back = run(back, right, next)
    expect(back.fixIntro).toBe(true)
    back = run(back, next, wrong)
    expect(ids(back).at(-1)).toBe('vocab-choice:w1#2 fix 3')
  })

  it('one left in the middle of the section carries on without a card; an at-once drill repeat stays as it was', () => {
    const s = run(init([choice(1), choice(2)]), wrong, next, right, next, next)
    expect(s.current).toMatchObject({ fix: 1 })
    const back = resume(legacy(s))
    expect(back.current).toMatchObject({ id: 'vocab-choice:w1', attempt: 1, fix: 1 })
    expect([back.fixStarted, back.fixIntro]).toEqual([true, false])
    const d = run(init([drill(1), choice(2)]), wrong, next)
    const db = resume(legacy(d))
    expect(ids(db)).toEqual(['vocab-choice:w1:drill-hanzi-meaning#1', 'vocab-choice:w2#0'])
    expect(db.fixTotal).toBe(0)
    // Answered right, the old repeat still sends the word to the section.
    expect(ids(run(db, right)).at(-1)).toBe('vocab-choice:w1:drill-hanzi-meaning#2 fix 1')
  })

  it('a run saved with the card up shows it again', () => {
    const s = run(init([choice(1)]), wrong, next)
    expect(s.fixIntro).toBe(true)
    const back = resume(JSON.parse(JSON.stringify(snapshotOf(s, { recordedXp: 0, startXp: null }))))
    expect(back.fixIntro).toBe(true)
    expect(run(back, next).fixIntro).toBe(false)
  })
})
