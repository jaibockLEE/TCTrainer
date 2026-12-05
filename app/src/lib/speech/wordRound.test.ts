import { describe, expect, it } from 'vitest'
import { nextCombo } from '../combo'
import {
  cardsLeft, classifyHeard, comboOutcomeOf, initRound, isComeback, ratingOf, roundPerfect, roundRight, roundStep, sfxOf,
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

describe('roundStep: right / miss -> back of the stack -> comeback decides', () => {
  it('a right first try resolves the card as right; next moves on', () => {
    const { state, events } = run([heard('right')])
    expect(state).toMatchObject({ phase: 'shown', index: 0, results: ['right', null, null, null, null] })
    expect(events[0]).toEqual({ kind: 'resolved', index: 0, result: 'right', skipped: false })
    expect(roundStep(state, next).state).toMatchObject({ phase: 'asking', index: 1, pos: 1, first: null })
  })
  it('a close OR wrong first try, or a Skip, sends the card to the back: nothing decided', () => {
    for (const [a, miss] of [[heard('close'), 'close'], [heard('wrong'), 'wrong'], [skip, 'skip']] as const) {
      const { state, events } = run([a])
      expect(state).toMatchObject({ phase: 'later', first: miss, results: [null, null, null, null, null], order: [0, 1, 2, 3, 4, 0] })
      expect(state.back[0]).toBe(true)
      expect(events[0]).toEqual({ kind: 'later', index: 0, miss })
      expect(cardsLeft(state)).toBe(6)
    }
  })
  it('the card comes back after the other cards, and that attempt decides', () => {
    const { state } = run([heard('close'), next, heard('right'), next, heard('right'), next, heard('right'), next, heard('right'), next])
    expect(state).toMatchObject({ phase: 'asking', index: 0, pos: 5 })
    expect(isComeback(state)).toBe(true)
    expect(roundStep(state, heard('right')).state.results[0]).toBe('second')
    for (const a of [heard('close'), heard('wrong'), skip]) {
      const r = roundStep(state, a)
      expect(r.state.results[0]).toBe('missed')
      expect(r.event).toEqual({ kind: 'resolved', index: 0, result: 'missed', skipped: a.type === 'skip' })
    }
  })
  it('each word comes back at most once', () => {
    const tenSkips = Array.from({ length: 10 }, () => [skip, next]).flat()
    const { state } = run(tenSkips)
    expect(state.phase).toBe('summary')
    expect(state.order).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 3, 4])
    expect(state.results).toEqual(['missed', 'missed', 'missed', 'missed', 'missed'])
    expect(state.skipped).toEqual([true, true, true, true, true])
  })
  it('the last card missed comes back at once (right after its beat)', () => {
    const three = words.slice(0, 3)
    const { state } = run([heard('right'), next, heard('right'), next, heard('wrong'), next], three)
    expect(state).toMatchObject({ phase: 'asking', index: 2, pos: 3 })
    expect(isComeback(state)).toBe(true)
    const done = run([heard('right'), next, heard('right'), next, heard('wrong'), next, heard('right'), next], three).state
    expect(done.phase).toBe('summary')
    expect(done.results).toEqual(['right', 'right', 'second'])
    expect(roundPerfect(done.results)).toBe(true)
  })
  it('a skipped last card also comes back at once, and a second skip counts as missed', () => {
    const { state, events } = run([skip, next, skip, next], words.slice(0, 1))
    expect(events.map((e) => e.kind)).toEqual(['later', 'none', 'resolved', 'summary'])
    expect(state.results).toEqual(['missed'])
    expect(state.skipped).toEqual([true])
  })
  it('actions out of phase change nothing (heard while shown or later, next while asking)', () => {
    const shown = run([heard('right')]).state
    expect(roundStep(shown, heard('wrong'))).toEqual({ state: shown, event: { kind: 'none' } })
    expect(roundStep(shown, skip).state).toBe(shown)
    const later = run([heard('wrong')]).state
    expect(roundStep(later, heard('right')).state).toBe(later)
    expect(roundStep(later, skip).state).toBe(later)
    const asking = initRound(words)
    expect(roundStep(asking, next).state).toBe(asking)
  })
  it('five cards: right, near, skip, wrong, right; then the three come back: right, skip, wrong -> summary', () => {
    const { state, events } = run([
      heard('right'), next,
      heard('close'), next,
      skip, next,
      heard('wrong'), next,
      heard('right'), next,
      heard('right'), next,
      skip, next,
      heard('wrong'), next,
    ])
    expect(state.phase).toBe('summary')
    expect(state.results).toEqual(['right', 'second', 'missed', 'missed', 'right'])
    expect(state.skipped).toEqual([false, false, true, false, false])
    expect(events.at(-1)).toEqual({ kind: 'summary' })
    expect(roundRight(state.results)).toBe(3)
    expect(roundPerfect(state.results)).toBe(false)
    expect(cardsLeft(state)).toBe(0)
  })
  it('an empty round is a summary straight away', () => {
    expect(initRound([]).phase).toBe('summary')
  })
})

describe('ratings, sounds and the streak', () => {
  it('ratings: right Good, second try Hard, missed Again', () => {
    expect(['right', 'second', 'missed'].map((r) => ratingOf(r as 'right'))).toEqual(['good', 'hard', 'again'])
  })
  it('sounds: none for a card going to the back (a skip too); wrong for any missed comeback, a skip included', () => {
    expect(sfxOf({ kind: 'later', index: 0, miss: 'wrong' })).toBeNull()
    expect(sfxOf({ kind: 'later', index: 0, miss: 'skip' })).toBeNull()
    expect(sfxOf({ kind: 'resolved', index: 0, result: 'missed', skipped: true })).toBe('wrong')
    expect(sfxOf({ kind: 'resolved', index: 0, result: 'missed', skipped: false })).toBe('wrong')
    expect(sfxOf({ kind: 'resolved', index: 0, result: 'second', skipped: false })).toBe('correct')
    expect(sfxOf({ kind: 'summary' })).toBeNull()
  })
  it('a first miss or skip leaves the streak alone; a right comeback continues it; a missed or skipped comeback breaks it', () => {
    const one = words.slice(0, 1)
    const streakAfter = (actions: RoundAction[], ws = one, start = 4) =>
      run(actions, ws).events.map(comboOutcomeOf).reduce((n, o) => (o ? nextCombo(n, o).count : n), start)
    expect(streakAfter([heard('close')])).toBe(4)
    expect(streakAfter([skip])).toBe(4)
    expect(streakAfter([heard('wrong'), next, heard('right')])).toBe(5)
    expect(streakAfter([heard('close'), next, heard('wrong')])).toBe(0)
    expect(streakAfter([skip, next, skip])).toBe(0)
    expect(streakAfter([heard('right'), next, heard('right')], words)).toBe(6)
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
