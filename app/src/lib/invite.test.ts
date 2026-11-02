import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureInvite, clearPendingInvite, INVITE_KEY, INVITE_MAX_AGE_MS, inviteLink, parseInviteHash, readPendingInvite, resetInviteForTests,
  savePendingInvite, validInviteCode,
} from './invite'

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}
const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }

let local: FakeStorage
let session: FakeStorage
beforeEach(() => {
  local = new FakeStorage(); session = new FakeStorage()
  vi.stubGlobal('localStorage', local)
  vi.stubGlobal('sessionStorage', session)
  resetInviteForTests()
})
afterEach(() => { vi.unstubAllGlobals() })

const fakePage = (hash: string) => {
  const replaced: string[] = []
  const loc = { hash, pathname: '/app/', search: '?x=1' } as unknown as Location
  const hist = { state: null, replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url) } } as unknown as History
  return { loc, hist, replaced }
}

describe('validInviteCode', () => {
  it('accepts a real code in any case, with spaces or dashes', () => {
    expect(validInviteCode('ABCD2345')).toBe('ABCD2345')
    expect(validInviteCode('abcd 2345')).toBe('ABCD2345')
    expect(validInviteCode('ABCD-2345')).toBe('ABCD2345')
  })
  it('rejects the wrong length, ambiguous letters, symbols and non-strings', () => {
    for (const bad of ['', 'ABCD234', 'ABCD23456', 'ABCD234O', 'ABCD2341', 'ABCD234I', 'ABCD<345', 'AB CD2 3 4 5 6 7 8 9', 'x'.repeat(500), null, undefined, 12345678]) {
      expect(validInviteCode(bad)).toBeNull()
    }
  })
})

describe('parseInviteHash', () => {
  it('reads #join=CODE', () => {
    expect(parseInviteHash('#join=ABCD2345')).toEqual({ kind: 'code', code: 'ABCD2345' })
    expect(parseInviteHash('join=abcd2345')).toEqual({ kind: 'code', code: 'ABCD2345' })
    expect(parseInviteHash('#a=1&join=ABCD2345&b=2')).toEqual({ kind: 'code', code: 'ABCD2345' })
    expect(parseInviteHash('#join=ABCD%202345')).toEqual({ kind: 'code', code: 'ABCD2345' })
  })
  it('treats unrelated fragments as not ours', () => {
    expect(parseInviteHash('')).toEqual({ kind: 'none' })
    expect(parseInviteHash('#')).toEqual({ kind: 'none' })
    expect(parseInviteHash('#section-2')).toEqual({ kind: 'none' })
    expect(parseInviteHash('#joined=ABCD2345')).toEqual({ kind: 'none' })
  })
  it('flags garbage after join= without throwing', () => {
    for (const h of ['#join=', '#join=nope', '#join=%E0%A4%A', '#join=<script>alert(1)</script>', '#join=ABCD2345XYZ', '#join=../../etc']) {
      expect(parseInviteHash(h)).toEqual({ kind: 'garbage' })
    }
  })
})

describe('inviteLink', () => {
  it('is built from the given origin, carrying only the code in the fragment', () => {
    expect(inviteLink('https://tctrainer.jaibock.workers.dev', 'ABCD2345')).toBe('https://tctrainer.jaibock.workers.dev/#join=ABCD2345')
    expect(inviteLink('https://tctrainer.app/', 'ABCD2345')).toBe('https://tctrainer.app/#join=ABCD2345')
  })
})

describe('captureInvite', () => {
  it('stores a valid code and removes the fragment from the address bar', () => {
    const p = fakePage('#join=abcd2345')
    expect(captureInvite(p.loc, p.hist, 1000).kind).toBe('code')
    expect(p.replaced).toEqual(['/app/?x=1'])
    expect(readPendingInvite(1000)).toBe('ABCD2345')
    expect(local.m.get(INVITE_KEY)).toContain('ABCD2345')
  })
  it('ignores garbage but still cleans the address bar', () => {
    const p = fakePage('#join=<b>x</b>')
    expect(captureInvite(p.loc, p.hist, 1000).kind).toBe('garbage')
    expect(p.replaced).toEqual(['/app/?x=1'])
    expect(readPendingInvite(1000)).toBeNull()
  })
  it('leaves other fragments alone', () => {
    const p = fakePage('#top')
    captureInvite(p.loc, p.hist)
    expect(p.replaced).toEqual([])
  })
  it('a garbage link does not wipe an earlier valid invite', () => {
    savePendingInvite('ABCD2345', 1000)
    const p = fakePage('#join=zzz')
    captureInvite(p.loc, p.hist, 2000)
    expect(readPendingInvite(2000)).toBe('ABCD2345')
  })
  it('survives a history API that throws', () => {
    const loc = { hash: '#join=ABCD2345', pathname: '/', search: '' } as unknown as Location
    const hist = { state: null, replaceState() { throw new Error('nope') } } as unknown as History
    expect(() => captureInvite(loc, hist, 1000)).not.toThrow()
    expect(readPendingInvite(1000)).toBe('ABCD2345')
  })
})

describe('pending invite storage', () => {
  it('is cleared on demand from every store', () => {
    savePendingInvite('ABCD2345', 1000)
    clearPendingInvite()
    expect(readPendingInvite(1000)).toBeNull()
    expect(local.m.size + session.m.size).toBe(0)
  })
  it('expires after a week', () => {
    savePendingInvite('ABCD2345', 1000)
    expect(readPendingInvite(1000 + INVITE_MAX_AGE_MS - 1)).toBe('ABCD2345')
    expect(readPendingInvite(1000 + INVITE_MAX_AGE_MS + 1)).toBeNull()
  })
  it('falls back to sessionStorage, then memory, when storage throws', () => {
    vi.stubGlobal('localStorage', broken)
    savePendingInvite('ABCD2345', 1000)
    expect(readPendingInvite(1000)).toBe('ABCD2345')
    vi.stubGlobal('sessionStorage', broken)
    savePendingInvite('WXYZ2345', 1000)
    expect(readPendingInvite(1000)).toBe('WXYZ2345')
    expect(() => clearPendingInvite()).not.toThrow()
    expect(readPendingInvite(1000)).toBeNull()
  })
  it('ignores a corrupted or tampered stored value', () => {
    local.setItem(INVITE_KEY, '{not json')
    expect(readPendingInvite()).toBeNull()
    local.setItem(INVITE_KEY, JSON.stringify({ code: '<script>', at: Date.now() }))
    expect(readPendingInvite()).toBeNull()
  })
  it('refuses to save an invalid code', () => {
    savePendingInvite('nope')
    expect(readPendingInvite()).toBeNull()
  })
})
