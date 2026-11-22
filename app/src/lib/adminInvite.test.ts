import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_INVITE_KEY, ADMIN_INVITE_MAX_AGE_MS, captureAdminInvite, clearPendingAdminInvite, mapInviteFailure, parseAdminInviteHash, readPendingAdminInvite,
  resetAdminInviteForTests, savePendingAdminInvite, validAdminToken,
} from './adminInvite'
import { parseInviteHash } from './invite'

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}
const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }

const TOKEN = 'Ab-_0123456789abcdefghijklmnopqrstuvwxyzABC' // 43 base64url characters
let session: FakeStorage
let local: FakeStorage
beforeEach(() => {
  session = new FakeStorage(); local = new FakeStorage()
  vi.stubGlobal('sessionStorage', session)
  vi.stubGlobal('localStorage', local)
  resetAdminInviteForTests()
})
afterEach(() => { vi.unstubAllGlobals() })

const fakePage = (hash: string) => {
  const replaced: string[] = []
  const loc = { hash, pathname: '/', search: '?x=1' } as unknown as Location
  const hist = { state: null, replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url) } } as unknown as History
  return { loc, hist, replaced }
}

describe('validAdminToken', () => {
  it('accepts exactly 43 base64url characters', () => {
    expect(TOKEN).toHaveLength(43)
    expect(validAdminToken(TOKEN)).toBe(TOKEN)
  })
  it('rejects anything else', () => {
    for (const bad of ['', TOKEN.slice(1), TOKEN + 'A', TOKEN.slice(1) + '=', TOKEN.slice(1) + '+', TOKEN.slice(1) + '/', null, undefined, 42, '<script>alert(1)</script>']) {
      expect(validAdminToken(bad)).toBeNull()
    }
  })
})

describe('parseAdminInviteHash', () => {
  it('finds the token alone or among other parameters, and keeps the rest', () => {
    expect(parseAdminInviteHash(`#admin-invite=${TOKEN}`)).toEqual({ kind: 'token', token: TOKEN, rest: '' })
    expect(parseAdminInviteHash(`#join=ABCD2345&admin-invite=${TOKEN}`)).toEqual({ kind: 'token', token: TOKEN, rest: 'join=ABCD2345' })
    expect(parseAdminInviteHash(`admin-invite=${TOKEN}&a=1`)).toEqual({ kind: 'token', token: TOKEN, rest: 'a=1' })
  })
  it('is "none" without the parameter and "garbage" for a bad value', () => {
    expect(parseAdminInviteHash('')).toEqual({ kind: 'none' })
    expect(parseAdminInviteHash('#')).toEqual({ kind: 'none' })
    expect(parseAdminInviteHash('#join=ABCD2345')).toEqual({ kind: 'none' })
    expect(parseAdminInviteHash('#admin-invites=' + TOKEN)).toEqual({ kind: 'none' })
    expect(parseAdminInviteHash('#admin-invite=short')).toEqual({ kind: 'garbage', rest: '' })
    expect(parseAdminInviteHash('#admin-invite=%E0%A4%A&join=X')).toEqual({ kind: 'garbage', rest: 'join=X' })
  })
  it('does not confuse the group invite reader', () => {
    expect(parseInviteHash(`#admin-invite=${TOKEN}`)).toEqual({ kind: 'none' })
  })
})

describe('captureAdminInvite', () => {
  it('removes the parameter from the address bar and keeps the token in sessionStorage only', () => {
    const p = fakePage(`#admin-invite=${TOKEN}`)
    expect(captureAdminInvite(p.loc, p.hist, 1000).kind).toBe('token')
    expect(p.replaced).toEqual(['/?x=1'])
    expect(readPendingAdminInvite(1000)).toBe(TOKEN)
    expect(JSON.parse(session.getItem(ADMIN_INVITE_KEY)!)).toEqual({ token: TOKEN, at: 1000 })
    expect([...local.m.values()].some((v) => v.includes(TOKEN))).toBe(false)
  })
  it('leaves the other fragment parameters (a group invite) in place', () => {
    const p = fakePage(`#join=ABCD2345&admin-invite=${TOKEN}`)
    captureAdminInvite(p.loc, p.hist, 1000)
    expect(p.replaced).toEqual(['/?x=1#join=ABCD2345'])
  })
  it('a bad token is removed from the address bar too, and nothing is kept', () => {
    const p = fakePage('#admin-invite=nope')
    expect(captureAdminInvite(p.loc, p.hist, 1000).kind).toBe('garbage')
    expect(p.replaced).toEqual(['/?x=1'])
    expect(readPendingAdminInvite(1000)).toBeNull()
  })
  it('touches nothing without the parameter', () => {
    const p = fakePage('#join=ABCD2345')
    expect(captureAdminInvite(p.loc, p.hist, 1000).kind).toBe('none')
    expect(p.replaced).toEqual([])
  })
})

describe('pending admin invite storage', () => {
  it('is forgotten after a day, on clear, and ignores a stored value that is not a token', () => {
    savePendingAdminInvite(TOKEN, 1000)
    expect(readPendingAdminInvite(1000 + ADMIN_INVITE_MAX_AGE_MS)).toBe(TOKEN)
    resetAdminInviteForTests()
    expect(readPendingAdminInvite(1001 + ADMIN_INVITE_MAX_AGE_MS)).toBeNull()
    savePendingAdminInvite(TOKEN, 5000)
    clearPendingAdminInvite()
    expect(readPendingAdminInvite(5000)).toBeNull()
    expect(session.getItem(ADMIN_INVITE_KEY)).toBeNull()
    session.setItem(ADMIN_INVITE_KEY, JSON.stringify({ token: 'bad', at: 5000 }))
    expect(readPendingAdminInvite(5000)).toBeNull()
    session.setItem(ADMIN_INVITE_KEY, '{not json')
    expect(readPendingAdminInvite(5000)).toBeNull()
  })
  it('works from memory when sessionStorage throws', () => {
    vi.stubGlobal('sessionStorage', broken)
    savePendingAdminInvite(TOKEN, 1000)
    expect(readPendingAdminInvite(1000)).toBe(TOKEN)
    clearPendingAdminInvite()
    expect(readPendingAdminInvite(1000)).toBeNull()
  })
  it('never saves something that is not a token', () => {
    savePendingAdminInvite('bad', 1000)
    expect(readPendingAdminInvite(1000)).toBeNull()
  })
})

describe('mapInviteFailure', () => {
  it('maps the server answers to plain kinds', () => {
    expect(mapInviteFailure(400, '/api/admin-invites/redeem')).toBe('bad_invite')
    expect(mapInviteFailure(401, '/api/admin-invites/redeem')).toBe('unauthorised')
    expect(mapInviteFailure(403, '/api/super/admin-invites')).toBe('forbidden')
    expect(mapInviteFailure(409, '/api/super/admin-invites')).toBe('full')
    expect(mapInviteFailure(409, '/api/admin-invites/redeem')).toBe('full')
    expect(mapInviteFailure(409, '/api/super/admin-invites/abc')).toBe('used')
    expect(mapInviteFailure(429, '/api/admin-invites/redeem')).toBe('rate')
    expect(mapInviteFailure(503, '/api/super/admin-invites')).toBe('unavailable')
    expect(mapInviteFailure(500, '/api/super/admin-invites')).toBe('other')
  })
})
