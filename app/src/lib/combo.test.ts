import { describe, expect, it } from 'vitest'
import { COMBO_EVERY, comboOf, FIRE_START, FIRE_TIERS, fireOf, nextCombo, outcomeOfResult, type ComboOutcome } from './combo'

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

describe('fireOf (the burning progress bar)', () => {
  it('starts burning at the fifth right answer in a row (the first celebration), in yellow', () => {
    expect(FIRE_START).toBe(5)
    for (const n of [0, 1, 2, 3, 4, -4, Number.NaN]) expect(fireOf(n)).toMatchObject({ level: 0, name: null })
    expect(fireOf(5)).toMatchObject({ level: 1, name: 'yellow' })
  })
  it('changes hue yellow, orange, red, purple, blue as the streak grows, one tier per celebration', () => {
    const at = (n: number) => fireOf(n).name
    expect([5, 9, 10, 14, 15, 19, 20, 24, 25, 40, 500].map(at))
      .toEqual(['yellow', 'yellow', 'orange', 'orange', 'red', 'red', 'purple', 'purple', 'blue', 'blue', 'blue'])
    expect(FIRE_TIERS.map((t) => t.name)).toEqual(['yellow', 'orange', 'red', 'purple', 'blue'])
    // every tier starts on a celebration (a multiple of COMBO_EVERY), the first one at 5
    for (const t of FIRE_TIERS) expect(t.from % COMBO_EVERY).toBe(0)
    expect(fireOf(4.9).name).toBe(null)
    expect(fireOf(9.9).name).toBe('yellow')
  })
  it('burns harder at every tier: a faster pulse, a stronger glow, a taller flicker', () => {
    const tiers = [5, 10, 15, 20, 25].map(fireOf)
    for (let i = 1; i < tiers.length; i++) {
      expect(tiers[i].level).toBe(tiers[i - 1].level + 1)
      expect(tiers[i].pulseMs).toBeLessThan(tiers[i - 1].pulseMs)
      expect(tiers[i].glow).toBeGreaterThan(tiers[i - 1].glow)
      expect(tiers[i].flicker).toBeGreaterThan(tiers[i - 1].flicker)
    }
    expect(fireOf(0)).toEqual({ level: 0, name: null, pulseMs: 0, glow: 0, flicker: 1 })
    expect(fireOf(25).glow).toBeLessThanOrEqual(1)
  })
})
