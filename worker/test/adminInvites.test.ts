import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { devOutbox } = await import('../email')
const { sqliteDb } = await import('./sqliteDb')
const { BAD_INVITE, CREATES_PER_DAY, INVITE_TTL_MS, MAX_LIVE, REDEEMS_PER_ACCOUNT_HOUR, inviteStatus } = await import('../routes/adminInvites')
const { runRetention } = await import('../retentionJob')
const { ADMIN_INVITE_KEEP_MS } = await import('../retention')

import type { Env } from '../env'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)
const DAY = 24 * 3600_000
let ip = 0

function harness() {
  const clock = { t: T0 }
  const db = sqliteDb()
  const ctx = { waitUntil: () => {} } as unknown as ExecutionContext
  const env = {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    PUSH: {} as Env['PUSH'],
    SITE_URL: 'https://example.test',
    FEATURE_ACCOUNTS: '1',
    FEATURE_LEADERBOARD: '1',
    ENVIRONMENT: 'dev',
    SUPER_ADMIN_EMAIL: 'Root@Example.test',
    AUTH_SECRET: 'test-secret-test-secret-test-secret-123456',
    TEST_DB: db,
    TEST_NOW: () => clock.t,
  } as Env
  async function raw(method: string, path: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { Origin: 'https://example.test', 'CF-Connecting-IP': '8.8.8.' + (ip++ % 200), [CSRF_HEADER]: CSRF_HEADER_VALUE, ...headers }
    if (cookie) h.Cookie = cookie
    return worker.fetch!(new Request('https://example.test' + path, { method, headers: h, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) }) as never, env, ctx)
  }
  interface U { cookie: string; id: string; email: string }
  async function user(name: string): Promise<U> {
    const email = `${name}@example.test`
    const s = await raw('POST', '/api/auth/start', { email, confirm13: true })
    const v = await raw('POST', '/api/auth/verify', { email, code: s.headers.get('X-Dev-Code')!, deviceId: 'device-' + name.padEnd(8, 'x') })
    expect(v.status).toBe(200)
    const row = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>()
    return { cookie: v.headers.get('Set-Cookie')!.split(';')[0]!, id: row!.id, email }
  }
  const call = async (u: U | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
    const res = await raw(method, path, body, u?.cookie, headers)
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : null }
  }
  const isAdmin = async (email: string) => !!(await db.prepare('SELECT 1 AS x FROM admin_grants WHERE email = ?').bind(email).first())
  const makeAdmin = (email: string) => db.prepare('INSERT INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(email, 'root@example.test', T0).run()
  const tokenOf = (link: string) => /#admin-invite=([A-Za-z0-9_-]+)$/.exec(link)![1]!
  /** A new invite made by the owner: its id and token. */
  const invite = async (root: U) => {
    const r = await call(root, 'POST', '/api/super/admin-invites')
    expect(r.status).toBe(201)
    return { id: r.json.invite.id as string, token: tokenOf(r.json.link), link: r.json.link as string }
  }
  const redeem = (u: U | null, token: unknown) => call(u, 'POST', '/api/admin-invites/redeem', { token })
  const listOf = async (root: U) => (await call(root, 'GET', '/api/super/admin-invites')).json.invites as { id: string; status: string; usedBy: { email: string; nickname: string } | null }[]
  return { clock, db, env, user, call, isAdmin, makeAdmin, invite, redeem, listOf, tokenOf }
}

beforeEach(() => { devOutbox.length = 0 })

describe('admin invites: only the super admin manages them', () => {
  it('a plain user, an admin and a signed-out caller cannot create, list or revoke', async () => {
    const h = harness()
    const root = await h.user('root')
    const { id } = await h.invite(root)
    const amy = await h.user('amy')
    const ada = await h.user('ada')
    await h.makeAdmin(ada.email)
    for (const u of [amy, ada]) {
      expect((await h.call(u, 'POST', '/api/super/admin-invites')).status).toBe(403)
      expect((await h.call(u, 'GET', '/api/super/admin-invites')).status).toBe(403)
      expect((await h.call(u, 'DELETE', `/api/super/admin-invites/${id}`)).status).toBe(403)
    }
    expect((await h.call(null, 'POST', '/api/super/admin-invites')).status).toBe(401)
    expect((await h.call(null, 'GET', '/api/super/admin-invites')).status).toBe(401)
    expect((await h.call(null, 'DELETE', `/api/super/admin-invites/${id}`)).status).toBe(401)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM admin_invites').first<{ n: number }>())!.n).toBe(1)
    expect((await h.listOf(root))[0]!.status).toBe('unused')
  })

  it('creating needs the CSRF header and a same-site origin', async () => {
    const h = harness()
    const root = await h.user('root')
    expect((await h.call(root, 'POST', '/api/super/admin-invites', undefined, { [CSRF_HEADER]: '' })).status).toBe(403)
    expect((await h.call(root, 'POST', '/api/super/admin-invites', undefined, { Origin: 'https://evil.test' })).status).toBe(403)
    expect((await h.call(root, 'POST', '/api/admin-invites/redeem', { token: 'x' }, { Origin: 'https://evil.test' })).status).toBe(403)
  })

  it('answers the link once, from SITE_URL with the token in the fragment, and stores only a hash', async () => {
    const h = harness()
    const root = await h.user('root')
    const r = await h.call(root, 'POST', '/api/super/admin-invites')
    expect(r.status).toBe(201)
    expect(r.json.link).toMatch(/^https:\/\/example\.test\/#admin-invite=[A-Za-z0-9_-]{43}$/)
    expect(r.json.invite).toMatchObject({ status: 'unused', created: T0, expires: T0 + INVITE_TTL_MS })
    expect(INVITE_TTL_MS).toBe(7 * DAY)
    const token = h.tokenOf(r.json.link)
    const row = await h.db.prepare('SELECT * FROM admin_invites').first<Record<string, unknown>>()
    expect(Object.values(row!).some((v) => typeof v === 'string' && v.includes(token))).toBe(false)
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row!.created_by).toBe('root@example.test')
    // The list never carries the token or the hash.
    const listed = JSON.stringify((await h.call(root, 'GET', '/api/super/admin-invites')).json)
    expect(listed).not.toContain(token)
    expect(listed).not.toContain(String(row!.token_hash))
    // Two invites have different tokens.
    const second = await h.invite(root)
    expect(second.token).not.toBe(token)
  })

  it('limits how many are made per day and how many can wait at once', async () => {
    const h = harness()
    const root = await h.user('root')
    for (let i = 0; i < CREATES_PER_DAY; i++) await h.invite(root)
    expect((await h.call(root, 'POST', '/api/super/admin-invites')).status).toBe(429)
    h.clock.t += DAY
    // Fill up to MAX_LIVE waiting invites (a revoked one does not count).
    for (let i = 0; i < MAX_LIVE - CREATES_PER_DAY; i++) {
      await h.db.prepare('INSERT INTO admin_invites (id, token_hash, created_at, created_by, expires_at) VALUES (?, ?, ?, ?, ?)').bind('x' + i, 'h' + i, h.clock.t, 'root@example.test', h.clock.t + DAY).run()
    }
    await h.db.prepare('INSERT INTO admin_invites (id, token_hash, created_at, created_by, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)').bind('rv', 'hr', h.clock.t, 'root@example.test', h.clock.t + DAY, h.clock.t).run()
    expect((await h.call(root, 'POST', '/api/super/admin-invites')).status).toBe(409)
  })
})

describe('admin invites: redeeming', () => {
  it('a signed-in user becomes an admin; the invite shows "used" with their email and nickname', async () => {
    const h = harness()
    const root = await h.user('root')
    const { id, token } = await h.invite(root)
    const amy = await h.user('amy')
    expect((await h.call(amy, 'GET', '/api/account/me')).json.role).toBe('user')
    const r = await h.redeem(amy, token)
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ ok: true, status: 'granted', role: 'admin' })
    expect(await h.isAdmin(amy.email)).toBe(true)
    expect((await h.call(amy, 'GET', '/api/account/me')).json.role).toBe('admin')
    const grant = await h.db.prepare('SELECT granted_by FROM admin_grants WHERE email = ?').bind(amy.email).first<{ granted_by: string }>()
    expect(grant!.granted_by).toBe('root@example.test')
    const [it0] = await h.listOf(root)
    expect(it0).toMatchObject({ id, status: 'used', usedBy: { email: amy.email } })
    expect(typeof it0!.usedBy!.nickname).toBe('string')
    // The grant shows in the Admins list like any other admin.
    expect((await h.call(root, 'GET', '/api/admin/admins')).json.admins.map((a: { email: string }) => a.email)).toContain(amy.email)
  })

  it('needs a session', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    expect((await h.redeem(null, token)).status).toBe(401)
    expect((await h.listOf(root))[0]!.status).toBe('unused')
  })

  it('is single use: a second redeem (another account) gets the generic error', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const amy = await h.user('amy')
    const ben = await h.user('ben')
    expect((await h.redeem(amy, token)).status).toBe(200)
    const again = await h.redeem(ben, token)
    expect(again.status).toBe(400)
    expect(again.json).toEqual({ error: 'bad_code', message: BAD_INVITE })
    expect(await h.isAdmin(ben.email)).toBe(false)
  })

  it('two redeems at once: exactly one succeeds and only one admin is made', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const amy = await h.user('amy')
    const ben = await h.user('ben')
    const results = await Promise.all([h.redeem(amy, token), h.redeem(ben, token)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 400])
    const admins = [await h.isAdmin(amy.email), await h.isAdmin(ben.email)]
    expect(admins.filter(Boolean)).toHaveLength(1)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM admin_grants').first<{ n: number }>())!.n).toBe(1)
  })

  it('an expired invite gets the generic error and shows "expired"', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const amy = await h.user('amy')
    h.clock.t += INVITE_TTL_MS - 1
    expect((await h.listOf(root))[0]!.status).toBe('unused')
    h.clock.t += 1
    expect((await h.listOf(root))[0]!.status).toBe('expired')
    const r = await h.redeem(amy, token)
    expect(r.status).toBe(400)
    expect(r.json.message).toBe(BAD_INVITE)
    expect(await h.isAdmin(amy.email)).toBe(false)
  })

  it('a revoked invite gets the generic error; revoking is idempotent; a used invite cannot be revoked', async () => {
    const h = harness()
    const root = await h.user('root')
    const a = await h.invite(root)
    const b = await h.invite(root)
    const amy = await h.user('amy')
    expect((await h.call(root, 'DELETE', `/api/super/admin-invites/${a.id}`)).json).toEqual({ ok: true, status: 'revoked' })
    expect((await h.call(root, 'DELETE', `/api/super/admin-invites/${a.id}`)).status).toBe(200)
    expect((await h.redeem(amy, a.token)).json).toEqual({ error: 'bad_code', message: BAD_INVITE })
    expect(await h.isAdmin(amy.email)).toBe(false)
    expect((await h.redeem(amy, b.token)).status).toBe(200)
    expect((await h.call(root, 'DELETE', `/api/super/admin-invites/${b.id}`)).status).toBe(409)
    expect((await h.call(root, 'DELETE', '/api/super/admin-invites/nope')).status).toBe(404)
    expect((await h.call(root, 'DELETE', '/api/super/admin-invites/bad%20id')).status).toBe(400)
    const st = Object.fromEntries((await h.listOf(root)).map((x) => [x.id, x.status]))
    expect(st).toEqual({ [a.id]: 'revoked', [b.id]: 'used' })
  })

  it('wrong, malformed and missing tokens all get the same answer', async () => {
    const h = harness()
    const root = await h.user('root')
    await h.invite(root)
    const amy = await h.user('amy')
    const answers = []
    for (const t of ['A'.repeat(43), 'short', 42, undefined, '<script>', 'A'.repeat(44)]) answers.push(await h.redeem(amy, t))
    for (const r of answers) expect({ status: r.status, json: r.json }).toEqual({ status: 400, json: { error: 'bad_code', message: BAD_INVITE } })
    expect(await h.isAdmin(amy.email)).toBe(false)
  })

  it('someone who is already an admin (or the owner) gets a friendly no-op and the invite stays unused', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const ada = await h.user('ada')
    await h.makeAdmin(ada.email)
    expect((await h.redeem(ada, token)).json).toEqual({ ok: true, status: 'already', role: 'admin' })
    expect((await h.redeem(root, token)).json).toEqual({ ok: true, status: 'already', role: 'super' })
    expect((await h.listOf(root))[0]!.status).toBe('unused')
    const amy = await h.user('amy')
    expect((await h.redeem(amy, token)).json.status).toBe('granted')
  })

  it('closes a pending teacher request as approved, like approving it would', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const amy = await h.user('amy')
    expect((await h.call(amy, 'POST', '/api/teacher/request', { note: 'I teach 3B' })).status).toBe(201)
    expect((await h.redeem(amy, token)).status).toBe(200)
    expect((await h.call(amy, 'GET', '/api/teacher/request')).json).toEqual({ status: 'approved' })
    expect((await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests).toEqual([])
    const row = await h.db.prepare('SELECT status, decided_by FROM teacher_requests WHERE user_id = ?').bind(amy.id).first<{ status: string; decided_by: string }>()
    expect(row).toEqual({ status: 'approved', decided_by: 'root@example.test' })
  })

  it('a failed redeem leaves another person\'s pending teacher request alone', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    expect((await h.call(amy, 'POST', '/api/teacher/request', {})).status).toBe(201)
    expect((await h.redeem(amy, 'B'.repeat(43))).status).toBe(400)
    expect((await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests).toHaveLength(1)
  })

  it('is rate limited per account (before the token is looked at)', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const amy = await h.user('amy')
    for (let i = 0; i < REDEEMS_PER_ACCOUNT_HOUR; i++) expect((await h.redeem(amy, 'C'.repeat(43))).status).toBe(400)
    expect((await h.redeem(amy, token)).status).toBe(429)
    expect((await h.listOf(root))[0]!.status).toBe('unused')
    h.clock.t += 3600_000
    expect((await h.redeem(amy, token)).status).toBe(200)
  })

  it('an invite used by an account that is later deleted stays "used", with no name', async () => {
    const h = harness()
    const root = await h.user('root')
    const { token } = await h.invite(root)
    const amy = await h.user('amy')
    expect((await h.redeem(amy, token)).status).toBe(200)
    await h.db.prepare('DELETE FROM users WHERE id = ?').bind(amy.id).run()
    expect((await h.listOf(root))[0]).toMatchObject({ status: 'used', usedBy: null })
  })

  it('without the migration the routes answer 503, not a crash', async () => {
    const h = harness()
    const root = await h.user('root')
    h.db.sqlite.exec('DROP TABLE admin_invites')
    expect((await h.call(root, 'POST', '/api/super/admin-invites')).status).toBe(503)
    expect((await h.call(root, 'GET', '/api/super/admin-invites')).status).toBe(503)
    const amy = await h.user('amy')
    expect((await h.redeem(amy, 'A'.repeat(43))).status).toBe(503)
  })
})

describe('admin invites: status and retention', () => {
  it('status: used and revoked are final, otherwise unused until it expires', () => {
    expect(inviteStatus({ used_at: null, revoked_at: null, expires_at: 10 }, 9)).toBe('unused')
    expect(inviteStatus({ used_at: null, revoked_at: null, expires_at: 10 }, 10)).toBe('expired')
    expect(inviteStatus({ used_at: 5, revoked_at: null, expires_at: 10 }, 20)).toBe('used')
    expect(inviteStatus({ used_at: null, revoked_at: 5, expires_at: 10 }, 20)).toBe('revoked')
  })

  it('the daily job deletes invites 90 days after they expire', async () => {
    const h = harness()
    const root = await h.user('root')
    await h.invite(root)
    h.clock.t += INVITE_TTL_MS + ADMIN_INVITE_KEEP_MS - 1
    await runRetention(h.env)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM admin_invites').first<{ n: number }>())!.n).toBe(1)
    h.clock.t += 2
    await runRetention(h.env)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM admin_invites').first<{ n: number }>())!.n).toBe(0)
  })
})
