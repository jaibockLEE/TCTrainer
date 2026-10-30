import { describe, expect, it } from 'vitest'
import { MAX_LEVEL, TIERS, levelFor, xpForLevel } from './levels'

describe('xpForLevel', () => {
  it('is 100*n^1.5 rounded to the nearest 5', () => {
    expect([0, 1, 2, 3, 5, 10, 15, 20, 30, 40, 50].map(xpForLevel)).toEqual([0, 100, 285, 520, 1120, 3160, 5810, 8945, 16430, 25300, 35355])
    expect(xpForLevel(8)).toBe(2265)
    expect(xpForLevel(60)).toBe(46475)
  })
  it('is strictly increasing and clamps out-of-range input', () => {
    for (let n = 1; n <= MAX_LEVEL; n++) expect(xpForLevel(n)).toBeGreaterThan(xpForLevel(n - 1))
    expect(xpForLevel(-3)).toBe(0)
    expect(xpForLevel(99)).toBe(xpForLevel(MAX_LEVEL))
    expect(xpForLevel(NaN)).toBe(0)
  })
})

describe('levelFor', () => {
  it('starts at level 0 in the first tier', () => {
    expect(levelFor(0)).toMatchObject({ level: 0, tier: 'Seedling', tierIndex: 0, into: 0, span: 100, toNext: 100, atMax: false })
  })
  it('crosses a level exactly at its threshold', () => {
    expect(levelFor(99)).toMatchObject({ level: 0, into: 99, toNext: 1 })
    expect(levelFor(100)).toMatchObject({ level: 1, into: 0, span: 185, toNext: 185 })
    expect(levelFor(284)).toMatchObject({ level: 1, into: 184, toNext: 1 })
    expect(levelFor(285)).toMatchObject({ level: 2, into: 0 })
  })
  it('changes tier at the tier levels', () => {
    const at = (n: number) => levelFor(xpForLevel(n))
    expect(at(7).tier).toBe('Seedling')
    expect(at(8)).toMatchObject({ tier: 'Sprout', tierIndex: 1 })
    expect(at(15).tier).toBe('Sprout')
    expect(at(16).tier).toBe('Bamboo')
    expect(at(26).tier).toBe('Pine')
    expect(at(39).tier).toBe('Pine')
    expect(at(40)).toMatchObject({ tier: 'Plum blossom', tierIndex: 4 })
    expect(TIERS.map((t) => t.level)).toEqual([1, 8, 16, 26, 40])
  })
  it('stops at the maximum level and keeps counting total XP', () => {
    const max = xpForLevel(MAX_LEVEL)
    expect(levelFor(max - 1)).toMatchObject({ level: MAX_LEVEL - 1, atMax: false, toNext: 1 })
    const info = levelFor(max)
    expect(info).toMatchObject({ level: MAX_LEVEL, atMax: true, toNext: 0, into: info.span, xp: max })
    expect(levelFor(max + 100000)).toMatchObject({ level: MAX_LEVEL, atMax: true, xp: max + 100000 })
  })
  it('treats bad input as 0', () => {
    for (const bad of [-5, NaN, Infinity * -1]) expect(levelFor(bad)).toMatchObject({ level: 0, xp: 0 })
  })
  it('into + toNext always equals span', () => {
    for (let xp = 0; xp < 47000; xp += 137) {
      const l = levelFor(xp)
      if (!l.atMax) expect(l.into + l.toNext).toBe(l.span)
    }
  })
})
