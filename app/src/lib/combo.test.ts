import { describe, expect, it } from 'vitest'
import { COMBO_EVERY, comboOf, nextCombo, outcomeOfResult, type ComboOutcome } from './combo'

const play = (outcomes: ComboOutcome[]) => {
  let count = 0
  const celebrated: number[] = []
  for (const o of outcomes) {
    const r = nextCombo(count, o)
    count = r.count
    if (r.celebrate) celebrated.push(count)
  }
  return { count, celebrated }
}
const R = (n: number): ComboOutcome[] => Array.from({ length: n }, () => 'right')

describe('nextCombo', () => {
  it('celebrates every fifth right answer in a row', () => {
    expect(COMBO_EVERY).toBe(5)
    expect(play(R(4))).toEqual({ count: 4, celebrated: [] })
    expect(play(R(5))).toEqual({ count: 5, celebrated: [5] })
    expect(play(R(16))).toEqual({ count: 16, celebrated: [5, 10, 15] })
  })
  it('a wrong answer starts again from zero', () => {
    expect(play([...R(4), 'wrong', ...R(4)])).toEqual({ count: 4, celebrated: [] })
    expect(play([...R(5), 'wrong', ...R(5)])).toEqual({ count: 5, celebrated: [5, 5] })
    expect(nextCombo(9, 'wrong')).toEqual({ count: 0, celebrate: false })
  })
  it('a neutral answer (nearly right first try, partial credit) neither counts nor breaks the streak', () => {
    expect(play([...R(3), 'neutral', 'neutral', ...R(2)])).toEqual({ count: 5, celebrated: [5] })
    expect(nextCombo(5, 'neutral')).toEqual({ count: 5, celebrate: false })
  })
  it('is robust to a bad count', () => {
    expect(nextCombo(-3, 'right')).toEqual({ count: 1, celebrate: false })
    expect(nextCombo(Number.NaN, 'right')).toEqual({ count: 1, celebrate: false })
    expect(nextCombo(4.7, 'right')).toEqual({ count: 5, celebrate: true })
  })
})

describe('comboOf (guided lesson results)', () => {
  it('counts the right answers since the last wrong one; partial credit is neutral', () => {
    expect(comboOf([])).toBe(0)
    expect(comboOf([{ correct: true }, { correct: false }, { correct: true }, { correct: true }])).toBe(2)
    expect(comboOf([{ correct: true }, { correct: false, partial: true }, { correct: true }])).toBe(2)
    expect(outcomeOfResult({ correct: false })).toBe('wrong')
    expect(outcomeOfResult({ correct: false, partial: true })).toBe('neutral')
    expect(outcomeOfResult({ correct: true })).toBe('right')
  })
})
