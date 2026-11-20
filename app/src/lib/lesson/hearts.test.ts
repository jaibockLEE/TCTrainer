// Hearts with two states: cracked on the first mistake, broken on the next; five hearts = ten tries.
import { describe, expect, it } from 'vitest'
import { heartAnnouncement, heartEventFor, heartStates, triesLeft } from './hearts'
import { initRun, runReducer, summarize, type RunState } from './runner'
import { parseSnapshot, restoreState, snapshotOf } from './resume'
import { verdictAnnouncement } from './announce'
import { HEARTS } from './xp'
import type { ExerciseStep, PlanStep } from './steps'

const choice = (n: number): ExerciseStep => ({ id: `vocab-choice:w${n}`, type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: `w${n}`, mode: 'hanzi-meaning', options: ['a', 'b'], answer: 'a' })
const speak = (): ExerciseStep => ({ id: 'speak-line:l1', type: 'speak-line', phase: 'speak', attempt: 0, lineId: 'l1', hanzi: '你好', pinyin: 'nǐ hǎo', english: 'hello' })
const wrong = { type: 'ANSWER', result: { correct: false, ms: 1, verdict: { correct: false, expected: 'a' } } } as const
const right = { type: 'ANSWER', result: { correct: true, ms: 1, verdict: { correct: true, expected: 'a' } } } as const
const next = { type: 'CONTINUE' } as const
const run = (s: RunState, ...a: Parameters<typeof runReducer>[1][]) => a.reduce(runReducer, s)
/** Closes the "Fix your mistakes" card when it is up (the section starts once every first showing is done). */
const pastCard = (s: RunState) => (s.fixIntro ? runReducer(s, next) : s)
const init = (plan: PlanStep[], o: Partial<Parameters<typeof initRun>[1]> = {}) => initRun(plan, { seed: 1, now: 0, ...o })

describe('heartStates / triesLeft / heartEventFor', () => {
  it('broken hearts first, then the cracked one, then whole ones', () => {
    expect(heartStates(0, 5)).toEqual(['full', 'full', 'full', 'full', 'full'])
    expect(heartStates(1, 5)).toEqual(['cracked', 'full', 'full', 'full', 'full'])
    expect(heartStates(2, 5)).toEqual(['broken', 'full', 'full', 'full', 'full'])
    expect(heartStates(3, 5)).toEqual(['broken', 'cracked', 'full', 'full', 'full'])
    expect(heartStates(9, 5)).toEqual(['broken', 'broken', 'broken', 'broken', 'cracked'])
    expect(heartStates(10, 5)).toEqual(['broken', 'broken', 'broken', 'broken', 'broken'])
    expect(heartStates(99, 5).every((s) => s === 'broken')).toBe(true)
  })
  it('five hearts are ten tries; the first mistake on a heart cracks it, the second breaks it', () => {
    expect(HEARTS).toBe(5)
    expect(triesLeft(0, HEARTS)).toBe(10)
    expect(triesLeft(10, HEARTS)).toBe(0)
    expect([1, 2, 3, 4].map(heartEventFor)).toEqual(['cracked', 'broken', 'cracked', 'broken'])
  })
  it('announces in tries left', () => {
    expect(heartAnnouncement(1, 5)).toBe('Heart cracked. 9 tries left.')
    expect(heartAnnouncement(2, 5)).toBe('Heart broken. 8 tries left.')
    expect(heartAnnouncement(9, 5)).toBe('Heart cracked. 1 try left.')
    expect(heartAnnouncement(10, 5)).toBe('Heart broken. 0 tries left.')
    expect(verdictAnnouncement(choice(1), { correct: false, expected: 'a' }, heartAnnouncement(1, 5))).toBe('Not quite. The answer is a. Heart cracked. 9 tries left.')
  })
})

describe('the runner counts half-hearts', () => {
  const many = () => init(Array.from({ length: 6 }, (_, i) => choice(i + 1)))

  it('a run starts with 5 whole hearts and no mistakes', () => {
    const s = many()
    expect([s.hearts, s.maxHearts, s.mistakes]).toEqual([5, 5, 0])
  })
  it('every wrong answer takes half a heart: crack, break, crack, break ...', () => {
    let s = many()
    const seen: [number, number][] = []
    for (let i = 0; i < 10; i++) {
      s = run(s, wrong)
      seen.push([s.mistakes, s.hearts])
      if (i < 9) s = pastCard(run(s, next))
    }
    expect(seen).toEqual([[1, 5], [2, 4], [3, 4], [4, 3], [5, 3], [6, 2], [7, 2], [8, 1], [9, 1], [10, 0]])
  })
  it('the run pauses for "Out of hearts" only at the tenth mistake', () => {
    let s = many()
    for (let i = 0; i < 9; i++) s = pastCard(run(s, wrong, next))
    expect(s.phase).toBe('practice')
    s = run(s, wrong)
    expect(s.hearts).toBe(0)
    s = run(s, next)
    expect(s.phase).toBe('out-of-hearts')
  })
  it('Restart questions refills every heart (no cracks left)', () => {
    let s = many()
    for (let i = 0; i < 10; i++) s = pastCard(run(s, wrong, next))
    expect(s.phase).toBe('out-of-hearts')
    s = run(s, { type: 'RESTART_EXERCISES' })
    expect([s.hearts, s.mistakes]).toEqual([5, 0])
    expect(heartStates(s.mistakes, s.maxHearts).every((h) => h === 'full')).toBe(true)
  })
  it('speak-line misses and a hint-free right answer cost nothing; hearts off never cracks', () => {
    let s = init([speak(), choice(1)])
    s = run(s, wrong)
    expect(s.mistakes).toBe(0)
    s = init([choice(1)], { hearts: false })
    s = run(s, wrong)
    expect([s.mistakes, s.hearts]).toEqual([0, 5])
    expect(run(init([choice(1)]), right).mistakes).toBe(0)
  })
  it('the summary says how many hearts and tries are left', () => {
    let s = init([choice(1), choice(2)])
    s = run(s, wrong, next, right, next, next /* the Fix your mistakes card */, wrong, next, right, next)
    const sum = summarize(s)
    expect([sum.mistakes, sum.heartsLost, sum.heartsLeft, sum.triesLeft]).toEqual([2, 2, 4, 8])
  })
})

describe('saved runs from before hearts had two states', () => {
  const roundTrip = (s: RunState) => JSON.parse(JSON.stringify(snapshotOf(s, { recordedXp: 0, startXp: null })))

  it('N hearts left load as N whole hearts (no cracks)', () => {
    const s = run(init([choice(1), choice(2), choice(3), choice(4)]), wrong, next)
    const old = roundTrip(s)
    delete old.state.mistakes
    old.state.hearts = 3 // an old run that had lost two hearts
    const snap = parseSnapshot(old)
    expect(snap?.state.mistakes).toBe(4)
    expect(heartStates(snap!.state.mistakes, snap!.state.maxHearts)).toEqual(['broken', 'broken', 'full', 'full', 'full'])
    const back = restoreState(snap!, 10, 20)
    expect([back.hearts, back.mistakes]).toEqual([3, 4])
  })
  it('an old run with all hearts left has no mistakes; one with none left is out', () => {
    const fresh = roundTrip(init([choice(1), choice(2)]))
    delete fresh.state.mistakes
    expect(parseSnapshot(fresh)?.state.mistakes).toBe(0)
    const dead = roundTrip(init([choice(1), choice(2)]))
    delete dead.state.mistakes
    dead.state.hearts = 0
    expect(parseSnapshot(dead)?.state.mistakes).toBe(10)
  })
  it('a run saved with the new field keeps its cracks across a save', () => {
    const s = run(init([choice(1), choice(2), choice(3)]), wrong, next, wrong, next, wrong)
    const snap = parseSnapshot(roundTrip(s))
    expect([snap?.state.mistakes, snap?.state.hearts]).toEqual([3, 4])
  })
})
