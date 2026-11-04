import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LANDING_KEY, markLandingShown, readLandingChoice, readShownThisSession, resetLandingForTests, writeLandingChoice,
} from './landing'

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
}
const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } }

describe('remembered choice', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetLandingForTests() })

  it('round-trips through localStorage', () => {
    const st = new FakeStorage()
    vi.stubGlobal('localStorage', st)
    expect(readLandingChoice()).toBeNull()
    writeLandingChoice('skipped')
    expect(st.m.get(LANDING_KEY)).toBe('skipped')
    expect(readLandingChoice()).toBe('skipped')
  })
  it('ignores junk values', () => {
    const st = new FakeStorage(); st.m.set(LANDING_KEY, 'maybe')
    vi.stubGlobal('localStorage', st)
    expect(readLandingChoice()).toBeNull()
  })
  it('keeps the choice in memory when storage throws, and shows at most once per session', () => {
    vi.stubGlobal('localStorage', broken)
    expect(readShownThisSession()).toBe(false)
    markLandingShown()
    expect(readShownThisSession()).toBe(true)
    expect(() => writeLandingChoice('skipped')).not.toThrow()
    expect(readLandingChoice()).toBe('skipped') // storage throws on read, so the in-memory copy answers
  })
  it('does not use the session flag when storage works (the saved choice decides)', () => {
    vi.stubGlobal('localStorage', new FakeStorage())
    markLandingShown()
    expect(readShownThisSession()).toBe(false)
  })
})
