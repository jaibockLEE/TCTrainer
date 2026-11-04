import { describe, expect, it, vi } from 'vitest'
import {
  COMPACT_DISMISS_KEY, compactDismissActive, compactText, OLD_HOST, readCompactDismissedAt, rememberCompactDismissed, shouldShowMoveNotice, syncHealthy, variantFor,
} from './moveNotice'

describe('syncHealthy and variantFor', () => {
  it('only an idle or running sync is healthy', () => {
    for (const s of ['idle', 'syncing'] as const) expect(syncHealthy(s)).toBe(true)
    for (const s of ['off', 'offline', 'paused', 'error', 'update-needed', 'signed-out-needed'] as const) expect(syncHealthy(s)).toBe(false)
    expect(syncHealthy(undefined)).toBe(false)
    expect(syncHealthy(null)).toBe(false)
  })
  it('compact only for signed-in with healthy sync', () => {
    expect(variantFor({ authStatus: 'signed-in', syncState: 'idle' })).toBe('compact')
    expect(variantFor({ authStatus: 'signed-in', syncState: 'syncing' })).toBe('compact')
  })
  it.each(['off', 'offline', 'paused', 'error', 'update-needed', 'signed-out-needed'] as const)('signed in but sync %s: full notice', (syncState) => {
    expect(variantFor({ authStatus: 'signed-in', syncState })).toBe('full')
  })
  it.each(['signed-out', 'loading', 'expired'] as const)('auth %s: full notice even with healthy sync', (authStatus) => {
    expect(variantFor({ authStatus, syncState: 'idle' })).toBe('full')
  })
  it('unknown auth or sync: full', () => {
    expect(variantFor({ authStatus: undefined, syncState: 'idle' })).toBe('full')
    expect(variantFor({ authStatus: 'signed-in', syncState: undefined })).toBe('full')
  })
})

describe('compact dismissal and visibility', () => {
  const T = Date.UTC(2026, 10, 5)
  const DAY = 86_400_000
  it('hidden for 7 days, then back; a future timestamp never hides it', () => {
    expect(compactDismissActive(null, T)).toBe(false)
    expect(compactDismissActive(T, T + 7 * DAY - 1)).toBe(true)
    expect(compactDismissActive(T, T + 7 * DAY)).toBe(false)
    expect(compactDismissActive(T + 1000, T)).toBe(false)
    expect(compactDismissActive(Number.NaN, T)).toBe(false)
  })
  it('compact is governed by its own dismissal, full by the session one', () => {
    const base = { hostname: OLD_HOST, now: T }
    expect(shouldShowMoveNotice({ ...base, dismissed: true, variant: 'compact', compactDismissedAt: null })).toBe(true)
    expect(shouldShowMoveNotice({ ...base, dismissed: false, variant: 'compact', compactDismissedAt: T - 1000 })).toBe(false)
    expect(shouldShowMoveNotice({ ...base, dismissed: false, variant: 'full', compactDismissedAt: T - 1000 })).toBe(true)
    expect(shouldShowMoveNotice({ ...base, dismissed: true, variant: 'full' })).toBe(false)
    expect(shouldShowMoveNotice({ hostname: 'tctrainer.app', dismissed: false, variant: 'compact', now: T })).toBe(false)
  })
})

describe('compactText', () => {
  it('says "is moving ... on 4 January 2027" before and "has moved" after', () => {
    expect(compactText(Date.UTC(2026, 10, 5))).toBe('TC Trainer is moving to tctrainer.app on 4 January 2027. Sign in there with the same email and your progress follows you.')
    expect(compactText(Date.UTC(2027, 0, 4))).toBe('TC Trainer has moved to tctrainer.app. Sign in there with the same email and your progress follows you.')
  })
})

describe('compact dismissal storage', () => {
  it('round-trips through localStorage and survives it being blocked', () => {
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v) } })
    expect(readCompactDismissedAt()).toBeNull()
    rememberCompactDismissed(1234)
    expect(readCompactDismissedAt()).toBe(1234)
    mem.set(COMPACT_DISMISS_KEY, 'junk')
    expect(readCompactDismissedAt()).toBeNull()
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    expect(readCompactDismissedAt()).toBeNull()
    expect(() => rememberCompactDismissed(1)).not.toThrow()
    vi.unstubAllGlobals()
  })
})
