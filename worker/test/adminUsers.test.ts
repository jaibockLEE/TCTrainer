import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { devOutbox } = await import('../email')
const { sqliteDb } = await import('./sqliteDb')
const { USERS_PAGE_SIZE } = await import('../routes/adminUsers')
const { generateNickname } = await import('../board/names')

import type { Env } from '../env'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0) // Sunday 2026-11-01
const WEEK = '2026-10-26'
let ip = 0

function harness() {
  const clock = { t: T0 }
  const db = sqliteDb()
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext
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
    const headers: Record<string, string> = { Origin: 'https://example.test', 'CF-Connecting-IP': '9.8.7.' + (ip++ % 200), [CSRF_HEADER]: CSRF_HEADER_VALUE }
    if (cookie) headers.Cookie = cookie
    const res = await worker.fetch!(new Request('https://example.test' + path, { method, headers, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) }) as never, env, ctx)
    await Promise.allSettled(pending.splice(0))
    return res
  }
  interface U { cookie: string; id: string; email: string }
  async function user(name: string, device = 'device-' + name.padEnd(8, 'x')): Promise<U> {
    const email = `${name}@example.test`
    const s = await raw('POST', '/api/auth/start', { email, confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    const v = await raw('POST', '/api/auth/verify', { email, code, deviceId: device })
    expect(v.status).toBe(200)
    const cookie = v.headers.get('Set-Cookie')!.split(';')[0]!
    const row = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>()
    return { cookie, id: row!.id, email }
  }
  const call = async (u: U, method: string, path: string, body?: unknown) => {
    const res = await raw(method, path, body, u.cookie)
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers }
  }
  return { clock, db, raw, user, call }
}

type H = ReturnType<typeof harness>
type U = Awaited<ReturnType<H['user']>>

beforeEach(() => { devOutbox.length = 0 })

const grantAdmin = (h: H, u: U) => h.db.prepare('INSERT OR IGNORE INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(u.email, 'root@example.test', T0).run()
async function groupOf(h: H, owner: U, name: string) {
  await grantAdmin(h, owner)
  const r = await h.call(owner, 'POST', '/api/board/groups', { name })
  expect(r.status).toBe(201)
  return { id: r.json.group.id as string, code: r.json.code as string }
}

describe('GET /api/admin/users', () => {
  it('permission matrix: super only; admins and plain users get 403, signed-out 401; always no-store', async () => {
    const h = harness()
    const [root, adm, mem] = [await h.user('root'), await h.user('adm'), await h.user('mem')]
    await grantAdmin(h, adm)
    const ok = await h.call(root, 'GET', '/api/admin/users')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('no-store')
    expect((await h.call(adm, 'GET', '/api/admin/users')).status).toBe(403)
    expect((await h.call(mem, 'GET', '/api/admin/users')).status).toBe(403)
    expect((await h.raw('GET', '/api/admin/users')).status).toBe(401)
    expect((await h.call(root, 'POST', '/api/admin/users', {})).status).not.toBe(200)
  })

  it('privacy: nobody but the super admin ever sees an email, and the refusals carry none', async () => {
    const h = harness()
    const [root, adm, mem] = [await h.user('root'), await h.user('adm'), await h.user('mem')]
    await grantAdmin(h, adm)
    for (const u of [adm, mem]) {
      const r = await h.call(u, 'GET', '/api/admin/users?query=mem')
      expect(JSON.stringify(r.json)).not.toContain('example.test')
    }
    const text = JSON.stringify((await h.call(root, 'GET', '/api/admin/users')).json)
    expect(text).toContain('mem@example.test')
    // the Worker never logs emails or the search text
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await h.call(root, 'GET', '/api/admin/users?query=secretneedle')
    const logged = JSON.stringify([...spy.mock.calls, ...warn.mock.calls, ...err.mock.calls])
    spy.mockRestore(); warn.mockRestore(); err.mockRestore()
    expect(logged).not.toContain('secretneedle')
    expect(logged).not.toContain('@example.test')
  })

  it('shows the details: role, devices, dates, nickname, age', async () => {
    const h = harness()
    const root = await h.user('root')
    const adm = await h.user('adm')
    await grantAdmin(h, adm)
    const mem = await h.user('mem', 'phone-device-1')
    await h.call(mem, 'GET', '/api/board/me') // creates the profile
    // a second device
    const s = await h.raw('POST', '/api/auth/start', { email: mem.email, confirm13: true })
    await h.raw('POST', '/api/auth/verify', { email: mem.email, code: s.headers.get('X-Dev-Code')!, deviceId: 'tablet-device-2' })
    h.clock.t = T0 + 3 * 86_400_000
    const r = await h.call(root, 'GET', '/api/admin/users')
    expect(r.json).toMatchObject({ page: 1, pageSize: USERS_PAGE_SIZE, total: 3, sort: 'newest' })
    const by = Object.fromEntries(r.json.users.map((u: { email: string }) => [u.email, u]))
    expect(by['root@example.test'].role).toBe('super')
    expect(by['adm@example.test'].role).toBe('admin')
    const m = by['mem@example.test']
    expect(m).toMatchObject({ role: 'user', deviceCount: 2, accountAgeDays: 3, boardStatus: 'no_group', groups: [], teacherRequest: null, nickname: generateNickname(mem.id) })
    expect(typeof m.created).toBe('number')
    expect(typeof m.lastActive).toBe('number')
  })

  it('orders newest first, or by last activity', async () => {
    const h = harness()
    const root = await h.user('root')
    const [a, b, c] = [await h.user('aaa'), await h.user('bbb'), await h.user('ccc')]
    const emails = (r: { json: { users: { email: string }[] } }) => r.json.users.map((u) => u.email.split('@')[0])
    expect(emails(await h.call(root, 'GET', '/api/admin/users'))).toEqual(['ccc', 'bbb', 'aaa', 'root'])
    await h.db.prepare('UPDATE users SET last_active = ? WHERE id = ?').bind(T0 + 5000, a.id).run()
    await h.db.prepare('UPDATE users SET last_active = ? WHERE id = ?').bind(T0 + 9000, b.id).run()
    expect(emails(await h.call(root, 'GET', '/api/admin/users?sort=active'))).toEqual(['bbb', 'aaa', 'ccc', 'root'])
    void c
  })

  it('paginates server-side, 50 per page, with a stable total and no overlap', async () => {
    const h = harness()
    const root = await h.user('root')
    for (let i = 0; i < USERS_PAGE_SIZE + 4; i++) {
      await h.db.prepare('INSERT INTO users (id, email, created, last_active) VALUES (?, ?, ?, ?)').bind('bulk' + i, `bulk${i}@example.test`, T0, T0).run()
    }
    const p1 = await h.call(root, 'GET', '/api/admin/users')
    const p2 = await h.call(root, 'GET', '/api/admin/users?page=2')
    expect(p1.json.users).toHaveLength(USERS_PAGE_SIZE)
    expect(p2.json.users).toHaveLength(5)
    expect(p1.json.total).toBe(USERS_PAGE_SIZE + 5)
    expect(p2.json.page).toBe(2)
    const ids = new Set([...p1.json.users, ...p2.json.users].map((u: { id: string }) => u.id))
    expect(ids.size).toBe(USERS_PAGE_SIZE + 5)
    expect((await h.call(root, 'GET', '/api/admin/users?page=3')).json.users).toEqual([])
    // junk page numbers fall back to page 1
    expect((await h.call(root, 'GET', '/api/admin/users?page=abc')).json.page).toBe(1)
    expect((await h.call(root, 'GET', '/api/admin/users?page=-4')).json.page).toBe(1)
  })

  it('searches by email or nickname, treats % and _ literally, and keeps the total of the match', async () => {
    const h = harness()
    const root = await h.user('root')
    const [ann, bob] = [await h.user('annsmith'), await h.user('bobjones')]
    await h.call(ann, 'GET', '/api/board/me')
    await h.db.prepare("UPDATE profiles SET custom_nick = 'Sunny Day' WHERE user_id = ?").bind(ann.id).run()
    const q = async (s: string) => (await h.call(root, 'GET', '/api/admin/users?query=' + encodeURIComponent(s))).json
    expect((await q('smith')).users.map((u: { id: string }) => u.id)).toEqual([ann.id])
    expect((await q('SUNNY')).users.map((u: { id: string }) => u.id)).toEqual([ann.id])
    expect((await q('bobj')).users.map((u: { id: string }) => u.id)).toEqual([bob.id])
    expect((await q('bob%')).total).toBe(0)
    expect((await q('b_b')).total).toBe(0) // underscore is not a wildcard
    expect((await q('zzz')).users).toEqual([])
    expect((await q('example.test')).total).toBe(3)
  })

  it('lists group memberships with name, role, member count and why the person is (not) on the board', async () => {
    const h = harness()
    const root = await h.user('root')
    const [owner, m1, m2, m3] = [await h.user('owner'), await h.user('mem1'), await h.user('mem2'), await h.user('mem3')]
    const g = await groupOf(h, owner, 'Class 1A')
    for (const u of [m1, m2, m3]) await h.call(u, 'POST', '/api/board/join', { code: g.code })
    const set = (u: U, xp: number, flagged: number) =>
      h.db.prepare('INSERT OR REPLACE INTO weekly_scores (user_id, week, xp, active_days, flagged, updated) VALUES (?, ?, ?, 1, ?, ?)').bind(u.id, WEEK, xp, flagged, T0).run()
    await set(m1, 90, 0)
    await set(m2, 9999, 1)
    await h.db.prepare('DELETE FROM weekly_scores WHERE user_id = ?').bind(m3.id).run()
    await h.db.prepare('DELETE FROM profiles WHERE user_id = ?').bind(m3.id).run()
    const r = await h.call(root, 'GET', '/api/admin/users?query=mem')
    const by = Object.fromEntries(r.json.users.map((u: { email: string }) => [u.email.split('@')[0], u]))
    expect(by.mem1.groups).toEqual([{ id: g.id, name: 'Class 1A', role: 'member', memberCount: 4, standing: 'listed' }])
    expect(by.mem1.boardStatus).toBe('listed')
    expect(by.mem2.groups[0].standing).toBe('hidden_flagged')
    expect(by.mem2.boardStatus).toBe('hidden_flagged')
    expect(by.mem3.groups[0].standing).toBe('listed_no_profile')
    expect(by.mem3.boardStatus).toBe('listed')
    const own = (await h.call(root, 'GET', '/api/admin/users?query=owner')).json.users[0]
    expect(own.groups[0]).toMatchObject({ role: 'owner', name: 'Class 1A' })
    // no score row, with a profile: listed with 0 XP
    await h.call(m3, 'GET', '/api/board/me')
    const again = (await h.call(root, 'GET', '/api/admin/users?query=mem3')).json.users[0]
    expect(again.groups[0].standing).toBe('listed_no_score')
    // agreement with what the board itself shows the others
    const board = await h.call(owner, 'GET', `/api/board?group=${g.id}`)
    expect(board.json.group).toMatchObject({ memberCount: 4, shownCount: 3 })
  })

  it('includes the teacher-request status', async () => {
    const h = harness()
    const root = await h.user('root')
    const t = await h.user('teach')
    const asked = await h.call(t, 'POST', '/api/teacher/request', { note: 'I teach' })
    expect(asked.status).toBeLessThan(300)
    const u = (await h.call(root, 'GET', '/api/admin/users?query=teach')).json.users[0]
    expect(u.teacherRequest).toMatchObject({ status: 'pending' })
  })
})
