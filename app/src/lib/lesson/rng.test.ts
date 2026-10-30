import { describe, expect, it } from 'vitest'
import { hashSeed, mulberry32, shuffle } from './rng'

describe('mulberry32', () => {
  it('repeats for the same seed and differs across seeds', () => {
    const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43)
    const xs = Array.from({ length: 5 }, () => a())
    expect(Array.from({ length: 5 }, () => b())).toEqual(xs)
    expect(Array.from({ length: 5 }, () => c())).not.toEqual(xs)
  })
  it('stays in [0, 1)', () => {
    const r = mulberry32(7)
    for (let i = 0; i < 1000; i++) {
      const x = r()
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThan(1)
    }
  })
})

describe('hashSeed', () => {
  it('is stable and sensitive to every part', () => {
    expect(hashSeed('4-5', '2026-10-29', 1)).toBe(hashSeed('4-5', '2026-10-29', 1))
    expect(hashSeed('4-5', '2026-10-29', 1)).not.toBe(hashSeed('4-5', '2026-10-29', 2))
    expect(hashSeed('ab', 'c')).not.toBe(hashSeed('a', 'bc'))
    expect(Number.isInteger(hashSeed('x'))).toBe(true)
  })
})

describe('shuffle', () => {
  it('keeps the elements, leaves the input alone, and is deterministic', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8]
    const out = shuffle(mulberry32(1), xs)
    expect(xs).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect([...out].sort((a, b) => a - b)).toEqual(xs)
    expect(shuffle(mulberry32(1), xs)).toEqual(out)
  })
  it('handles empty and single lists', () => {
    expect(shuffle(mulberry32(1), [])).toEqual([])
    expect(shuffle(mulberry32(1), ['a'])).toEqual(['a'])
  })
})
