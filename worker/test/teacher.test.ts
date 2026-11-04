import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { devOutbox } = await import('../email')
const { sqliteDb } = await import('./sqliteDb')
const { REQUESTS_PER_DAY, MAX_PENDING } = await import('../routes/teacher')
const { validateNote } = await import('../board/names')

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
  async function raw(method: string, path: string, body?: unknown, cookie?: string) {
    const headers: Record<string, string> = { Origin: 'https://example.test', 'CF-Connecting-IP': '8.8.8.' + (ip++ % 200), [CSRF_HEADER]: CSRF_HEADER_VALUE }
    if (cookie) headers.Cookie = cookie
    return worker.fetch!(new Request('https://example.test' + path, { method, headers, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) }) as never, env, ctx)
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
  const call = async (u: U | null, method: string, path: string, body?: unknown) => {
    const res = await raw(method, path, body, u?.cookie)
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : null }
  }
  const isAdmin = async (email: string) => !!(await db.prepare('SELECT 1 AS x FROM admin_grants WHERE email = ?').bind(email).first())
  const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n
  return { clock, db, env, user, call, isAdmin, count }
}

beforeEach(() => { devOutbox.length = 0 })

describe('teacher requests: asking', () => {
  it('needs a session and reports "none" before anyone asks', async () => {
    const h = harness()
    expect((await h.call(null, 'GET', '/api/teacher/request')).status).toBe(401)
    expect((await h.call(null, 'POST', '/api/teacher/request', {})).status).toBe(401)
    const u = await h.user('amy')
    expect((await h.call(u, 'GET', '/api/teacher/request')).json).toEqual({ status: 'none' })
  })

  it('stores a pending request with a normalised note, and asking again is a no-op', async () => {
    const h = harness()
    const u = await h.user('amy')
    const r = await h.call(u, 'POST', '/api/teacher/request', { note: '  I teach   Class 3B at   St Mary’s.  ' })
    expect(r.status).toBe(201)
    expect(r.json).toEqual({ status: 'pending', created: T0, note: 'I teach Class 3B at St Mary’s.' })
    h.clock.t += 1000
    const again = await h.call(u, 'POST', '/api/teacher/request', { note: 'different' })
    expect(again.status).toBe(200)
    expect(again.json.note).toBe('I teach Class 3B at St Mary’s.')
    expect((await h.call(u, 'GET', '/api/teacher/request')).json).toMatchObject({ status: 'pending', created: T0 })
    expect(await h.count('teacher_requests')).toBe(1)
  })

  it('a note is optional', async () => {
    const h = harness()
    const u = await h.user('amy')
    expect((await h.call(u, 'POST', '/api/teacher/request')).status).toBe(201)
    expect((await h.call(u, 'GET', '/api/teacher/request')).json).toMatchObject({ status: 'pending', note: '' })
  })

  it('rejects a long, odd-character or blocked note and stores nothing', async () => {
    const h = harness()
    const u = await h.user('amy')
    expect((await h.call(u, 'POST', '/api/teacher/request', { note: 'x'.repeat(301) })).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/teacher/request', { note: '<script>alert(1)</script>' })).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/teacher/request', { note: 'line\u0000break' })).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/teacher/request', { note: 5 })).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/teacher/request', { note: 'what the fuck' })).status).toBe(400)
    expect(await h.count('teacher_requests')).toBe(0)
    expect((await h.call(u, 'POST', '/api/teacher/request', { note: 'x'.repeat(300) })).status).toBe(201)
  })

  it('an admin and the super admin are already approved and get no row', async () => {
    const h = harness()
    const adm = await h.user('ada')
    await h.db.prepare('INSERT INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(adm.email, 'root@example.test', T0).run()
    const root = await h.user('root')
    for (const u of [adm, root]) {
      expect((await h.call(u, 'GET', '/api/teacher/request')).json).toEqual({ status: 'approved' })
      expect((await h.call(u, 'POST', '/api/teacher/request', { note: 'hi' })).json).toEqual({ status: 'approved' })
    }
    expect(await h.count('teacher_requests')).toBe(0)
  })

  it('is rate limited per account per day, even after declines, and resets the next day', async () => {
    const h = harness()
    const root = await h.user('root')
    const u = await h.user('amy')
    for (let i = 0; i < REQUESTS_PER_DAY; i++) {
      expect((await h.call(u, 'POST', '/api/teacher/request', { note: 'try ' + i })).status).toBe(201)
      const id = (await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests[0].id
      expect((await h.call(root, 'POST', `/api/admin/teacher-requests/${id}/decline`)).status).toBe(200)
    }
    const blocked = await h.call(u, 'POST', '/api/teacher/request', {})
    expect(blocked.status).toBe(429)
    expect(blocked.json.error).toBe('rate_limited')
    h.clock.t += DAY
    expect((await h.call(u, 'POST', '/api/teacher/request', {})).status).toBe(201)
  })

  it('refuses new requests when the queue is full', async () => {
    const h = harness()
    const u = await h.user('amy')
    for (let i = 0; i < MAX_PENDING; i++) {
      await h.db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, ?)').bind('f' + i, `f${i}@x.test`, 1).run()
      await h.db.prepare("INSERT INTO teacher_requests (user_id, status, created) VALUES (?, 'pending', 1)").bind('f' + i).run()
    }
    expect((await h.call(u, 'POST', '/api/teacher/request', {})).status).toBe(429)
  })

  it('the request goes when the account is deleted', async () => {
    const h = harness()
    const u = await h.user('amy')
    await h.call(u, 'POST', '/api/teacher/request', {})
    await h.db.prepare('DELETE FROM users WHERE id = ?').bind(u.id).run()
    expect(await h.count('teacher_requests')).toBe(0)
  })
})

describe('teacher requests: the owner decides', () => {
  it('lists pending requests with full email, nickname, note and date, only to the super admin', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    const bob = await h.user('bob')
    await h.call(amy, 'POST', '/api/teacher/request', { note: 'Class 3B' })
    h.clock.t += 5000
    await h.call(bob, 'POST', '/api/teacher/request', {})
    const res = await h.call(root, 'GET', '/api/admin/teacher-requests')
    expect(res.status).toBe(200)
    expect(res.json.requests).toHaveLength(2)
    expect(res.json.requests[0]).toMatchObject({ id: amy.id, email: 'amy@example.test', note: 'Class 3B', created: T0 })
    expect(typeof res.json.requests[0].nickname).toBe('string')
    expect(res.json.requests[1]).toMatchObject({ email: 'bob@example.test', note: '' })
    await h.db.prepare('INSERT INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(bob.email, 'root@example.test', T0).run()
    expect((await h.call(amy, 'GET', '/api/admin/teacher-requests')).status).toBe(403)
    expect((await h.call(bob, 'GET', '/api/admin/teacher-requests')).status).toBe(403)
    expect((await h.call(null, 'GET', '/api/admin/teacher-requests')).status).toBe(401)
  })

  it('approve grants admin through admin_grants, closes the request, and repeating it changes nothing', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    await h.call(amy, 'POST', '/api/teacher/request', {})
    expect(await h.isAdmin(amy.email)).toBe(false)
    const a = await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/approve`)
    expect(a.status).toBe(200)
    expect(a.json).toMatchObject({ ok: true, status: 'approved' })
    expect(await h.isAdmin(amy.email)).toBe(true)
    expect((await h.call(amy, 'GET', '/api/teacher/request')).json).toEqual({ status: 'approved' })
    const me = await h.call(amy, 'GET', '/api/board/me')
    expect(me.json.canCreateGroups).toBe(true)
    expect((await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests).toEqual([])
    expect((await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/approve`)).status).toBe(200)
    expect(await h.count('admin_grants')).toBe(1)
    const row = await h.db.prepare('SELECT decided_by, decided_at FROM teacher_requests WHERE user_id = ?').bind(amy.id).first<{ decided_by: string; decided_at: number }>()
    expect(row).toEqual({ decided_by: 'root@example.test', decided_at: T0 })
  })

  it('approving someone who is already an admin only closes the request (no second grant)', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    await h.call(amy, 'POST', '/api/teacher/request', {})
    await h.db.prepare('INSERT INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(amy.email, 'someone@else.test', 1).run()
    expect((await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/approve`)).status).toBe(200)
    const g = await h.db.prepare('SELECT granted_by FROM admin_grants WHERE email = ?').bind(amy.email).first<{ granted_by: string }>()
    expect(g!.granted_by).toBe('someone@else.test')
    expect((await h.db.prepare('SELECT status FROM teacher_requests WHERE user_id = ?').bind(amy.id).first<{ status: string }>())!.status).toBe('approved')
  })

  it('decline closes the request, is idempotent, and the person can see it and ask again', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    await h.call(amy, 'POST', '/api/teacher/request', { note: 'first' })
    expect((await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/decline`)).json).toMatchObject({ ok: true, status: 'declined' })
    expect((await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/decline`)).status).toBe(200)
    expect(await h.isAdmin(amy.email)).toBe(false)
    expect((await h.call(amy, 'GET', '/api/teacher/request')).json).toMatchObject({ status: 'declined' })
    expect((await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests).toEqual([])
    const again = await h.call(amy, 'POST', '/api/teacher/request', { note: 'second' })
    expect(again.status).toBe(201)
    expect(again.json).toMatchObject({ status: 'pending', note: 'second' })
    expect((await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests).toHaveLength(1)
  })

  it('decline never undoes an approval, and a removed admin can ask again', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    await h.call(amy, 'POST', '/api/teacher/request', {})
    await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/approve`)
    expect((await h.call(root, 'POST', `/api/admin/teacher-requests/${amy.id}/decline`)).status).toBe(409)
    expect(await h.isAdmin(amy.email)).toBe(true)
    await h.call(root, 'DELETE', '/api/admin/admins', { email: amy.email })
    expect((await h.call(amy, 'GET', '/api/teacher/request')).json).toEqual({ status: 'none' })
    expect((await h.call(amy, 'POST', '/api/teacher/request', {})).status).toBe(201)
  })

  it('approve and decline are for the super admin only; unknown ids are 404', async () => {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    const bob = await h.user('bob')
    await h.call(amy, 'POST', '/api/teacher/request', {})
    for (const what of ['approve', 'decline']) {
      expect((await h.call(bob, 'POST', `/api/admin/teacher-requests/${amy.id}/${what}`)).status).toBe(403)
      expect((await h.call(amy, 'POST', `/api/admin/teacher-requests/${amy.id}/${what}`)).status).toBe(403)
      expect((await h.call(null, 'POST', `/api/admin/teacher-requests/${amy.id}/${what}`)).status).toBe(401)
      expect((await h.call(root, 'POST', `/api/admin/teacher-requests/nope/${what}`)).status).toBe(404)
      expect((await h.call(root, 'POST', `/api/admin/teacher-requests/bad%20id/${what}`)).status).toBe(400)
    }
    expect(await h.isAdmin(amy.email)).toBe(false)
    expect((await h.call(root, 'GET', '/api/admin/teacher-requests')).json.requests).toHaveLength(1)
  })

  it('needs the CSRF header on writes', async () => {
    const h = harness()
    const amy = await h.user('amy')
    const res = await worker.fetch!(new Request('https://example.test/api/teacher/request', { method: 'POST', headers: { Cookie: amy.cookie, Origin: 'https://example.test' }, body: '{}' }) as never, h.env, { waitUntil() {} } as never)
    expect(res.status).toBe(403)
  })
})

describe('validateNote', () => {
  it('accepts plain notes and rejects the rest', () => {
    expect(validateNote(undefined)).toEqual({ ok: true, value: '' })
    expect(validateNote('  Hello,   I teach Year 5 (Mandarin). ')).toEqual({ ok: true, value: 'Hello, I teach Year 5 (Mandarin).' })
    expect(validateNote('我是老师 teacher')).toMatchObject({ ok: true })
    expect(validateNote('a'.repeat(301))).toEqual({ ok: false, reason: 'length' })
    expect(validateNote('<b>x</b>')).toEqual({ ok: false, reason: 'characters' })
    expect(validateNote('\u{1F600}')).toEqual({ ok: false, reason: 'characters' })
  })
})
