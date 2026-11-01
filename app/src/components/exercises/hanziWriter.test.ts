import { describe, expect, it } from 'vitest'
import { mixHex } from './hanziWriter'

describe('mixHex', () => {
  it('blends two #rrggbb colours', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff')
    expect(mixHex('#102030', '#305070', 0.5)).toBe('#203850')
  })
  it('falls back to the first colour when one is not a plain hex colour', () => {
    expect(mixHex('#102030', 'rgb(1, 2, 3)', 0.5)).toBe('#102030')
    expect(mixHex('', '#ffffff', 0.5)).toBe('')
  })
})
