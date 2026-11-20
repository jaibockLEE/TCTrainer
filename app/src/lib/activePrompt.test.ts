import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACTIVE_DAYS_NEEDED, PROMPT_WEEKDAY, SHOWN_KEY, WINDOW_DAYS, activeDaysIn, activePromptAudience, alreadyShown, isPromptDay, localDate,
  markShown, readShownOn, shouldShowActivePrompt, shownThisLaunch, writeShownOn, type ShowInput,
} from './activePrompt'

// 2026-11-20 is a Friday (local time).
const FRIDAY = new Date(2026, 10, 20, 10, 0)
const NEXT_FRIDAY = new Date(2026, 10, 27, 9, 0)
const base: ShowInput = { status: 'signed-in', activeDays: 3, now: FRIDAY, lastShownOn: null, shownThisLaunch: false, onStudyToday: true, blocked: false }

describe('the constants', () => {
  it('3 studied days of the last 7, on Fridays', () => {
    expect(ACTIVE_DAYS_NEEDED).toBe(3)
    expect(WINDOW_DAYS).toBe(7)
    expect(PROMPT_WEEKDAY).toBe(5)
  })
})

describe('activePromptAudience (who is asked for feedback)', () => {
  it('a signed-in learner who studied on 3 of the last 7 days is in the audience; 2 days is not enough', () => {
    expect(activePromptAudience({ status: 'signed-in', activeDays: 3 })).toBe('yes')
    expect(activePromptAudience({ status: 'signed-in', activeDays: 7 })).toBe('yes')
    expect(activePromptAudience({ status: 'signed-in', activeDays: 2 })).toBe('no')
    expect(activePromptAudience({ status: 'signed-in', activeDays: 0 })).toBe('no')
  })
  it('signed out or an expired session is never asked, however active', () => {
    expect(activePromptAudience({ status: 'signed-out', activeDays: 7 })).toBe('no')
    expect(activePromptAudience({ status: 'expired', activeDays: 7 })).toBe('no')
  })
  it('while the session or the day count is loading the answer is "wait" (so nothing flashes)', () => {
    expect(activePromptAudience({ status: 'loading' })).toBe('wait')
    expect(activePromptAudience({ status: 'loading', activeDays: 5 })).toBe('wait')
    expect(activePromptAudience({ status: 'signed-in' })).toBe('wait')
  })
})

describe('activeDaysIn (studied days in the window)', () => {
  it('counts today and the 6 days before', () => {
    const counted = new Set(['2026-11-14', '2026-11-17', '2026-11-20'])
    expect(activeDaysIn(counted, '2026-11-20')).toBe(3)
  })
  it('days older than 7 days (and days after today) are left out', () => {
    const counted = new Set(['2026-11-13', '2026-11-12', '2026-11-19', '2026-11-18', '2026-11-21'])
    expect(activeDaysIn(counted, '2026-11-20')).toBe(2)
  })
  it('works across a month end', () => {
    expect(activeDaysIn(new Set(['2026-11-29', '2026-11-30', '2026-12-01']), '2026-12-04')).toBe(3)
  })
})

describe('isPromptDay', () => {
  it('only Friday, local time', () => {
    expect(isPromptDay(FRIDAY)).toBe(true)
    for (let d = 14; d <= 19; d++) expect(isPromptDay(new Date(2026, 10, d, 12))).toBe(false)
    expect(isPromptDay(new Date(2026, 10, 20, 0, 0))).toBe(true)
    expect(isPromptDay(new Date(2026, 10, 20, 23, 59))).toBe(true)
  })
})

describe('alreadyShown (once a week)', () => {
  it('never shown, or a broken value: not shown', () => {
    expect(alreadyShown(null, '2026-11-20')).toBe(false)
    expect(alreadyShown(undefined, '2026-11-20')).toBe(false)
    expect(alreadyShown('', '2026-11-20')).toBe(false)
    expect(alreadyShown('garbage', '2026-11-20')).toBe(false)
  })
  it('shown today, or in the 6 days before, counts as shown', () => {
    expect(alreadyShown('2026-11-20', '2026-11-20')).toBe(true)
    expect(alreadyShown('2026-11-14', '2026-11-20')).toBe(true)
  })
  it('shown last Friday (7 days ago) does not: it may show again this Friday', () => {
    expect(alreadyShown('2026-11-13', '2026-11-20')).toBe(false)
  })
  it('a date after today (the clock was changed) counts as shown', () => {
    expect(alreadyShown('2026-11-27', '2026-11-20')).toBe(true)
  })
})

describe('shouldShowActivePrompt', () => {
  it('shows on Friday on Study (Today) for an active learner when nothing else is open', () => {
    expect(shouldShowActivePrompt(base)).toBe(true)
  })
  it('the 3-of-7 boundary: 2 days no, 3 yes', () => {
    expect(shouldShowActivePrompt({ ...base, activeDays: 2 })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, activeDays: 3 })).toBe(true)
  })
  it('any role: the audience does not depend on the account role any more', () => {
    // The input has no role at all; plain users, teachers and the owner are treated alike.
    expect(Object.keys(base)).not.toContain('role')
    expect(shouldShowActivePrompt(base)).toBe(true)
  })
  it('signed out never; while loading never (yet)', () => {
    expect(shouldShowActivePrompt({ ...base, status: 'signed-out' })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, status: 'loading' })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, activeDays: undefined })).toBe(false)
  })
  it('never on another weekday', () => {
    for (let d = 14; d <= 19; d++) expect(shouldShowActivePrompt({ ...base, now: new Date(2026, 10, d, 12) })).toBe(false)
  })
  it('shown today: not again (whatever the learner did with it)', () => {
    expect(shouldShowActivePrompt({ ...base, lastShownOn: '2026-11-20' })).toBe(false)
  })
  it('shown last Friday: shows again this Friday', () => {
    expect(shouldShowActivePrompt({ ...base, lastShownOn: '2026-11-13' })).toBe(true)
    expect(shouldShowActivePrompt({ ...base, now: NEXT_FRIDAY, lastShownOn: '2026-11-20' })).toBe(true)
  })
  it('only once per launch', () => {
    expect(shouldShowActivePrompt({ ...base, shownThisLaunch: true })).toBe(false)
  })
  it('only on the Study screen\'s Today part', () => {
    expect(shouldShowActivePrompt({ ...base, onStudyToday: false })).toBe(false)
  })
  it('never on top of another dialog (update, onboarding, a celebration) or while the page is hidden', () => {
    expect(shouldShowActivePrompt({ ...base, blocked: true })).toBe(false)
  })
})

describe('the stored date', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('reads back what was written, null when never written', () => {
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } })
    expect(readShownOn()).toBe(null)
    writeShownOn(localDate(FRIDAY))
    expect(readShownOn()).toBe('2026-11-20')
    expect(m.get(SHOWN_KEY)).toBe('2026-11-20')
    expect(SHOWN_KEY).toBe('tctrainer.activePrompt.shownOn')
  })
  it('storage that throws (private mode) reads as never shown and writing does not throw', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } })
    expect(readShownOn()).toBe(null)
    expect(() => writeShownOn('2026-11-20')).not.toThrow()
  })
})

describe('once per launch', () => {
  it('starts unshown and stays shown after markShown (until the page reloads)', () => {
    expect(shownThisLaunch()).toBe(false)
    markShown()
    expect(shownThisLaunch()).toBe(true)
  })
})
