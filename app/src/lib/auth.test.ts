import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearMarker, confirmDelete, deviceLabel, fetchConfig, getAuthState, getDeviceId, getMe, initAuth, mapFailure, markExpired,
  maskEmail, readMarker, requestCode, resetAuthForTests, revokeDevice, signOut, signOutAll, startDelete, statusFromMe,
  verifyCode, writeMarker, type Me,
} from './auth'

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}
const brokenStorage = {
  getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') },
}
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const me: Me = {
  email: 'a***@x.com', createdAt: 1,
  devices: [{ id: 'dev-1', label: 'iPhone, Safari', lastUsed: 5, current: true }, { id: 'dev-2', label: 'Mac', lastUsed: 4, current: false }],
}
const ON = { accounts: true, leaderboard: false }

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  resetAuthForTests()
  vi.stubGlobal('localStorage', new FakeStorage())
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('fetchConfig', () => {
  it('reads both flags and caches the answer for the session', async () => {
    fetchMock.mockResolvedValue(reply(200, ON))
    expect(await fetchConfig()).toEqual(ON)
    await fetchConfig()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it.each([
    ['a non-200', () => reply(404, { error: 'not_found' })],
    ['a network error', () => Promise.reject(new TypeError('offline'))],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 })],
  ])('treats %s as OFF and never throws', async (_n, make) => {
    fetchMock.mockImplementation(async () => make())
    expect(await fetchConfig()).toEqual({ accounts: false, leaderboard: false })
  })
  it('gives up after a short timeout', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new Error('aborted')))))
    const p = fetchConfig()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await p).toEqual({ accounts: false, leaderboard: false })
  })
  it('only accepts literal true', async () => {
    fetchMock.mockResolvedValue(reply(200, { accounts: 'yes', leaderboard: 1 }))
    expect(await fetchConfig()).toEqual({ accounts: false, leaderboard: false })
  })
})

describe('fetchConfig offline cache', () => {
  const OFF = { accounts: false, leaderboard: false }
  const stored = () => JSON.parse(localStorage.getItem('tctrainer.config') ?? 'null') as { accounts: boolean; leaderboard: boolean; at: number } | null
  const offline = () => fetchMock.mockImplementation(async () => { throw new TypeError('offline') })
  it('stores a real answer and uses it when the network fails', async () => {
    fetchMock.mockResolvedValue(reply(200, ON))
    await fetchConfig()
    expect(stored()).toMatchObject(ON)
    resetAuthForTests()
    offline()
    expect(await fetchConfig()).toEqual(ON)
  })
  it('also falls back on a 5xx and an unreadable body', async () => {
    localStorage.setItem('tctrainer.config', JSON.stringify({ ...ON, at: Date.now() - 86_400_000 }))
    fetchMock.mockImplementation(async () => reply(503, {}))
    expect(await fetchConfig()).toEqual(ON)
    resetAuthForTests(); localStorage.setItem('tctrainer.config', JSON.stringify({ ...ON, at: Date.now() }))
    fetchMock.mockImplementation(async () => new Response('<html>', { status: 200 }))
    expect(await fetchConfig()).toEqual(ON)
  })
  it('an authoritative OFF (200 with false flags, or 404) overwrites the cache', async () => {
    localStorage.setItem('tctrainer.config', JSON.stringify({ ...ON, at: Date.now() }))
    fetchMock.mockResolvedValue(reply(200, OFF))
    expect(await fetchConfig()).toEqual(OFF)
    expect(stored()).toMatchObject(OFF)
    resetAuthForTests(); localStorage.setItem('tctrainer.config', JSON.stringify({ ...ON, at: Date.now() }))
    fetchMock.mockResolvedValue(reply(404, { error: 'not_found' }))
    expect(await fetchConfig()).toEqual(OFF)
    resetAuthForTests()
    offline()
    expect(await fetchConfig()).toEqual(OFF)
  })
  it('ignores a cache older than 30 days', async () => {
    localStorage.setItem('tctrainer.config', JSON.stringify({ ...ON, at: Date.now() - 31 * 86_400_000 }))
    offline()
    expect(await fetchConfig()).toEqual(OFF)
  })
  it('ignores a corrupt cache, and works when storage is broken', async () => {
    localStorage.setItem('tctrainer.config', '{nope')
    offline()
    expect(await fetchConfig()).toEqual(OFF)
    resetAuthForTests()
    vi.stubGlobal('localStorage', brokenStorage)
    fetchMock.mockResolvedValue(reply(200, ON))
    expect(await fetchConfig()).toEqual(ON)
  })
})

describe('device id', () => {
  it('is 16 random bytes as base64url, generated once and kept', () => {
    const id = getDeviceId()
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(localStorage.getItem('tctrainer.deviceId')).toBe(id)
    expect(getDeviceId()).toBe(id)
  })
  it('replaces a malformed saved id', () => {
    localStorage.setItem('tctrainer.deviceId', 'no!')
    expect(getDeviceId()).toMatch(/^[A-Za-z0-9_-]{22}$/)
  })
  it('stays stable in memory when storage throws', () => {
    vi.stubGlobal('localStorage', brokenStorage)
    const id = getDeviceId()
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
    expect(getDeviceId()).toBe(id)
  })
  it('labels devices without identifying detail', () => {
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Version/17 Mobile Safari/604')).toBe('iPhone, Safari')
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537 Edg/120')).toBe('Windows, Edge')
    expect(deviceLabel('')).toBe('Device')
  })
})

describe('API client', () => {
  it('sends X-TCT on non-GET, same-origin credentials and JSON', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }))
    await requestCode('a@b.co')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/auth/start')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(init.headers['X-TCT']).toBe('1')
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body)).toEqual({ email: 'a@b.co' })
  })
  it('adds confirm13 only when ticked, and no X-TCT on GET', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }))
    await requestCode('a@b.co', true)
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ email: 'a@b.co', confirm13: true })
    fetchMock.mockResolvedValue(reply(200, me))
    await getMe()
    const init = fetchMock.mock.calls[1]![1]
    expect(init.method).toBe('GET')
    expect(init.headers['X-TCT']).toBeUndefined()
    expect(init.body).toBeUndefined()
  })
  it('verifyCode sends confirm13 only for the fallback re-submit', async () => {
    fetchMock.mockResolvedValue(reply(400, { error: 'age_required' }))
    await verifyCode('a@b.co', '123456')
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).confirm13).toBeUndefined()
    await verifyCode('a@b.co', '123456', true)
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toMatchObject({ email: 'a@b.co', code: '123456', confirm13: true })
  })
  it('getMe parses the account', async () => {
    fetchMock.mockResolvedValue(reply(200, me))
    expect(await getMe()).toEqual({ ok: true, data: me })
  })
  it.each([
    [400, { error: 'bad_code', message: 'x' }, 'bad_code'],
    [400, { error: 'age_required' }, 'age_required'],
    [401, { error: 'unauthorized' }, 'unauthorised'],
    [429, { error: 'rate_limited' }, 'rate'],
    [429, { error: 'too_many_attempts' }, 'rate'],
    [503, { error: 'unavailable' }, 'unavailable'],
    [400, { error: 'bad_request' }, 'other'],
    [404, { error: 'not_found' }, 'other'],
    [500, undefined, 'other'],
  ])('maps %i %j to %s', async (status, body, kind) => {
    expect(mapFailure(status, body ?? null)).toBe(kind)
    fetchMock.mockResolvedValue(reply(status, body))
    expect(await requestCode('a@b.co')).toEqual({ ok: false, kind })
  })
  it('maps a thrown fetch to network', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await requestCode('a@b.co')).toEqual({ ok: false, kind: 'network' })
  })
  it('revoke URL-encodes the device id; startDelete and confirmDelete use the right verbs', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }))
    const call = (u: string) => fetchMock.mock.calls.find((c) => c[0] === u)!
    await revokeDevice('a/b')
    expect(call('/api/account/devices/a%2Fb/revoke')[1].method).toBe('POST')
    await startDelete()
    expect(call('/api/account/delete/start')[1].method).toBe('POST')
    await confirmDelete('123456')
    expect(call('/api/account')[1].method).toBe('DELETE')
    expect(JSON.parse(call('/api/account')[1].body)).toEqual({ code: '123456' })
  })
})

describe('verifyCode and the store', () => {
  it('sends the device id and label, signs in, keeps only a masked marker', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/auth/verify' ? reply(200, { ok: true, user: { id: 'u1', email: 'alice@x.com' }, isNew: true }) : reply(200, me))
    const res = await verifyCode('alice@x.com', '123456')
    expect(res.ok).toBe(true)
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body)
    expect(body).toMatchObject({ email: 'alice@x.com', code: '123456', deviceId: getDeviceId() })
    expect(getAuthState().status).toBe('signed-in')
    expect(getAuthState().email).toBe('a***@x.com')
    expect(localStorage.getItem('tctrainer.auth')).not.toContain('alice')
    expect(readMarker()).toMatchObject({ signedIn: true, emailMasked: 'a***@x.com' })
    await vi.waitFor(() => expect(getAuthState().devices).toHaveLength(2))
  })
  it('a wrong code leaves the store untouched', async () => {
    fetchMock.mockResolvedValue(reply(400, { error: 'bad_code', message: 'x' }))
    expect(await verifyCode('a@b.co', '000000')).toEqual({ ok: false, kind: 'bad_code' })
    expect(getAuthState().status).toBe('loading')
    expect(readMarker()).toBeNull()
  })
  it('signOut clears the marker and session, even if the server says 401', async () => {
    writeMarker('a***@x.com')
    fetchMock.mockResolvedValue(reply(200, { ok: true }))
    expect((await signOut()).ok).toBe(true)
    expect(getAuthState().status).toBe('signed-out')
    expect(readMarker()).toBeNull()
    writeMarker('a***@x.com')
    fetchMock.mockResolvedValue(reply(401, { error: 'unauthorized' }))
    await signOutAll()
    expect(getAuthState().status).toBe('signed-out')
    expect(readMarker()).toBeNull()
  })
  it('a failed sign-out keeps the session and reports the error', async () => {
    writeMarker('a***@x.com')
    fetchMock.mockRejectedValue(new TypeError('offline'))
    await signOut()
    expect(readMarker()).not.toBeNull()
    expect(getAuthState().error).toBe('network')
    expect(getAuthState().busy).toBe(false)
  })
  it('revoking this device signs out; revoking another refreshes the list', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/config' ? reply(200, ON) : url === '/api/account/me' ? reply(200, me) : reply(200, { ok: true }))
    await initAuth()
    expect(getAuthState().status).toBe('signed-in')
    await revokeDevice('dev-2')
    expect(getAuthState().status).toBe('signed-in')
    await revokeDevice('dev-1')
    expect(getAuthState().status).toBe('signed-out')
  })
  it('deleting the account signs out locally (study data is never touched)', async () => {
    writeMarker('a***@x.com')
    fetchMock.mockResolvedValue(reply(200, { ok: true }))
    await confirmDelete('123456')
    expect(getAuthState().status).toBe('signed-out')
    expect(readMarker()).toBeNull()
  })
  it('a 401 on an authed call while signed in raises the expired state', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/config' ? reply(200, ON) : reply(200, me)))
    await initAuth()
    fetchMock.mockResolvedValue(reply(401, { error: 'unauthorized' }))
    await startDelete()
    expect(getAuthState().status).toBe('expired')
    markExpired()
    expect(getAuthState().status).toBe('expired')
  })
})

describe('initAuth and the expired marker', () => {
  const boot = async (meReply: () => Promise<Response>) => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/config' ? reply(200, ON) : meReply()))
    await initAuth()
  }
  it('accounts off: signed-out, /me is never asked', async () => {
    fetchMock.mockResolvedValue(reply(200, { accounts: false, leaderboard: false }))
    await initAuth()
    expect(getAuthState()).toMatchObject({ status: 'signed-out', config: { accounts: false } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('401 with a marker => expired (masked email kept for the banner)', async () => {
    writeMarker('a***@x.com')
    await boot(async () => reply(401, { error: 'unauthorized' }))
    expect(getAuthState()).toMatchObject({ status: 'expired', email: 'a***@x.com' })
    expect(readMarker()).not.toBeNull()
  })
  it('401 without a marker => plainly signed out', async () => {
    await boot(async () => reply(401, { error: 'unauthorized' }))
    expect(getAuthState().status).toBe('signed-out')
  })
  it('200 => signed in and the marker is written', async () => {
    await boot(async () => reply(200, me))
    expect(getAuthState()).toMatchObject({ status: 'signed-in', email: 'a***@x.com' })
    expect(readMarker()?.emailMasked).toBe('a***@x.com')
  })
  it('offline with a marker keeps looking signed in; offline without one is signed out', async () => {
    writeMarker('a***@x.com')
    await boot(() => Promise.reject(new TypeError('offline')))
    expect(getAuthState().status).toBe('signed-in')
    resetAuthForTests(); clearMarker()
    await boot(() => Promise.reject(new TypeError('offline')))
    expect(getAuthState().status).toBe('signed-out')
  })
})

describe('pure helpers', () => {
  const marker = { signedIn: true as const, emailMasked: 'a***@x.com', since: 1 }
  it('statusFromMe', () => {
    expect(statusFromMe(null, { ok: false, kind: 'unauthorised' }).status).toBe('signed-out')
    expect(statusFromMe(marker, { ok: false, kind: 'unauthorised' }).status).toBe('expired')
    expect(statusFromMe(marker, { ok: false, kind: 'network' }).status).toBe('signed-in')
    // A server hiccup (500 etc.) right after sign-in must not bounce the learner back to the email form.
    expect(statusFromMe(marker, { ok: false, kind: 'other' }).status).toBe('signed-in')
    expect(statusFromMe(null, { ok: false, kind: 'other' }).status).toBe('signed-out')
  })
  it('readMarker ignores junk; maskEmail hides all but the first letter', () => {
    localStorage.setItem('tctrainer.auth', '{"signedIn":false}')
    expect(readMarker()).toBeNull()
    localStorage.setItem('tctrainer.auth', 'not json')
    expect(readMarker()).toBeNull()
    expect(maskEmail('alice@x.com')).toBe('a***@x.com')
  })
  it('the marker survives failing storage in memory', () => {
    vi.stubGlobal('localStorage', brokenStorage)
    writeMarker('a***@x.com', 7)
    expect(readMarker()).toEqual({ signedIn: true, emailMasked: 'a***@x.com', since: 7 })
    clearMarker()
    expect(readMarker()).toBeNull()
  })
})
