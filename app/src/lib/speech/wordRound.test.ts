import { describe, expect, it } from 'vitest'
import { nextCombo } from '../combo'
import {
  classifyHeard, comboOutcomeOf, initRound, ratingOf, roundPerfect, roundRight, roundStep, sfxOf,
  type RoundAction, type RoundEvent, type RoundState, type RoundWord,
} from './wordRound'

const W = (hanzi: string, english: string): RoundWord => ({ wordId: hanzi, hanzi, pinyin: '', english })
const words = [W('老師', 'teacher'), W('學生', 'student'), W('謝謝', 'thank you'), W('茶', 'tea'), W('名字', 'name')]

/** Runs actions from a fresh round, returning the final state and every event. */
function run(actions: RoundAction[], ws = words): { state: RoundState; events: RoundEvent[] } {
  let state = initRound(ws)
  const events: RoundEvent[] = []
  for (const a of actions) {
    const r = roundStep(state, a)
    state = r.state
    events.push(r.event)
  }
  return { state, events }
}

const heard = (h: 'right' | 'close' | 'wrong'): RoundAction => ({ type: 'heard', heard: h })
const next: RoundAction = { type: 'next' }
const skip: RoundAction = { type: 'skip' }

describe('roundStep: right / near -> retry / skip / summary', () => {
  it('a right first try resolves the card as right; next moves on', () => {
    const { state, events } = run([heard('right')])
    expect(state).toMatchObject({ phase: 'shown', index: 0, results: ['right', null, null, null, null] })
    expect(events[0]).toEqual({ kind: 'resolved', index: 0, result: 'right', skipped: false })
    expect(roundStep(state, next).state).toMatchObject({ phase: 'asking', index: 1, first: null })
  })
  it('a close OR wrong first try asks once more (soft retry, nothing resolved)', () => {
    for (const h of ['close', 'wrong'] as const) {
      const { state, events } = run([heard(h)])
      expect(state).toMatchObject({ phase: 'retry', first: h, results: [null, null, null, null, null] })
      expect(events[0]).toEqual({ kind: 'retry', heard: h })
    }
  })
  it('second try: right counts as a second-try right, close or wrong as missed', () => {
    expect(run([heard('close'), heard('right')]).state.results[0]).toBe('second')
    expect(run([heard('wrong'), heard('right')]).state.results[0]).toBe('second')
    expect(run([heard('close'), heard('close')]).state.results[0]).toBe('missed')
    expect(run([heard('wrong'), heard('wrong')]).state.results[0]).toBe('missed')
  })
  it('skip counts as missed at once, from the first or the second try', () => {
    const a = run([skip])
    expect(a.state.results[0]).toBe('missed')
    expect(a.state.skipped[0]).toBe(true)
    expect(a.events[0]).toEqual({ kind: 'resolved', index: 0, result: 'missed', skipped: true })
    expect(run([heard('wrong'), skip]).state.results[0]).toBe('missed')
  })
  it('actions out of phase change nothing (heard while shown, next while asking)', () => {
    const shown = run([heard('right')]).state
    expect(roundStep(shown, heard('wrong'))).toEqual({ state: shown, event: { kind: 'none' } })
    expect(roundStep(shown, skip).state).toBe(shown)
    const asking = initRound(words)
    expect(roundStep(asking, next).state).toBe(asking)
  })
  it('five cards: right, near -> retry right, skip, wrong -> wrong, right -> summary', () => {
    const { state, events } = run([
      heard('right'), next,
      heard('close'), heard('right'), next,
      skip, next,
      heard('wrong'), heard('close'), next,
      heard('right'), next,
    ])
    expect(state.phase).toBe('summary')
    expect(state.results).toEqual(['right', 'second', 'missed', 'missed', 'right'])
    expect(state.skipped).toEqual([false, false, true, false, false])
    expect(events.at(-1)).toEqual({ kind: 'summary' })
    expect(roundRight(state.results)).toBe(3)
    expect(roundPerfect(state.results)).toBe(false)
  })
  it('an empty round is a summary straight away', () => {
    expect(initRound([]).phase).toBe('summary')
  })
})

describe('ratings, sounds and the streak', () => {
  it('ratings: right Good, second try Hard, missed Again', () => {
    expect(['right', 'second', 'missed'].map((r) => ratingOf(r as 'right'))).toEqual(['good', 'hard', 'again'])
  })
  it('sounds: none for the retry prompt or a skip, wrong only for a missed second try', () => {
    expect(sfxOf({ kind: 'retry', heard: 'wrong' })).toBeNull()
    expect(sfxOf({ kind: 'resolved', index: 0, result: 'missed', skipped: true })).toBeNull()
    expect(sfxOf({ kind: 'resolved', index: 0, result: 'missed', skipped: false })).toBe('wrong')
    expect(sfxOf({ kind: 'resolved', index: 0, result: 'second', skipped: false })).toBe('correct')
    expect(sfxOf({ kind: 'summary' })).toBeNull()
  })
  it('a first miss does not break the streak; a right second try continues it; a wrong second try breaks it', () => {
    const streakAfter = (actions: RoundAction[], start = 4) =>
      run(actions).events.map(comboOutcomeOf).reduce((n, o) => (o ? nextCombo(n, o).count : n), start)
    expect(streakAfter([heard('close')])).toBe(4)
    expect(streakAfter([heard('wrong'), heard('right')])).toBe(5)
    expect(streakAfter([heard('close'), heard('wrong')])).toBe(0)
    expect(streakAfter([skip])).toBe(4)
    expect(streakAfter([heard('right'), next, heard('right')])).toBe(6)
  })
  it('perfect round: no word missed, second tries included', () => {
    expect(roundPerfect(['right', 'second', 'right'])).toBe(true)
    expect(roundPerfect(['right', 'missed'])).toBe(false)
    expect(roundPerfect(['right', null])).toBe(false)
    expect(roundPerfect([])).toBe(false)
  })
})

describe('classifyHeard', () => {
  const s = (t: string) => [{ alternatives: [t], final: true }]
  it('right: every character, homophones and Simplified forms included', () => {
    expect(classifyHeard('老師', s('老师'))).toBe('right')
    expect(classifyHeard('在', s('再'))).toBe('right')
  })
  it('close: a sound-alike (another tone) or most of a long word', () => {
    expect(classifyHeard('四', s('事'))).toBe('close')
  })
  it('wrong: another word; null: nothing Chinese heard yet', () => {
    expect(classifyHeard('老師', s('學生'))).toBe('wrong')
    expect(classifyHeard('老師', [])).toBeNull()
    expect(classifyHeard('老師', s('hello'))).toBeNull()
  })
})
