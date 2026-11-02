import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LANDING_KEY, markLandingShown, readLandingChoice, readShownThisSession, resetLandingForTests, shouldShowLanding, writeLandingChoice,
  type LandingInput,
} from './landing'

const base: LandingInput = {
  accountsEnabled: true, authResolved: true, signedIn: false, choice: null, online: true, hasSavedRun: false, shownThisSession: false,
}
const show = (o: Partial<LandingInput> = {}) => shouldShowLanding({ ...base, ...o })

describe('shouldShowLanding', () => {
  it('shows for a new, signed-out, online learner with accounts on', () => expect(show()).toBe(true))
  it.each([
    ['accounts off or unknown', { accountsEnabled: false }],
    ['auth not resolved yet', { authResolved: false }],
    ['signed in', { signedIn: true }],
    ['skipped before', { choice: 'skipped' as const }],
    ['signed in before', { choice: 'signed-in' as const }],
    ['offline launch', { online: false }],
    ['a saved lesson run exists', { hasSavedRun: true }],
    ['already shown this session (no storage)', { shownThisSession: true }],
  ])('hides when %s', (_n, o) => expect(show(o)).toBe(false))

  it('a waiting group invite shows it to a signed-out learner even after skipping, but never signed in, offline or with accounts off', () => {
    expect(show({ invite: true, choice: 'skipped', hasSavedRun: true, shownThisSession: true })).toBe(true)
    expect(show({ invite: true, signedIn: true })).toBe(false)
    expect(show({ invite: true, online: false })).toBe(false)
    expect(show({ invite: true, accountsEnabled: false })).toBe(false)
    expect(show({ invite: true, authResolved: false })).toBe(false)
  })
})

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
