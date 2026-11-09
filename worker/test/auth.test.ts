import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CODE_MAX_ATTEMPTS, CSRF_HEADER, CSRF_HEADER_VALUE, SESSION_TTL_MS } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { devOutbox } = await import('../email')
const { sqliteDb } = await import('./sqliteDb')
const crypto_ = await import('../auth/crypto')
const { requireSession, SESSION_COOKIE } = await import('../auth/session')
const { normaliseEmail, EMAIL_PER_HOUR, NEW_ADDRESS_SHARE } = await import('../auth/otp')
const { maskEmail } = await import('../routes/account')

import type { Env } from '../env'

const SECRET = 'test-secret-test-secret-test-secret-123456'
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const BAD = 'That code did not work or has expired'

interface Opts { cookie?: string; ip?: string; headers?: Record<string, string>; noCsrf?: boolean }

function harness(extra: Partial<Env> = {}) {
  const clock = { t: T0 }
  const db = sqliteDb()
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext
  const env = {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    PUSH: {} as Env['PUSH'],
    SITE_URL: 'https://example.test',
    FEATURE_ACCOUNTS: '1',
    ENVIRONMENT: 'dev',
    AUTH_SECRET: SECRET,
    TEST_DB: db,
    TEST_NOW: () => clock.t,
    ...extra,
  } as Env
  const flush = async () => { await Promise.allSettled(pending.splice(0)) }
  async function api(method: string, path: string, body?: unknown, o: Opts = {}) {
    const headers: Record<string, string> = { Origin: 'https://example.test', ...(o.noCsrf ? {} : { [CSRF_HEADER]: CSRF_HEADER_VALUE }), ...o.headers }
    if (o.cookie) headers.Cookie = o.cookie
    if (o.ip) headers['CF-Connecting-IP'] = o.ip
    const res = await worker.fetch!(new Request('https://example.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) as never, env, ctx)
    await flush()
    return res
  }
  const start = (email: string, o: Opts & { confirm13?: boolean } = {}) => api('POST', '/api/auth/start', { email, confirm13: o.confirm13 }, o)
  const verify = (email: string, code: string, deviceId = 'device-aaaa1111', o: Opts & { confirm13?: boolean } = {}) =>
    api('POST', '/api/auth/verify', { email, code, deviceId, label: 'Test phone', confirm13: o.confirm13 }, o)
  /** Full sign-in; returns the cookie pair "tcs=...". */
  async function signIn(email: string, deviceId = 'device-aaaa1111', o: Opts = {}) {
    const s = await start(email, { confirm13: true, ...o })
    const code = s.headers.get('X-Dev-Code')!
    expect(code).toMatch(/^\d{6}$/)
    const v = await verify(email, code, deviceId, o)
    expect(v.status).toBe(200)
    return { cookie: cookieOf(v)!, res: v }
  }
  const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n
  return { clock, db, env, api, start, verify, signIn, count, pending, flush }
}

const setCookie = (res: Response) => res.headers.get('Set-Cookie')
const cookieOf = (res: Response) => setCookie(res)?.split(';')[0]

beforeEach(() => { devOutbox.length = 0 })

describe('crypto helpers', () => {
  it('makes 6-digit codes, uniformly and zero padded', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 300; i++) {
      const c = crypto_.randomCode()
      expect(c).toMatch(/^\d{6}$/)
      seen.add(c[0]!)
    }
    expect(seen.size).toBeGreaterThan(5)
  })

  it('makes 43-character base64url tokens that differ', () => {
    const a = crypto_.randomToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(crypto_.randomToken()).not.toBe(a)
  })

  it('hashes and HMACs deterministically, keyed by secret and extra key', async () => {
    expect(await crypto_.sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const env = { AUTH_SECRET: SECRET }
    const a = await crypto_.hmacHex(env, '123456', 'a@x.test')
    expect(a).toBe(await crypto_.hmacHex(env, '123456', 'a@x.test'))
    expect(a).not.toBe(await crypto_.hmacHex(env, '123456', 'b@x.test'))
    expect(a).not.toBe(await crypto_.hmacHex({ AUTH_SECRET: SECRET + 'x' }, '123456', 'a@x.test'))
  })

  it('compares in constant time and handles lengths', () => {
    expect(crypto_.timingSafeEqual('abc', 'abc')).toBe(true)
    expect(crypto_.timingSafeEqual('abc', 'abd')).toBe(false)
    expect(crypto_.timingSafeEqual('abc', 'abcd')).toBe(false)
  })

  it('fails closed without a good AUTH_SECRET', async () => {
    await expect(crypto_.hmacHex({}, 'x')).rejects.toBeInstanceOf(crypto_.AuthConfigError)
    await expect(crypto_.hmacHex({ AUTH_SECRET: 'short' }, 'x')).rejects.toThrow(/at least 32/)
  })
})

describe('email normalisation and masking', () => {
  it('trims, lowercases, caps and checks syntax', () => {
    expect(normaliseEmail('  Alice@Gmail.COM ')).toBe('alice@gmail.com')
    for (const bad of ['', 'nope', 'a@b', 'a b@c.com', '@x.com', 'a@@x.com', 'a@x..com', 5, null, 'a'.repeat(250) + '@x.com']) expect(normaliseEmail(bad)).toBeNull()
  })
  it('masks like a***@gmail.com', () => expect(maskEmail('alice@gmail.com')).toBe('a***@gmail.com'))
})

describe('sign-in flow', () => {
  it('completes the happy path for a new account and stores only hashes', async () => {
    const h = harness()
    const s = await h.start('New.User@Example.test', { confirm13: true })
    expect(s.status).toBe(200)
    expect(await s.json()).toEqual({ ok: true })
    const code = s.headers.get('X-Dev-Code')!
    expect(devOutbox).toHaveLength(1)
    expect(devOutbox[0]!.to).toBe('new.user@example.test')
    expect(devOutbox[0]!.text).toContain(code)

    const otp = (await h.db.prepare('SELECT * FROM otp').first<{ email: string; code_hash: string; expires: number }>())!
    expect(otp.code_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(otp.code_hash).not.toContain(code)
    expect(otp.expires).toBe(h.clock.t + 10 * MIN)

    const v = await h.verify('new.user@example.test', code)
    expect(v.status).toBe(200)
    const vb = (await v.json()) as { ok: boolean; user: { id: string; email: string }; isNew: boolean }
    expect(vb).toMatchObject({ ok: true, isNew: true, user: { email: 'new.user@example.test' } })
    const cookie = cookieOf(v)!
    const token = cookie.split('=')[1]!
    const sess = (await h.db.prepare('SELECT * FROM sessions').first<{ token_hash: string; device: string; label: string }>())!
    expect(sess.token_hash).toBe(await crypto_.sha256Hex(token))
    expect(sess.token_hash).not.toBe(token)
    expect(sess).toMatchObject({ device: 'device-aaaa1111', label: 'Test phone' })
    expect(await h.count('otp')).toBe(0)
    const user = (await h.db.prepare('SELECT * FROM users').first<{ age_confirmed: number }>())!
    expect(user.age_confirmed).toBe(1)

    const me = await h.api('GET', '/api/account/me', undefined, { cookie })
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({
      id: expect.any(String),
      email: 'n***@example.test',
      createdAt: T0,
      role: 'user',
      devices: [{ id: 'device-aaaa1111', label: 'Test phone', lastUsed: T0, current: true }],
    })
  })

  it('lets an existing user sign in again without confirm13 and reports isNew false', async () => {
    const h = harness()
    await h.signIn('a@x.test')
    const s = await h.start('a@x.test')
    const v = await h.verify('a@x.test', s.headers.get('X-Dev-Code')!, 'device-bbbb2222')
    expect(v.status).toBe(200)
    expect(((await v.json()) as { isNew: boolean }).isNew).toBe(false)
    expect(await h.count('users')).toBe(1)
    expect(await h.count('sessions')).toBe(2)
  })

  it('replaces the session of the same device', async () => {
    const h = harness()
    const first = await h.signIn('a@x.test')
    const second = await h.signIn('a@x.test')
    expect(await h.count('sessions')).toBe(1)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: first.cookie })).status).toBe(401)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: second.cookie })).status).toBe(200)
  })

  it('burns the code after five wrong attempts', async () => {
    const h = harness()
    const s = await h.start('a@x.test', { confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) {
      const r = await h.verify('a@x.test', wrong)
      expect(r.status).toBe(400)
      expect(await r.json()).toEqual({ error: 'bad_code', message: BAD })
    }
    expect(await h.count('otp')).toBe(0)
    const late = await h.verify('a@x.test', code)
    expect(late.status).toBe(400)
    expect(await late.json()).toEqual({ error: 'bad_code', message: BAD })
    expect(await h.count('users')).toBe(0)
  })

  it('accepts the right code on the fifth attempt', async () => {
    const h = harness()
    const s = await h.start('a@x.test', { confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < CODE_MAX_ATTEMPTS - 1; i++) await h.verify('a@x.test', wrong)
    expect((await h.verify('a@x.test', code)).status).toBe(200)
  })

  it('rejects an expired code but accepts one a second before expiry', async () => {
    const h = harness()
    const s = await h.start('a@x.test', { confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    h.clock.t = T0 + 10 * MIN
    const r = await h.verify('a@x.test', code)
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ error: 'bad_code', message: BAD })
    const s2 = await h.start('b@x.test', { confirm13: true })
    h.clock.t += 10 * MIN - 1000
    expect((await h.verify('b@x.test', s2.headers.get('X-Dev-Code')!)).status).toBe(200)
  })

  it('does not accept a code twice', async () => {
    const h = harness()
    const s = await h.start('a@x.test', { confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    expect((await h.verify('a@x.test', code)).status).toBe(200)
    expect((await h.verify('a@x.test', code, 'device-cccc3333')).status).toBe(400)
    expect(await h.count('sessions')).toBe(1)
  })

  it('keeps one live code per email: a re-issue replaces the old one', async () => {
    const h = harness()
    const c1 = (await h.start('a@x.test', { confirm13: true })).headers.get('X-Dev-Code')!
    let c2 = (await h.start('a@x.test', { confirm13: true })).headers.get('X-Dev-Code')!
    while (c2 === c1) c2 = (await h.start('a@x.test', { confirm13: true })).headers.get('X-Dev-Code')!
    expect(await h.count('otp')).toBe(1)
    expect((await h.verify('a@x.test', c1)).status).toBe(400)
    expect((await h.verify('a@x.test', c2)).status).toBe(200)
  })

  it('rejects malformed verify input with the same constant message or a plain 400', async () => {
    const h = harness()
    for (const [email, code] of [['nope', '123456'], ['a@x.test', 'abc'], ['a@x.test', '12345'], ['a@x.test', '123456']]) {
      const r = await h.verify(email!, code!)
      expect(r.status).toBe(400)
      expect(((await r.json()) as { message: string }).message).toBe(BAD)
    }
    expect((await h.api('POST', '/api/auth/verify', { email: 'a@x.test', code: '123456', deviceId: 'x' })).status).toBe(400)
    expect((await h.api('POST', '/api/auth/verify', 'not json' as never)).status).toBe(400)
  })

  it('accepts confirm13 on verify for a live code of a new account, without a second code', async () => {
    const h = harness()
    const s = await h.start('fresh@x.test')
    const code = s.headers.get('X-Dev-Code')!
    // First verify: age_required, code stays live (one attempt used).
    expect(((await (await h.verify('fresh@x.test', code)).json()) as { error: string }).error).toBe('age_required')
    expect(await h.count('otp')).toBe(1)
    // Same code again with the tick: signs in and records the age confirmation.
    const r = await h.verify('fresh@x.test', code, 'device-aaaa1111', { confirm13: true })
    expect(r.status).toBe(200)
    expect(setCookie(r)).not.toBeNull()
    expect(((await r.json()) as { isNew: boolean }).isNew).toBe(true)
    expect(await h.count('users')).toBe(1)
    expect(await h.count('otp')).toBe(0)
  })

  it('confirm13 on verify never helps a wrong code (attempts are counted, nothing is created)', async () => {
    const h = harness()
    const s = await h.start('fresh@x.test')
    const code = s.headers.get('X-Dev-Code')!
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) {
      const r = await h.verify('fresh@x.test', wrong, 'device-aaaa1111', { confirm13: true })
      expect(((await r.json()) as { error: string }).error).toBe('bad_code')
    }
    // The code is burned after the allowed attempts, even the right one with the tick fails now.
    const late = await h.verify('fresh@x.test', code, 'device-aaaa1111', { confirm13: true })
    expect(((await late.json()) as { error: string }).error).toBe('bad_code')
    expect(await h.count('users')).toBe(0)
  })

  it('confirm13 on verify with no code at all gives the same bad_code answer (no enumeration)', async () => {
    const h = harness()
    const r = await h.verify('nobody@x.test', '123456', 'device-aaaa1111', { confirm13: true })
    expect(r.status).toBe(400)
    expect(((await r.json()) as { error: string }).error).toBe('bad_code')
    expect(await h.count('users')).toBe(0)
  })

  it('enforces confirm13 for new accounts only, keeping the code alive', async () => {
    const h = harness()
    const s = await h.start('new@x.test')
    const code = s.headers.get('X-Dev-Code')!
    const r = await h.verify('new@x.test', code)
    expect(r.status).toBe(400)
    expect(((await r.json()) as { error: string }).error).toBe('age_required')
    expect(setCookie(r)).toBeNull()
    expect(await h.count('users')).toBe(0)
    expect(await h.count('otp')).toBe(1)
    // Starting again with the tick succeeds.
    const s2 = await h.start('new@x.test', { confirm13: true })
    expect((await h.verify('new@x.test', s2.headers.get('X-Dev-Code')!)).status).toBe(200)
    // Existing account: no tick needed.
    const s3 = await h.start('new@x.test')
    expect((await h.verify('new@x.test', s3.headers.get('X-Dev-Code')!, 'device-bbbb2222')).status).toBe(200)
  })
})

describe('sign-in survives an incompletely migrated database', () => {
  it('signs in and serves /me when the retention migration (users.last_active) is missing', async () => {
    const h = harness()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.db.sqlite.exec('DROP INDEX users_last_active; ALTER TABLE users DROP COLUMN last_active; ALTER TABLE users DROP COLUMN warned_at')
    const { cookie } = await h.signIn('a@x.test')
    const me = await h.api('GET', '/api/account/me', undefined, { cookie })
    spy.mockRestore()
    expect(me.status).toBe(200)
    expect(await h.count('sessions')).toBe(1)
  })

  it('serves /me for a plain user when the roles migration (admin_grants) is missing', async () => {
    const h = harness()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.db.sqlite.exec('DROP TABLE admin_grants')
    const { cookie } = await h.signIn('a@x.test')
    const me = await h.api('GET', '/api/account/me', undefined, { cookie })
    spy.mockRestore()
    expect(me.status).toBe(200)
    expect(((await me.json()) as { role: string }).role).toBe('user')
  })

  it('turns an unexpected database failure into a clean 503 and logs its cause without the address', async () => {
    const h = harness()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.db.sqlite.exec('DROP TABLE sessions')
    const s = await h.start('a@x.test', { confirm13: true })
    const v = await h.verify('a@x.test', s.headers.get('X-Dev-Code')!)
    const logged = spy.mock.calls.map((c) => c.join(' ')).join('\n')
    spy.mockRestore()
    expect(v.status).toBe(503)
    expect(await v.json()).toEqual({ error: 'unavailable' })
    expect(logged).toContain('api: POST /api/auth/verify failed')
    expect(logged).toContain('no such table')
    expect(logged).not.toContain('a@x.test')
  })
})

describe('start: no enumeration', () => {
  it('answers identically for known, unknown, invalid, allowlist-blocked and rate-limited addresses', async () => {
    const h = harness({ ENVIRONMENT: undefined, ALLOWLIST_EMAILS: 'known@x.test, unknown@x.test, limited@x.test' })
    // Seed a known user directly (production mode: no dev header, so sign in via a seeded code).
    await h.db.prepare('INSERT INTO users (id, email, created, age_confirmed) VALUES (?, ?, ?, 1)').bind('u1', 'known@x.test', T0).run()
    const results: { status: number; body: string; headers: string }[] = []
    const record = async (res: Response) => {
      const headers = [...res.headers.entries()].filter(([k]) => k !== 'x-dev-code').map(([k, v]) => `${k}=${v}`).sort().join('|')
      results.push({ status: res.status, body: await res.text(), headers })
    }
    await record(await h.start('known@x.test'))
    await record(await h.start('unknown@x.test', { confirm13: true }))
    await record(await h.start('Not An Email'))
    await record(await h.start('blocked@x.test'))
    for (let i = 0; i < 6; i++) await h.start('limited@x.test')
    await record(await h.start('limited@x.test')) // well past 5 per hour
    for (const r of results) expect(r).toEqual(results[0])
    expect(results[0]).toMatchObject({ status: 200, body: '{"ok":true}' })
  })

  it('sends nothing to allowlist-blocked, invalid or rate-limited addresses, and no dev header', async () => {
    const h = harness({ ALLOWLIST_EMAILS: 'ok@x.test' })
    const blocked = await h.start('blocked@x.test')
    expect(blocked.headers.get('X-Dev-Code')).toBeNull()
    const invalid = await h.start('nope')
    expect(invalid.headers.get('X-Dev-Code')).toBeNull()
    expect(devOutbox).toHaveLength(0)
    expect(await h.count('otp')).toBe(0)
    const ok = await h.start('OK@x.test')
    expect(ok.headers.get('X-Dev-Code')).toMatch(/^\d{6}$/)
    expect(devOutbox.map((m) => m.to)).toEqual(['ok@x.test'])
  })

  it('treats a missing allowlist as everyone', async () => {
    const h = harness({ ALLOWLIST_EMAILS: ' , ' })
    expect((await h.start('any@x.test')).headers.get('X-Dev-Code')).toMatch(/^\d{6}$/)
  })

  it('does not reveal a failed email send (config error) in the response', async () => {
    const h = harness({ EMAIL_PROVIDER: 'resend' }) // missing EMAIL_API_KEY: EmailConfigError inside waitUntil
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await h.start('a@x.test', { confirm13: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    const logged = spy.mock.calls.map((c) => c.join(' ')).join('\n')
    spy.mockRestore()
    expect(logged).toContain('email-config-error')
    expect(logged).not.toContain('a@x.test')
  })

  it('exposes X-Dev-Code only when ENVIRONMENT is dev', async () => {
    for (const environment of ['production', undefined, 'staging']) {
      const h = harness({ ENVIRONMENT: environment })
      const res = await h.start('a@x.test', { confirm13: true })
      expect(res.status).toBe(200)
      expect(res.headers.get('X-Dev-Code')).toBeNull()
    }
  })
})

describe('start: rate limits', () => {
  it('allows 5 codes per email per hour, then silently stops, and resets next hour', async () => {
    expect(EMAIL_PER_HOUR).toBe(5)
    const h = harness()
    for (let i = 0; i < 5; i++) expect((await h.start('a@x.test', { confirm13: true })).headers.get('X-Dev-Code')).not.toBeNull()
    const sixth = await h.start('a@x.test', { confirm13: true })
    expect(sixth.status).toBe(200)
    expect(sixth.headers.get('X-Dev-Code')).toBeNull()
    expect(devOutbox).toHaveLength(5)
    h.clock.t += HOUR
    expect((await h.start('a@x.test', { confirm13: true })).headers.get('X-Dev-Code')).not.toBeNull()
  })

  it('gives the allowance back when the email could not be sent (provider misconfigured or refusing)', async () => {
    const h = harness({ EMAIL_PROVIDER: 'resend' }) // no EMAIL_API_KEY: every send fails
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    for (let i = 0; i < EMAIL_PER_HOUR + 3; i++) expect((await h.start('a@x.test', { confirm13: true })).status).toBe(200)
    spy.mockRestore()
    const rows = await h.db.prepare('SELECT key, count FROM rate').all<{ key: string; count: number }>()
    expect(rows.results.length).toBeGreaterThan(0)
    for (const r of rows.results) expect(r.count).toBe(0)
  })

  it('does not refund a send that went out', async () => {
    const h = harness()
    for (let i = 0; i < 2; i++) await h.start('a@x.test', { confirm13: true })
    const rows = await h.db.prepare("SELECT count FROM rate WHERE key LIKE 'otp:email:%'").all<{ count: number }>()
    expect(rows.results.map((r) => r.count)).toEqual([2])
  })

  it('limits each IP to 20 starts per hour (CF-Connecting-IP) and counts other IPs separately', async () => {
    const h = harness()
    for (let i = 0; i < 20; i++) expect((await h.start(`u${i}@x.test`, { ip: '1.2.3.4' })).headers.get('X-Dev-Code')).not.toBeNull()
    expect((await h.start('u99@x.test', { ip: '1.2.3.4' })).headers.get('X-Dev-Code')).toBeNull()
    expect((await h.start('u99@x.test', { ip: '5.6.7.8' })).headers.get('X-Dev-Code')).not.toBeNull()
  })

  it('falls back to one shared bucket when there is no IP header', async () => {
    const h = harness()
    for (let i = 0; i < 20; i++) await h.start(`u${i}@x.test`)
    expect((await h.start('late@x.test')).headers.get('X-Dev-Code')).toBeNull()
  })

  it('stops at the global daily ceiling (DAILY_SEND_LIMIT) and resets the next day', async () => {
    const h = harness({ DAILY_SEND_LIMIT: '3' })
    for (let i = 0; i < 4; i++) await seedUser(h, `u${i}@x.test`) // existing accounts: the whole budget is theirs
    for (let i = 0; i < 3; i++) expect((await h.start(`u${i}@x.test`, { ip: `9.9.9.${i}` })).headers.get('X-Dev-Code')).not.toBeNull()
    const over = await h.start('u3@x.test', { ip: '9.9.9.9' })
    expect(over.status).toBe(200)
    expect(over.headers.get('X-Dev-Code')).toBeNull()
    expect(devOutbox).toHaveLength(3)
    h.clock.t += DAY
    expect((await h.start('u3@x.test', { ip: '9.9.9.9' })).headers.get('X-Dev-Code')).not.toBeNull()
  })

  it('lets addresses without an account use only half the daily ceiling, keeping the rest for existing accounts', async () => {
    expect(NEW_ADDRESS_SHARE).toBe(0.5)
    const h = harness({ DAILY_SEND_LIMIT: '4' })
    await seedUser(h, 'known1@x.test')
    await seedUser(h, 'known2@x.test')
    const codeFor = async (email: string, ip: string) => (await h.start(email, { ip, confirm13: true })).headers.get('X-Dev-Code')
    expect(await codeFor('new1@x.test', '9.9.9.1')).not.toBeNull()
    expect(await codeFor('new2@x.test', '9.9.9.2')).not.toBeNull()
    const refused = await h.start('new3@x.test', { ip: '9.9.9.3', confirm13: true })
    expect(refused.status).toBe(200) // same answer as a send
    expect(await refused.json()).toEqual({ ok: true })
    expect(refused.headers.get('X-Dev-Code')).toBeNull()
    // Existing accounts still get in.
    expect(await codeFor('known1@x.test', '9.9.9.4')).not.toBeNull()
    expect(await codeFor('known2@x.test', '9.9.9.5')).not.toBeNull()
    expect(await codeFor('known1@x.test', '9.9.9.6')).toBeNull() // now the whole ceiling (4) is used
    expect(devOutbox).toHaveLength(4)
  })

  it('counts IPv6 clients per /64', async () => {
    const h = harness()
    for (let i = 0; i < 20; i++) expect((await h.start(`u${i}@x.test`, { ip: `2001:db8:5:6::${i + 1}` })).headers.get('X-Dev-Code')).not.toBeNull()
    expect((await h.start('u99@x.test', { ip: '2001:db8:5:6:abcd::1' })).headers.get('X-Dev-Code')).toBeNull()
    expect((await h.start('u99@x.test', { ip: '2001:db8:5:7::1' })).headers.get('X-Dev-Code')).not.toBeNull()
  })

  it('does not use up an address\'s allowance with requests refused by the IP limit or the daily ceiling', async () => {
    const h = harness({ DAILY_SEND_LIMIT: '2' })
    const emailCount = async () => (await h.db.prepare("SELECT SUM(count) AS n FROM rate WHERE key LIKE 'otp:email:%'").first<{ n: number | null }>())!.n ?? 0
    // An attacker's IP over its limit: the victim's counter stays untouched.
    for (let i = 0; i < 20; i++) await h.start(`filler${i}@x.test`, { ip: '6.6.6.6' })
    for (let i = 0; i < 10; i++) await h.start('victim@x.test', { ip: '6.6.6.6' })
    const before = await emailCount()
    // The daily ceiling is long reached by now (2): more refused requests for the victim don't count either.
    for (let i = 0; i < 10; i++) await h.start('victim@x.test', { ip: `7.7.7.${i}` })
    expect(await emailCount()).toBe(before)
    const victimRows = await h.db.prepare("SELECT COUNT(*) AS n FROM rate WHERE key LIKE 'otp:email:%'").first<{ n: number }>()
    expect(victimRows!.n).toBe(1) // only filler0 was sent a code (new addresses may use half of 2)
    // Next day the victim gets a code at once.
    h.clock.t += DAY
    expect((await h.start('victim@x.test', { ip: '8.8.8.8' })).headers.get('X-Dev-Code')).not.toBeNull()
  })

  it('defaults the ceiling to 80', async () => {
    const h = harness()
    for (let i = 0; i < 80; i++) await h.db.prepare("INSERT INTO rate (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO NOTHING").bind('seed' + i, T0).run()
    const day = Math.floor(T0 / DAY)
    await h.db.prepare('INSERT INTO rate (key, count, window_start) VALUES (?, 80, ?)').bind('otp:day:' + day, day * DAY).run()
    expect((await h.start('a@x.test', { confirm13: true })).headers.get('X-Dev-Code')).toBeNull()
  })

  it('cleans old counters', async () => {
    const h = harness()
    await h.db.prepare('INSERT INTO rate (key, count, window_start) VALUES (?, 1, ?)').bind('old', T0 - 3 * DAY).run()
    await h.start('a@x.test')
    expect(await h.db.prepare("SELECT key FROM rate WHERE key = 'old'").first()).toBeNull()
  })
})

describe('fail closed', () => {
  it.each([[undefined], ['short-secret']])('refuses start and verify when AUTH_SECRET is %s', async (secret) => {
    const h = harness({ AUTH_SECRET: secret })
    const s = await h.start('a@x.test', { confirm13: true })
    expect(s.status).toBe(503)
    expect(s.headers.get('X-Dev-Code')).toBeNull()
    expect((await h.verify('a@x.test', '123456')).status).toBe(503)
    expect(await h.count('otp')).toBe(0)
    expect(devOutbox).toHaveLength(0)
  })
})

describe('session cookie', () => {
  it('sets HttpOnly; SameSite=Strict; Path=/api; 90 days; Secure in production but not in dev', async () => {
    const prod = harness({ ENVIRONMENT: 'production' })
    await seedCode(prod, 'a@x.test', '424242')
    const pv = await prod.verify('a@x.test', '424242')
    expect(pv.status).toBe(200)
    const pc = setCookie(pv)!
    expect(pc).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=${SESSION_TTL_MS / 1000}$`))

    const dev = harness()
    const { res } = await dev.signIn('a@x.test')
    const dc = setCookie(res)!
    expect(dc).toContain('HttpOnly')
    expect(dc).toContain('SameSite=Strict')
    expect(dc).toContain('Path=/api')
    expect(dc).toContain('Max-Age=7776000')
    expect(dc).not.toContain('Secure')
  })

  it('slides: writes last_used at most daily and renews the cookie after 7 days', async () => {
    const h = harness()
    const { cookie } = await h.signIn('a@x.test')
    const row = () => h.db.prepare('SELECT last_used, expires FROM sessions').first<{ last_used: number; expires: number }>()

    h.clock.t = T0 + 2 * HOUR
    let me = await h.api('GET', '/api/account/me', undefined, { cookie })
    expect(me.status).toBe(200)
    expect(setCookie(me)).toBeNull()
    expect((await row())!.last_used).toBe(T0) // less than a day: no write

    h.clock.t = T0 + DAY + HOUR
    me = await h.api('GET', '/api/account/me', undefined, { cookie })
    expect(setCookie(me)).toBeNull()
    expect((await row())!.last_used).toBe(T0 + DAY + HOUR)

    h.clock.t = T0 + 8 * DAY
    me = await h.api('GET', '/api/account/me', undefined, { cookie })
    expect(me.status).toBe(200)
    expect(setCookie(me)).toBe(cookie + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=7776000')
    expect(await row()).toEqual({ last_used: T0 + 8 * DAY, expires: T0 + 8 * DAY + SESSION_TTL_MS })
  })

  it('keeps a daily user signed in far beyond 90 days', async () => {
    const h = harness()
    const { cookie } = await h.signIn('a@x.test')
    let renewals = 0
    for (let d = 1; d <= 200; d++) {
      h.clock.t = T0 + d * DAY
      const me = await h.api('GET', '/api/account/me', undefined, { cookie })
      expect(me.status).toBe(200)
      if (setCookie(me)) renewals++
    }
    expect(renewals).toBeGreaterThan(20)
    expect(renewals).toBeLessThan(40)
  })

  it('rejects and deletes an expired session', async () => {
    const h = harness()
    const { cookie } = await h.signIn('a@x.test')
    h.clock.t = T0 + SESSION_TTL_MS - 1
    expect((await h.api('GET', '/api/account/me', undefined, { cookie })).status).toBe(200)
    h.clock.t = T0 + 2 * SESSION_TTL_MS
    const res = await h.api('GET', '/api/account/me', undefined, { cookie })
    expect(res.status).toBe(401)
    expect(await h.count('sessions')).toBe(0)
  })

  it('rejects a missing, malformed or unknown cookie, and exports requireSession for other routes', async () => {
    const h = harness()
    const { cookie } = await h.signIn('a@x.test')
    for (const c of [undefined, 'tcs=', 'tcs=%%%', 'tcs=' + 'a'.repeat(43), 'other=1']) {
      expect((await h.api('GET', '/api/account/me', undefined, { cookie: c })).status).toBe(401)
    }
    const req = new Request('https://example.test/api/x', { headers: { Cookie: `x=1; ${cookie}` } })
    const s = await requireSession(req, h.env, h.db, h.clock.t)
    expect(s).toMatchObject({ deviceId: 'device-aaaa1111' })
    expect(typeof (s as { userId: string }).userId).toBe('string')
    const none = await requireSession(new Request('https://example.test/api/x'), h.env, h.db, h.clock.t)
    expect((none as Response).status).toBe(401)
  })
})

describe('logout and devices', () => {
  it('logout ends only this session and clears the cookie', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test', 'device-aaaa1111')
    const b = await h.signIn('a@x.test', 'device-bbbb2222')
    const out = await h.api('POST', '/api/auth/logout', {}, { cookie: a.cookie })
    expect(out.status).toBe(200)
    expect(setCookie(out)).toContain('Max-Age=0')
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: a.cookie })).status).toBe(401)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: b.cookie })).status).toBe(200)
  })

  it('logout-all ends every session of the user, not other users', async () => {
    const h = harness()
    const a1 = await h.signIn('a@x.test', 'device-aaaa1111')
    const a2 = await h.signIn('a@x.test', 'device-bbbb2222')
    const other = await h.signIn('o@x.test', 'device-oooo0000')
    expect((await h.api('POST', '/api/auth/logout-all', {})).status).toBe(401)
    expect((await h.api('POST', '/api/auth/logout-all', {}, { cookie: a1.cookie })).status).toBe(200)
    for (const c of [a1.cookie, a2.cookie]) expect((await h.api('GET', '/api/account/me', undefined, { cookie: c })).status).toBe(401)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: other.cookie })).status).toBe(200)
  })

  it('lists devices with the current one flagged and revokes another device', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test', 'device-aaaa1111')
    h.clock.t += HOUR
    const b = await h.signIn('a@x.test', 'device-bbbb2222')
    const me = (await (await h.api('GET', '/api/account/me', undefined, { cookie: a.cookie })).json()) as { devices: { id: string; current: boolean }[] }
    expect(me.devices.map((d) => [d.id, d.current])).toEqual([['device-bbbb2222', false], ['device-aaaa1111', true]])

    const rev = await h.api('POST', '/api/account/devices/device-bbbb2222/revoke', {}, { cookie: a.cookie })
    expect(rev.status).toBe(200)
    expect(setCookie(rev)).toBeNull()
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: b.cookie })).status).toBe(401)
    expect((await h.api('POST', '/api/account/devices/device-bbbb2222/revoke', {}, { cookie: a.cookie })).status).toBe(404)
    expect((await h.api('POST', '/api/account/devices/device-bbbb2222/revoke', {})).status).toBe(401)
  })

  it('cannot revoke another user\'s device', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test', 'device-aaaa1111')
    const o = await h.signIn('o@x.test', 'device-oooo0000')
    expect((await h.api('POST', '/api/account/devices/device-oooo0000/revoke', {}, { cookie: a.cookie })).status).toBe(404)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: o.cookie })).status).toBe(200)
  })
})

describe('account deletion', () => {
  async function populate(h: ReturnType<typeof harness>, email: string, cookie: string) {
    const id = (await h.db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>())!.id
    await h.db.batch([
      h.db.prepare("INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, 'cards', 0, 1, 1, '{}')").bind(id),
      h.db.prepare("INSERT INTO profiles (user_id, nickname, emoji, updated) VALUES (?, 'Nick', 'x', 1)").bind(id),
      h.db.prepare("INSERT INTO weekly_scores (user_id, week, updated) VALUES (?, '2026-W44', 1)").bind(id),
      h.db.prepare("INSERT INTO groups (id, name, code_hash, owner_id, created) VALUES (?, 'G', ?, ?, 1)").bind('g-' + id, 'h-' + id, id),
      h.db.prepare("INSERT INTO memberships (group_id, user_id, joined) VALUES (?, ?, 1)").bind('g-' + id, id),
    ])
    void cookie
    return id
  }

  it.each([['foreign keys on', true], ['foreign keys off (explicit deletes only)', false]])('re-verifies with a fresh code, then hard-deletes everything (%s)', async (_n, fk) => {
    const h = harness()
    const a = await h.signIn('a@x.test', 'device-aaaa1111')
    await h.signIn('a@x.test', 'device-bbbb2222')
    const other = await h.signIn('o@x.test', 'device-oooo0000')
    const aId = await populate(h, 'a@x.test', a.cookie)
    await populate(h, 'o@x.test', other.cookie)
    // The other user also belongs to a's group.
    await h.db.prepare("INSERT INTO memberships (group_id, user_id, joined) VALUES (?, (SELECT id FROM users WHERE email = 'o@x.test'), 1)").bind('g-' + aId).run()
    if (!fk) h.db.sqlite.exec('PRAGMA foreign_keys = OFF')

    expect((await h.api('POST', '/api/account/delete/start', {})).status).toBe(401)
    const s = await h.api('POST', '/api/account/delete/start', {}, { cookie: a.cookie })
    expect(s.status).toBe(200)
    expect(await s.json()).toEqual({ ok: true })
    const code = s.headers.get('X-Dev-Code')!
    expect(devOutbox.at(-1)).toMatchObject({ to: 'a@x.test' })
    expect(devOutbox.at(-1)!.subject).toContain('deletion')

    // No code / wrong code / a sign-in code: nothing is deleted.
    expect((await h.api('DELETE', '/api/account', {}, { cookie: a.cookie })).status).toBe(400)
    const wrong = code === '000000' ? '111111' : '000000'
    const bad = await h.api('DELETE', '/api/account', { code: wrong }, { cookie: a.cookie })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: 'bad_code', message: BAD })
    expect(await h.count('users')).toBe(2)

    const done = await h.api('DELETE', '/api/account', { code }, { cookie: a.cookie })
    expect(done.status).toBe(200)
    expect(setCookie(done)).toContain('Max-Age=0')
    for (const t of ['users', 'sessions', 'pages', 'profiles', 'weekly_scores', 'groups', 'memberships']) {
      const row = await h.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${t === 'users' ? 'id' : t === 'groups' ? 'owner_id' : 'user_id'} = ?`).bind(aId).first<{ n: number }>()
      expect(row!.n).toBe(0)
    }
    expect(await h.db.prepare("SELECT 1 FROM memberships WHERE group_id = ?").bind('g-' + aId).first()).toBeNull()
    expect(await h.db.prepare("SELECT 1 FROM otp").first()).toBeNull()
    // The other user is untouched.
    expect(await h.count('users')).toBe(1)
    expect(await h.count('pages')).toBe(1)
    expect(await h.count('groups')).toBe(1)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: a.cookie })).status).toBe(401)
    expect((await h.api('GET', '/api/account/me', undefined, { cookie: other.cookie })).status).toBe(200)
    // The code cannot be replayed, and the address can sign up again as new.
    expect((await h.api('DELETE', '/api/account', { code }, { cookie: other.cookie })).status).toBe(400)
  })

  it('does not let a sign-in code delete the account, nor a deletion code sign in', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test')
    const login = (await h.start('a@x.test')).headers.get('X-Dev-Code')!
    expect((await h.api('DELETE', '/api/account', { code: login }, { cookie: a.cookie })).status).toBe(400)
    const del = (await h.api('POST', '/api/account/delete/start', {}, { cookie: a.cookie })).headers.get('X-Dev-Code')!
    expect((await h.verify('a@x.test', del, 'device-zzzz9999')).status).toBe(400)
    expect(await h.count('users')).toBe(1)
  })

  it('burns the deletion code after five wrong attempts', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test')
    const code = (await h.api('POST', '/api/account/delete/start', {}, { cookie: a.cookie })).headers.get('X-Dev-Code')!
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) await h.api('DELETE', '/api/account', { code: wrong }, { cookie: a.cookie })
    expect((await h.api('DELETE', '/api/account', { code }, { cookie: a.cookie })).status).toBe(400)
    expect(await h.count('users')).toBe(1)
  })

  it('serves the export endpoint (details in sync.test.ts)', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test')
    expect((await h.api('GET', '/api/account/export', undefined, { cookie: a.cookie })).status).toBe(200)
  })
})

describe('router interplay', () => {
  it('still enforces the CSRF header and Origin on every mutating auth/account route', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test')
    const cases: [string, string][] = [['POST', '/api/auth/start'], ['POST', '/api/auth/verify'], ['POST', '/api/auth/logout'], ['POST', '/api/auth/logout-all'],
      ['POST', '/api/account/delete/start'], ['DELETE', '/api/account'], ['POST', '/api/account/devices/device-aaaa1111/revoke']]
    for (const [m, p] of cases) {
      expect((await h.api(m, p, {}, { cookie: a.cookie, noCsrf: true })).status).toBe(403)
      expect((await h.api(m, p, {}, { cookie: a.cookie, headers: { Origin: 'https://evil.test' } })).status).toBe(403)
    }
    expect(await h.count('sessions')).toBe(1)
  })

  it('answers 404 for every auth/account route when the flags are off or the database is missing', async () => {
    const off = harness({ FEATURE_ACCOUNTS: undefined })
    const noDb = harness({ TEST_DB: undefined })
    for (const h of [off, noDb]) {
      for (const [m, p] of [['POST', '/api/auth/start'], ['POST', '/api/auth/verify'], ['POST', '/api/auth/logout'], ['GET', '/api/account/me'], ['DELETE', '/api/account'], ['POST', '/api/account/delete/start']] as const) {
        expect((await h.api(m, p, m === 'GET' ? undefined : {})).status).toBe(404)
      }
    }
    expect(devOutbox).toHaveLength(0)
  })

  it('rejects wrong verbs and unknown auth paths', async () => {
    const h = harness()
    expect((await h.api('GET', '/api/auth/start')).status).toBe(404)
    expect((await h.api('POST', '/api/auth/nope', {})).status).toBe(404)
  })
})

/** Production mode has no dev code header, so tests seed a known code the way start would store it. */
async function seedCode(h: ReturnType<typeof harness>, email: string, code: string, confirm13 = true) {
  const hash = await crypto_.hmacHex(h.env, code, email)
  await h.db
    .prepare('INSERT INTO otp (email, code_hash, expires, attempts, created, confirm13) VALUES (?, ?, ?, 0, ?, ?)')
    .bind(email, hash, h.clock.t + 10 * MIN, h.clock.t, confirm13 ? 1 : 0)
    .run()
}

async function seedUser(h: ReturnType<typeof harness>, email: string) {
  await h.db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, ?)').bind(crypto.randomUUID(), email, T0).run()
}
