import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ENDOWED_FRACTION, claimLevelUpCard, countUpValue, levelUpText, runXpModel, resetLevelUpCard, startCountUp, xpBarModel, type LevelLike } from './xpView'

const lv = (o: Partial<LevelLike> = {}): LevelLike => ({ level: 7, tier: 'Sprout', into: 30, span: 120, toNext: 90, atMax: false, ...o })

describe('xpBarModel', () => {
  it('shows level, tier and XP to the next level', () => {
    const m = xpBarModel(1500, lv())
    expect(m.heading).toBe('Level 7 · Sprout')
    expect(m.detail).toBe('90 XP to level 8')
    expect(m.fraction).toBeCloseTo(0.25)
    expect([m.now, m.max]).toEqual([30, 120])
    expect(m.valueText).toContain('90 XP to level 8')
  })
  it('gives a new account a visible head start without lying about the numbers', () => {
    const m = xpBarModel(0, lv({ level: 0, tier: 'Seedling', into: 0, span: 100, toNext: 100 }))
    expect(m.fraction).toBe(ENDOWED_FRACTION)
    expect(m.now).toBe(0)
    expect(m.detail).toContain('first level is 100 XP')
  })
  it('does not add a head start once there is XP', () => {
    expect(xpBarModel(40, lv({ level: 0, into: 40, span: 100, toNext: 60 })).fraction).toBeCloseTo(0.4)
  })
  it('shows total XP at the top level', () => {
    const m = xpBarModel(900000, lv({ level: 60, atMax: true, into: 0, span: 0, toNext: 0 }))
    expect(m.detail).toBe('900000 XP total')
    expect(m.fraction).toBe(1)
  })
  it('never carries pressure copy', () => {
    const all = JSON.stringify([xpBarModel(0, lv()), xpBarModel(5, lv()), levelUpText(lv(), lv({ level: 8, tier: 'Bamboo' }))])
    expect(all).not.toMatch(/lose|lost|streak|expire|hurry|left today|ends/i)
  })
})

describe('level 0', () => {
  it('reads Getting started rather than Level 0', () => {
    const m = xpBarModel(40, lv({ level: 0, tier: 'Seedling', into: 40, span: 100, toNext: 60 }))
    expect(m.heading).toBe('Getting started · Seedling')
    expect(m.detail).toBe('60 XP to level 1')
  })
})

describe('run and level-up helpers', () => {
  it('flags a level-up only when the level rose', () => {
    expect(runXpModel(100, 250, lv({ level: 1 }), lv({ level: 2 })).leveledUp).toBe(true)
    expect(runXpModel(100, 250, lv({ level: 2 }), lv({ level: 2 })).leveledUp).toBe(false)
    expect(runXpModel(100, 100, lv(), lv()).gained).toBe(0)
  })
  it('is warmer when the tier changes', () => {
    const same = levelUpText(lv({ level: 5, tier: 'Seedling' }), lv({ level: 6, tier: 'Seedling' }))
    const up = levelUpText(lv({ level: 7, tier: 'Seedling' }), lv({ level: 8, tier: 'Sprout' }))
    expect(same.body).toMatch(/level 6/)
    expect(up.body).toMatch(/Sprout/)
    expect(up.title).toBe('Level 8 · Sprout')
  })
})

describe('count-up', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('eases between the endpoints', () => {
    expect(countUpValue(0, 100, 0)).toBe(0)
    expect(countUpValue(0, 100, 1)).toBe(100)
    expect(countUpValue(0, 100, 0.5)).toBeGreaterThan(50)
  })
  it('snaps straight to the final value under reduced motion', () => {
    const seen: number[] = []
    startCountUp(0, 150, (n) => seen.push(n), { reduced: true })
    expect(seen).toEqual([150])
    vi.advanceTimersByTime(2000)
    expect(seen).toEqual([150])
  })
  it('counts up over time and lands on the target', () => {
    const seen: number[] = []
    startCountUp(0, 150, (n) => seen.push(n), { duration: 600 })
    expect(seen[0]).toBe(0)
    vi.advanceTimersByTime(300)
    expect(seen.at(-1)!).toBeGreaterThan(0)
    expect(seen.at(-1)!).toBeLessThan(150)
    vi.advanceTimersByTime(1000)
    expect(seen.at(-1)).toBe(150)
  })
  it('can be cancelled', () => {
    const seen: number[] = []
    const stop = startCountUp(0, 150, (n) => seen.push(n), { duration: 600 })
    stop()
    const n = seen.length
    vi.advanceTimersByTime(1000)
    expect(seen.length).toBe(n)
  })
})

describe('level-up card', () => {
  it('is claimed once per session', () => {
    resetLevelUpCard()
    expect(claimLevelUpCard()).toBe(true)
    expect(claimLevelUpCard()).toBe(false)
    resetLevelUpCard()
  })
})
