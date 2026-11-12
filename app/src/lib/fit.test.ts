import { describe, expect, it } from 'vitest'
import { fitLevel, overflows } from './fit'

/** A stand-in element whose content height shrinks with each fit level (like the CSS --k factor does). */
function box(clientHeight: number, heights: number[]) {
  const el = { dataset: {} as Record<string, string>, clientHeight, get scrollHeight() { return heights[Number(this.dataset.fit ?? 0)] } }
  return el as unknown as HTMLElement
}

describe('fitLevel', () => {
  it('stays at full size when the content fits', () => {
    const el = box(600, [500, 430, 370, 320])
    expect(fitLevel(el, 3)).toBe(0)
    expect(el.dataset.fit).toBe('0')
  })
  it('takes the first smaller level that fits', () => {
    expect(fitLevel(box(600, [700, 640, 590, 500]), 3)).toBe(2)
  })
  it('stops at the last level when nothing fits (the area then scrolls)', () => {
    const el = box(300, [900, 800, 700, 600])
    expect(fitLevel(el, 3)).toBe(3)
    expect(overflows(el)).toBe(true)
  })
  it('allows a pixel of rounding', () => {
    expect(fitLevel(box(600, [601, 500, 500, 500]), 3)).toBe(0)
  })
})
