import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  INTRO_KEY, introStepCount, isExistingUser, readIntroDone, resetIntroForTests, shouldShowIntro, writeIntroDone, type IntroInput,
} from './intro'

const base: IntroInput = {
  accountsEnabled: true, authResolved: true, signedIn: false, landingChoice: null, introDone: false,
  hasSavedRun: false, hasProgress: false, online: true, invite: false, shownThisSession: false,
}
const show = (o: Partial<IntroInput> = {}) => shouldShowIntro({ ...base, ...o })

describe('shouldShowIntro: a new visitor', () => {
  it('sees it with accounts on and online', () => expect(show()).toBe(true))
  it('sees it with accounts off (steps 1 and 2 need nothing from the server)', () => expect(show({ accountsEnabled: false })).toBe(true))
  it('sees it offline', () => expect(show({ online: false })).toBe(true))
  it('sees it with accounts off and offline', () => expect(show({ accountsEnabled: false, online: false })).toBe(true))
  it('decides nothing until the account state is known', () => expect(show({ authResolved: false })).toBe(false))
})

describe('shouldShowIntro: an existing user never sees it', () => {
  it.each([
    ['the landing choice is "skipped"', { landingChoice: 'skipped' }],
    ['the landing choice is "signed-in"', { landingChoice: 'signed-in' }],
    ['signed in (or the session expired)', { signedIn: true }],
    ['a saved lesson run exists', { hasSavedRun: true }],
    ['there is study data on the device', { hasProgress: true }],
    ['the intro was already seen or skipped', { introDone: true }],
    ['already shown this session (no storage)', { shownThisSession: true }],
  ])('hides when %s', (_n, o) => expect(show(o)).toBe(false))

  it('also with accounts off or offline', () => {
    expect(show({ hasProgress: true, accountsEnabled: false })).toBe(false)
    expect(show({ landingChoice: 'skipped', online: false })).toBe(false)
    expect(show({ hasSavedRun: true, accountsEnabled: false, online: false })).toBe(false)
  })
})

describe('isExistingUser', () => {
  const none = { signedIn: false, landingChoice: null, hasSavedRun: false, hasProgress: false }
  it('is false for a blank device', () => expect(isExistingUser(none)).toBe(false))
  it('is true for any one of: signed in, landing choice, saved run, progress', () => {
    expect(isExistingUser({ ...none, signedIn: true })).toBe(true)
    expect(isExistingUser({ ...none, landingChoice: 'skipped' })).toBe(true)
    expect(isExistingUser({ ...none, hasSavedRun: true })).toBe(true)
    expect(isExistingUser({ ...none, hasProgress: true })).toBe(true)
  })
})

describe('shouldShowIntro: a waiting group invite', () => {
  it('shows the short invite screen to a signed-out, online learner on a server with accounts on', () => expect(show({ invite: true })).toBe(true))
  it('shows it even to someone who skipped, has progress or a saved run, or has seen the intro', () => {
    expect(show({ invite: true, landingChoice: 'skipped', hasProgress: true, hasSavedRun: true, introDone: true, shownThisSession: true })).toBe(true)
  })
  it('never shows it to a signed-in learner (they get the Friends join card)', () => expect(show({ invite: true, signedIn: true })).toBe(false))
  it('does not show it offline or with accounts off (joining needs an account): the app opens with its notice', () => {
    expect(show({ invite: true, online: false })).toBe(false)
    expect(show({ invite: true, accountsEnabled: false })).toBe(false)
  })
  it('waits for the account state', () => expect(show({ invite: true, authResolved: false })).toBe(false))
})

describe('introStepCount', () => {
  it('drops the account step when accounts are off', () => {
    expect(introStepCount(true)).toBe(3)
    expect(introStepCount(false)).toBe(2)
  })
})

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
}
const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } }

describe('remembered intro flag', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetIntroForTests() })

  it('is unset on a blank device and round-trips as {"v":1,"at":ms}', () => {
    const st = new FakeStorage()
    vi.stubGlobal('localStorage', st)
    expect(readIntroDone()).toBe(false)
    writeIntroDone(1234)
    expect(JSON.parse(st.m.get(INTRO_KEY)!)).toEqual({ v: 1, at: 1234 })
    expect(readIntroDone()).toBe(true)
  })
  it('ignores junk values', () => {
    for (const junk of ['yes', '{}', '[]', 'null', '{"v":"1"}']) {
      const st = new FakeStorage(); st.m.set(INTRO_KEY, junk)
      vi.stubGlobal('localStorage', st)
      expect(readIntroDone()).toBe(false)
    }
  })
  it('keeps the flag in memory when storage throws', () => {
    vi.stubGlobal('localStorage', broken)
    expect(readIntroDone()).toBe(false)
    expect(() => writeIntroDone()).not.toThrow()
    expect(readIntroDone()).toBe(true)
  })
})
