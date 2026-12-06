import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE, pageNumber } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { devOutbox } = await import('../email')
const { sqliteDb } = await import('./sqliteDb')
const { CODE_ALPHABET, MEMBER_CAP, JOIN_TRIES_PER_HOUR } = await import('../routes/board')
const { generateNickname, AVATARS } = await import('../board/names')

import type { Env } from '../env'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0) // Sunday 2026-11-01
const WEEK = '2026-10-26' // its Monday
const HOUR = 3600_000

let ipCounter = 0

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
    FEATURE_LEADERBOARD: '1',
    ENVIRONMENT: 'dev',
    SUPER_ADMIN_EMAIL: 'Root@Example.test',
    DAILY_SEND_LIMIT: '1000', // big groups sign up more new accounts in one day than the default share for new addresses (40)
    AUTH_SECRET: 'test-secret-test-secret-test-secret-123456',
    TEST_DB: db,
    TEST_NOW: () => clock.t,
    ...extra,
  } as Env
  async function raw(method: string, path: string, body?: unknown, cookie?: string, noCsrf = false) {
    const headers: Record<string, string> = { Origin: 'https://example.test', 'CF-Connecting-IP': '9.9.9.' + (ipCounter++ % 200) }
    if (!noCsrf) headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (cookie) headers.Cookie = cookie
    const res = await worker.fetch!(new Request('https://example.test' + path, { method, headers, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) }) as never, env, ctx)
    await Promise.allSettled(pending.splice(0))
    return res
  }
  interface U { cookie: string; id: string; email: string }
  // Generated nicknames come from the random user id, so two accounts in one test can share one (a small but real
  // chance). Tests find members by that nickname, so an account whose nickname is already taken is replaced by another.
  const nicknamesTaken = new Set<string>()
  async function user(name: string): Promise<U> {
    for (let i = 0; i < 20; i++) {
      const u = await signUp(i === 0 ? name : `${name}-${i}`)
      const nick = generateNickname(u.id)
      if (!nicknamesTaken.has(nick)) { nicknamesTaken.add(nick); return u }
    }
    throw new Error('could not make a test account with a unique nickname')
  }
  async function signUp(name: string): Promise<U> {
    const email = `${name}@example.test`
    const s = await raw('POST', '/api/auth/start', { email, confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    const v = await raw('POST', '/api/auth/verify', { email, code, deviceId: 'device-' + name.padEnd(8, 'x') })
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
  const setScore = (u: U, week: string, xp: number, active: number, flagged = 0) =>
    db.prepare('INSERT OR REPLACE INTO weekly_scores (user_id, week, xp, active_days, flagged, updated) VALUES (?, ?, ?, ?, ?, ?)').bind(u.id, week, xp, active, flagged, T0).run()
  /** Makes the user visible. */
  const optIn = (u: U, extra: object = {}) => call(u, 'PUT', '/api/board/profile', { visible: true, ...extra })
  const count = async (sql: string, ...v: (string | number)[]) => (await db.prepare(sql).bind(...v).first<{ n: number }>())!.n
  /** Gives the user the admin role (what the super admin's grant endpoint does). */
  const grantAdmin = (u: U) => db.prepare('INSERT OR IGNORE INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(u.email, 'root@example.test', T0).run()
  return { clock, db, env, raw, user, call, setScore, optIn, count, grantAdmin }
}

beforeEach(() => { devOutbox.length = 0 })

async function groupOf(h: ReturnType<typeof harness>, owner: Awaited<ReturnType<ReturnType<typeof harness>['user']>>, name = 'Class 1A') {
  await h.grantAdmin(owner)
  const r = await h.call(owner, 'POST', '/api/board/groups', { name })
  expect(r.status).toBe(201)
  return { id: r.json.group.id as string, code: r.json.code as string }
}

describe('feature flag and sessions', () => {
  it('answers 404 when the leaderboard flag is off, even for signed-in users', async () => {
    const h = harness({ FEATURE_LEADERBOARD: undefined })
    const u = await h.user('ann')
    for (const [m, p] of [['GET', '/api/board/me'], ['GET', '/api/board?group=x'], ['POST', '/api/board/join'], ['PUT', '/api/board/profile']] as const) {
      expect((await h.call(u, m, p, {})).status).toBe(404)
    }
  })

  it('requires a session (401) and the CSRF header on mutations', async () => {
    const h = harness()
    expect((await h.raw('GET', '/api/board/me')).status).toBe(401)
    const u = await h.user('ann')
    expect((await h.raw('POST', '/api/board/groups', { name: 'Hello' }, u.cookie, true)).status).toBe(403)
  })
})

describe('profile', () => {
  it('creates a default profile lazily with a generated nickname and no email', async () => {
    const h = harness()
    const u = await h.user('ann')
    expect(await h.count('SELECT COUNT(*) AS n FROM profiles')).toBe(0)
    const r = await h.call(u, 'GET', '/api/board/me')
    expect(r.status).toBe(200)
    expect(r.json.profile).toMatchObject({ nickname: generateNickname(u.id), customNamesAllowed: false })
    expect(r.json.profile).not.toHaveProperty('visible')
    expect(r.json.profile).not.toHaveProperty('showRank')
    expect(AVATARS).toContain(r.json.profile.avatar)
    expect(r.json.groups).toEqual([])
    expect(JSON.stringify(r.json)).not.toContain('example.test')
    expect(JSON.stringify(r.json)).not.toContain(u.id)
    expect(await h.count('SELECT COUNT(*) AS n FROM profiles')).toBe(1)
  })

  it('has no visibility or rank settings any more: old fields are ignored, avatar changes still work', async () => {
    const h = harness()
    const u = await h.user('ann')
    const r = await h.call(u, 'PUT', '/api/board/profile', { visible: false, showRank: false })
    expect(r.status).toBe(200)
    expect(r.json.profile).not.toHaveProperty('visible')
    expect(r.json.profile).not.toHaveProperty('showRank')
    expect((await h.call(u, 'PUT', '/api/board/profile', { avatar: 'not-an-avatar' })).status).toBe(400)
    expect((await h.call(u, 'PUT', '/api/board/profile', { avatar: AVATARS[3] })).json.profile.avatar).toBe(AVATARS[3])
  })

  it('refuses custom nicknames unless ALLOW_CUSTOM_NAMES is 1, then validates them', async () => {
    const off = harness()
    const a = await off.user('ann')
    expect((await off.call(a, 'PUT', '/api/board/profile', { nickname: 'Annie' })).status).toBe(400)
    expect((await off.call(a, 'PUT', '/api/board/profile', { nickname: null })).status).toBe(200)

    const on = harness({ ALLOW_CUSTOM_NAMES: '1' })
    const b = await on.user('bob')
    expect((await on.call(b, 'PUT', '/api/board/profile', { nickname: 'Annie  Lee ' })).json.profile).toMatchObject({ nickname: 'Annie Lee', customNickname: true })
    expect((await on.call(b, 'PUT', '/api/board/profile', { nickname: 'f u c k' })).status).toBe(400)
    expect((await on.call(b, 'PUT', '/api/board/profile', { nickname: 'Admin' })).status).toBe(400)
    expect((await on.call(b, 'PUT', '/api/board/profile', { nickname: 'x' })).status).toBe(400)
    expect((await on.call(b, 'PUT', '/api/board/profile', { nickname: '' })).json.profile).toMatchObject({ customNickname: false, nickname: generateNickname(b.id) })
  })
})

describe('group lifecycle', () => {
  it('creates a group, returns the code once, stores only a hash, and makes the creator owner', async () => {
    const h = harness()
    const u = await h.user('ann')
    const { id, code } = await groupOf(h, u)
    expect(code).toHaveLength(8)
    expect([...code].every((c) => CODE_ALPHABET.includes(c))).toBe(true)
    const row = await h.db.prepare('SELECT code_hash FROM groups WHERE id = ?').bind(id).first<{ code_hash: string }>()
    expect(row!.code_hash).not.toContain(code)
    const me = await h.call(u, 'GET', '/api/board/me')
    expect(me.json.groups).toEqual([{ id, name: 'Class 1A', role: 'owner', memberCount: 1, canManage: true, focus: { enabled: false, lessons: [] } }])
    expect(JSON.stringify(me.json)).not.toContain(code)
  })

  it('validates group names and caps groups per user', async () => {
    const h = harness()
    const u = await h.user('ann')
    await h.grantAdmin(u)
    expect((await h.call(u, 'POST', '/api/board/groups', { name: 'x' })).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/board/groups', { name: 'shit club' })).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/board/groups', {})).status).toBe(400)
    expect((await h.call(u, 'POST', '/api/board/groups', { name: "Teacher Li's class" })).status).toBe(400) // apostrophe is not allowed
    expect((await h.call(u, 'POST', '/api/board/groups', { name: 'Teacher Li class' })).status).toBe(201)
    for (let i = 0; i < 4; i++) expect((await h.call(u, 'POST', '/api/board/groups', { name: 'Group ' + i })).status).toBe(201)
    const sixth = await h.call(u, 'POST', '/api/board/groups', { name: 'One more' })
    expect(sixth.status).toBe(409)
  })

  describe('members are always shown to their group', () => {
    const me = async (h: ReturnType<typeof harness>, u: Awaited<ReturnType<ReturnType<typeof harness>['user']>>) => (await h.call(u, 'GET', '/api/board/me')).json.profile
    const board = async (h: ReturnType<typeof harness>, u: Awaited<ReturnType<ReturnType<typeof harness>['user']>>, id: string) =>
      (await h.call(u, 'GET', `/api/board?group=${id}`)).json

    it('creating and joining store opted_in = 1; the board lists both with ranks', async () => {
      const h = harness()
      const [o, m] = [await h.user('owner'), await h.user('mem')]
      const { id, code } = await groupOf(h, o)
      expect((await h.call(m, 'POST', '/api/board/join', { code })).status).toBe(200)
      for (const u of [o, m]) expect(await h.count('SELECT opted_in AS n FROM profiles WHERE user_id = ?', u.id)).toBe(1)
      const b = await board(h, o, id)
      expect(b.rows).toHaveLength(2)
      expect(b.rows.every((r: { rank: number }) => typeof r.rank === 'number')).toBe(true)
      expect(b.group).toMatchObject({ memberCount: 2, shownCount: 2 })
      expect(JSON.stringify(await me(h, m))).not.toContain('visible')
    })

    it('a join body with visible:false (an old client) changes nothing: the member is still listed', async () => {
      const h = harness()
      const [o, m] = [await h.user('owner'), await h.user('mem')]
      const { id, code } = await groupOf(h, o)
      expect((await h.call(m, 'POST', '/api/board/join', { code, visible: false })).status).toBe(200)
      expect(await h.count('SELECT opted_in AS n FROM profiles WHERE user_id = ?', m.id)).toBe(1)
      expect((await board(h, o, id)).rows).toHaveLength(2)
    })

    it('legacy opted_in = 0 / hide_rank = 1 rows are ignored by the board', async () => {
      const h = harness()
      const [o, m] = [await h.user('owner'), await h.user('mem')]
      const { id, code } = await groupOf(h, o)
      await h.call(m, 'POST', '/api/board/join', { code })
      await h.db.prepare('UPDATE profiles SET opted_in = 0, hide_rank = 1').run()
      await h.setScore(o, WEEK, 50, 1)
      await h.setScore(m, WEEK, 80, 2)
      const b = await board(h, m, id)
      expect(b.rows.map((r: { xp: number }) => r.xp)).toEqual([80, 50])
      expect(b.rows.map((r: { rank: number }) => r.rank)).toEqual([1, 2])
      expect(b.me).toMatchObject({ xp: 80, rank: 1 })
      expect((await board(h, o, id)).rows).toHaveLength(2)
    })

    it('leaving every group keeps the profile as it was', async () => {
      const h = harness()
      const [o, m] = [await h.user('owner'), await h.user('mem')]
      const { id, code } = await groupOf(h, o)
      await h.call(m, 'POST', '/api/board/join', { code })
      await h.call(m, 'POST', `/api/board/groups/${id}/leave`)
      expect(await h.count('SELECT COUNT(*) AS n FROM profiles WHERE user_id = ?', m.id)).toBe(1)
    })
  })

  it('joins with the code (case/space tolerant), is idempotent, and never leaks the code or ids of others', async () => {
    const h = harness()
    const [o, m] = [await h.user('owner'), await h.user('mem')]
    const { id, code } = await groupOf(h, o)
    const j = await h.call(m, 'POST', '/api/board/join', { code: code.toLowerCase().slice(0, 4) + ' ' + code.slice(4) })
    expect(j.status).toBe(200)
    expect(j.json.group).toEqual({ id, name: 'Class 1A', role: 'member', memberCount: 2 })
    const again = await h.call(m, 'POST', '/api/board/join', { code })
    expect(again.status).toBe(200)
    expect(again.json.group.memberCount).toBe(2)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ?', id)).toBe(2)
  })

  it('gives one constant error for every bad code', async () => {
    const h = harness()
    const [o, m] = [await h.user('owner'), await h.user('mem')]
    await groupOf(h, o)
    const answers = []
    for (const code of ['ZZZZZZZZ', 'short', '', 'ABCDEFG0', 12345 as unknown as string]) {
      const r = await h.call(m, 'POST', '/api/board/join', { code })
      answers.push([r.status, JSON.stringify(r.json)])
    }
    expect(new Set(answers.map((a) => a.join('|'))).size).toBe(1)
    expect(answers[0]![0]).toBe(400)
  })

  it('rate limits join attempts per user per hour, and resets after the hour', async () => {
    const h = harness()
    const m = await h.user('mem')
    for (let i = 0; i < JOIN_TRIES_PER_HOUR; i++) expect((await h.call(m, 'POST', '/api/board/join', { code: 'ZZZZZZZZ' })).status).toBe(400)
    expect((await h.call(m, 'POST', '/api/board/join', { code: 'ZZZZZZZZ' })).status).toBe(429)
    const other = await h.user('other')
    expect((await h.call(other, 'POST', '/api/board/join', { code: 'ZZZZZZZZ' })).status).toBe(400)
    h.clock.t += HOUR
    expect((await h.call(m, 'POST', '/api/board/join', { code: 'ZZZZZZZZ' })).status).toBe(400)
  })

  it('enforces the member cap of 60', async () => {
    const h = harness()
    const o = await h.user('owner')
    const { id, code } = await groupOf(h, o)
    // 58 more members straight in the database (cheap), then real joins
    const stmts = []
    for (let i = 0; i < MEMBER_CAP - 2; i++) {
      stmts.push(h.db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, 0)').bind('u' + i, `u${i}@x.test`))
      stmts.push(h.db.prepare("INSERT INTO memberships (group_id, user_id, joined, role) VALUES (?, ?, 1, 'member')").bind(id, 'u' + i))
    }
    await h.db.batch(stmts)
    const a = await h.user('a')
    const b = await h.user('b')
    expect((await h.call(a, 'POST', '/api/board/join', { code })).status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ?', id)).toBe(60)
    const full = await h.call(b, 'POST', '/api/board/join', { code })
    expect(full.status).toBe(409)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ?', id)).toBe(60)
    // an existing member can still re-join (idempotent)
    expect((await h.call(a, 'POST', '/api/board/join', { code })).status).toBe(200)
  })

  it('caps the groups a user can join too', async () => {
    const h = harness()
    const m = await h.user('mem')
    for (let i = 0; i < 5; i++) {
      const o = await h.user('o' + i)
      const { code } = await groupOf(h, o, 'Group ' + i)
      expect((await h.call(m, 'POST', '/api/board/join', { code })).status).toBe(200)
    }
    const o6 = await h.user('o6')
    const { code } = await groupOf(h, o6, 'Group six')
    expect((await h.call(m, 'POST', '/api/board/join', { code })).status).toBe(409)
  })

  it('rotating the code invalidates the old one; only the owner may rotate', async () => {
    const h = harness()
    const [o, m, x] = [await h.user('owner'), await h.user('mem'), await h.user('late')]
    const { id, code } = await groupOf(h, o)
    expect((await h.call(m, 'POST', '/api/board/join', { code })).status).toBe(200)
    expect((await h.call(m, 'POST', `/api/board/groups/${id}/rotate-code`)).status).toBe(403)
    const r = await h.call(o, 'POST', `/api/board/groups/${id}/rotate-code`)
    expect(r.status).toBe(200)
    expect(r.json.code).toMatch(/^[A-Z2-9]{8}$/)
    expect(r.json.code).not.toBe(code)
    expect((await h.call(x, 'POST', '/api/board/join', { code })).status).toBe(400)
    expect((await h.call(x, 'POST', '/api/board/join', { code: r.json.code })).status).toBe(200)
  })

  it('lets the owner remove a member by key (not themselves); a removed member loses access at once', async () => {
    const h = harness()
    const [o, m] = [await h.user('owner'), await h.user('mem')]
    const { id, code } = await groupOf(h, o)
    await h.call(m, 'POST', '/api/board/join', { code })
    await h.optIn(m)
    const list = await h.call(o, 'GET', `/api/board/groups/${id}/members`)
    expect(list.json.members).toHaveLength(2)
    expect(JSON.stringify(list.json)).not.toContain(m.id)
    expect(JSON.stringify(list.json)).not.toContain('example.test')
    const memKey = list.json.members.find((x: { isMe: boolean }) => !x.isMe).key
    const ownKey = list.json.members.find((x: { isMe: boolean }) => x.isMe).key
    expect((await h.call(m, 'GET', `/api/board/groups/${id}/members`)).status).toBe(403)
    expect((await h.call(m, 'DELETE', `/api/board/groups/${id}/members/${ownKey}`)).status).toBe(403)
    expect((await h.call(o, 'DELETE', `/api/board/groups/${id}/members/${ownKey}`)).status).toBe(400)
    expect((await h.call(o, 'DELETE', `/api/board/groups/${id}/members/0123456789abcdef`)).status).toBe(404)
    expect((await h.call(o, 'DELETE', `/api/board/groups/${id}/members/${memKey}`)).status).toBe(200)
    expect((await h.call(m, 'GET', `/api/board?group=${id}`)).status).toBe(403)
    expect((await h.call(m, 'GET', '/api/board/me')).json.groups).toEqual([])
  })

  it('lets a member leave at any time; the owner leaving hands the group on, the last one out deletes it', async () => {
    const h = harness()
    const [o, m] = [await h.user('owner'), await h.user('mem')]
    const { id, code } = await groupOf(h, o)
    await h.call(m, 'POST', '/api/board/join', { code })
    expect((await h.call(m, 'POST', `/api/board/groups/${id}/leave`)).status).toBe(200)
    expect((await h.call(m, 'GET', `/api/board?group=${id}`)).status).toBe(403)
    await h.call(m, 'POST', '/api/board/join', { code })
    expect((await h.call(o, 'POST', `/api/board/groups/${id}/leave`)).status).toBe(200)
    expect((await h.call(m, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ id, role: 'owner' })
    expect((await h.call(m, 'POST', `/api/board/groups/${id}/leave`)).status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM groups')).toBe(0)
  })

  it('answers 403 for non-members of a real group and 404 for unknown groups', async () => {
    const h = harness()
    const [o, x] = [await h.user('owner'), await h.user('stranger')]
    const { id } = await groupOf(h, o)
    expect((await h.call(x, 'GET', `/api/board?group=${id}`)).status).toBe(403)
    expect((await h.call(x, 'POST', `/api/board/groups/${id}/leave`)).status).toBe(403)
    expect((await h.call(x, 'POST', `/api/board/groups/${id}/rotate-code`)).status).toBe(403)
    expect((await h.call(x, 'POST', `/api/board/groups/${id}/report`, { key: '0123456789abcdef' })).status).toBe(403)
    expect((await h.call(x, 'GET', '/api/board?group=doesnotexist123')).status).toBe(404)
    expect((await h.call(x, 'GET', '/api/board')).status).toBe(404)
    expect((await h.call(x, 'POST', '/api/board/groups/doesnotexist123/leave')).status).toBe(404)
  })
})

describe('the board', () => {
  async function setup(n: number) {
    const h = harness()
    const owner = await h.user('u0')
    const { id, code } = await groupOf(h, owner)
    const users = [owner]
    for (let i = 1; i < n; i++) {
      const u = await h.user('u' + i)
      await h.call(u, 'POST', '/api/board/join', { code })
      users.push(u)
    }
    return { h, id, code, users }
  }
  const board = (h: ReturnType<typeof harness>, u: Awaited<ReturnType<ReturnType<typeof harness>['user']>>, id: string, qs = '') =>
    h.call(u, 'GET', `/api/board?group=${id}${qs}`)

  it('lists every member with a rank and never an id or email; the response is private and always revalidated', async () => {
    const { h, id, users } = await setup(3)
    const [a, b, c] = users as [typeof users[0], typeof users[0], typeof users[0]]
    await h.setScore(a, WEEK, 100, 2); await h.setScore(b, WEEK, 300, 3); await h.setScore(c, WEEK, 900, 5)
    const r = await board(h, a, id)
    expect(r.status).toBe(200)
    expect(r.headers.get('Cache-Control')).toBe('private, no-cache')
    expect(r.json.rows.map((x: { xp: number }) => x.xp)).toEqual([900, 300, 100])
    expect(r.json.rows.map((x: { rank: number }) => x.rank)).toEqual([1, 2, 3])
    expect(r.json).toMatchObject({ group: { id, name: 'Class 1A', memberCount: 3 }, week: WEEK, view: 'xp', generatedAt: T0 })
    expect(r.json.me).toMatchObject({ xp: 100, rank: 3 })
    expect(r.json.me).not.toHaveProperty('visible')
    expect(r.json.me).not.toHaveProperty('showRank')
    const text = JSON.stringify(r.json)
    for (const u of users) { expect(text).not.toContain(u.id); expect(text).not.toContain(u.email) }
  })

  it('lists flagged users for everyone, with their score as stored, and never mentions a flag on the board', async () => {
    const { h, id, users } = await setup(3)
    const [a, b, c] = users as [typeof users[0], typeof users[0], typeof users[0]]
    for (const u of users) await h.optIn(u)
    await h.setScore(a, WEEK, 100, 2); await h.setScore(b, WEEK, 50, 1); await h.setScore(c, WEEK, 9999, 7, 1)
    const others = await board(h, a, id)
    expect(others.json.rows.map((x: { xp: number }) => x.xp)).toEqual([9999, 100, 50])
    expect(others.json.group).toMatchObject({ memberCount: 3, shownCount: 3 })
    const self = await board(h, c, id)
    expect(self.json.rows.map((x: { xp: number }) => x.xp)).toEqual([9999, 100, 50])
    expect(self.json.me.rank).toBe(1)
    expect(JSON.stringify(self.json).toLowerCase()).not.toContain('flag')
    expect(JSON.stringify(others.json).toLowerCase()).not.toContain('flag')
  })

  it('orders the steady view by active days then xp', async () => {
    const { h, id, users } = await setup(3)
    const [a, b, c] = users as [typeof users[0], typeof users[0], typeof users[0]]
    for (const u of users) await h.optIn(u)
    await h.setScore(a, WEEK, 900, 2); await h.setScore(b, WEEK, 100, 6); await h.setScore(c, WEEK, 300, 6)
    const xp = await board(h, a, id)
    expect(xp.json.rows.map((x: { xp: number }) => x.xp)).toEqual([900, 300, 100])
    const steady = await board(h, a, id, '&view=steady')
    expect(steady.json.view).toBe('steady')
    expect(steady.json.rows.map((x: { xp: number }) => x.xp)).toEqual([300, 100, 900])
    expect((await board(h, a, id, '&view=bogus')).status).toBe(400)
  })

  it('gives tied people the same rank', async () => {
    const { h, id, users } = await setup(4)
    for (const u of users) await h.optIn(u)
    await h.setScore(users[0]!, WEEK, 500, 3); await h.setScore(users[1]!, WEEK, 500, 3)
    await h.setScore(users[2]!, WEEK, 500, 2); await h.setScore(users[3]!, WEEK, 10, 1)
    const r = await board(h, users[3]!, id)
    expect(r.json.rows.map((x: { rank: number }) => x.rank)).toEqual([1, 1, 3, 4])
    expect(r.json.me.rank).toBe(4)
  })

  describe('every listed member is sent, not just a top 10', () => {
    async function crowd(n = 15) {
      const s = await setup(n)
      for (let i = 0; i < n; i++) await s.h.setScore(s.users[i]!, WEEK, 1000 - i * 10, 3)
      return s
    }
    it('a member ranked first sees all 15 members', async () => {
      const { h, id, users } = await crowd()
      const r = await board(h, users[0]!, id)
      expect(r.json.rows.map((x: { rank: number }) => x.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
      expect(r.json.rows.filter((x: { isMe: boolean }) => x.isMe)).toHaveLength(1)
      expect(r.json.group).toMatchObject({ memberCount: 15, shownCount: 15 })
    })
    it('a member ranked last sees everyone too, and the same rows as the first', async () => {
      const { h, id, users } = await crowd()
      const first = await board(h, users[0]!, id)
      const last = await board(h, users[14]!, id)
      expect(last.json.rows).toHaveLength(15)
      expect(last.json.me.rank).toBe(15)
      const strip = (j: { rows: { key: string; rank: number }[] }) => j.rows.map((x) => [x.key, x.rank])
      expect(strip(last.json)).toEqual(strip(first.json))
    })
    it('a full group (MEMBER_CAP) lists every member', async () => {
      const { h, id, users } = await crowd(MEMBER_CAP)
      const r = await board(h, users[MEMBER_CAP - 1]!, id)
      expect(r.json.rows).toHaveLength(MEMBER_CAP)
      expect(r.json.group).toMatchObject({ memberCount: MEMBER_CAP, shownCount: MEMBER_CAP })
    }, 120_000)
    it('the steady view lists everyone too, including members with 0 days', async () => {
      const { h, id, users } = await crowd(12)
      const r = await board(h, users[5]!, id, '&view=steady')
      expect(r.json.rows).toHaveLength(12)
    })
    it('with ties, ranks are shared and nobody is dropped', async () => {
      const { h, id, users } = await crowd(12)
      for (const i of [3, 4, 5]) await h.setScore(users[i]!, WEEK, 960, 3)
      const r = await board(h, users[11]!, id)
      expect(r.json.rows).toHaveLength(12)
      const ranks = r.json.rows.map((x: { rank: number }) => x.rank)
      expect(ranks.slice(3, 6)).toEqual([4, 4, 4])
      expect(ranks[6]).toBe(7)
    })
  })

  describe('member visibility: every non-flagged member always appears', () => {
    const rowsOf = (r: { json: { rows: { nickname: string; xp: number }[] } }) => r.json.rows
    it('a member with no profile row is listed with a generated nickname and 0 XP', async () => {
      const { h, id, users } = await setup(3)
      const ghost = users[2]!
      await h.db.prepare('DELETE FROM profiles WHERE user_id = ?').bind(ghost.id).run()
      const r = await board(h, users[0]!, id)
      expect(r.json.rows).toHaveLength(3)
      expect(rowsOf(r).map((x) => x.nickname)).toContain(generateNickname(ghost.id))
      expect(r.json.group).toMatchObject({ memberCount: 3, shownCount: 3 })
      const list = await h.call(users[0]!, 'GET', `/api/board/groups/${id}/members`)
      expect(list.json.members).toHaveLength(3)
    })
    it('a member with no score row is listed with 0 XP in every view and in past weeks', async () => {
      const { h, id, users } = await setup(3)
      await h.setScore(users[0]!, WEEK, 40, 2)
      await h.db.prepare('DELETE FROM weekly_scores WHERE user_id = ?').bind(users[2]!.id).run()
      for (const qs of ['', '&view=steady', '&week=2026-10-19']) {
        const r = await board(h, users[0]!, id, qs)
        expect(r.json.rows, qs).toHaveLength(3)
      }
      const r = await board(h, users[0]!, id)
      expect(rowsOf(r).filter((x) => x.xp === 0)).toHaveLength(2)
    })
    it('legacy opted_in = 0 and hide_rank = 1 never hide a member', async () => {
      const { h, id, users } = await setup(3)
      await h.db.prepare('UPDATE profiles SET opted_in = 0, hide_rank = 1').run()
      const r = await board(h, users[0]!, id)
      expect(r.json.rows).toHaveLength(3)
      expect(r.json.rows.every((x: { rank: number }) => typeof x.rank === 'number')).toBe(true)
    })
    it('identical nicknames are told apart instead of merged', async () => {
      const { h, id, users } = await setup(3)
      await h.db.prepare("UPDATE profiles SET nickname = 'Same Name', custom_nick = NULL").run()
      const r = await board(h, users[0]!, id)
      expect(rowsOf(r).map((x) => x.nickname).sort()).toEqual(['Same Name', 'Same Name 2', 'Same Name 3'])
    })
    it('a flagged member is listed for everyone, in every view; the counts agree with the rows; admins see a "score under review" note', async () => {
      const { h, id, users } = await setup(4)
      await h.setScore(users[3]!, WEEK, 9999, 7, 1)
      for (const qs of ['', '&view=steady']) {
        const others = await board(h, users[0]!, id, qs)
        expect(others.json.rows, qs).toHaveLength(4)
        expect(others.json.group).toMatchObject({ memberCount: 4, shownCount: 4 })
      }
      const self = await board(h, users[3]!, id)
      expect(self.json.rows).toHaveLength(4)
      expect(self.json.me.rank).toBe(1)
      // flagged only for another week: the same
      await h.setScore(users[2]!, '2026-10-19', 5, 1, 1)
      expect((await board(h, users[0]!, id)).json.rows).toHaveLength(4)
      // the admin member list shows everyone, and marks only the flagged one as under review
      const list = (await h.call(users[0]!, 'GET', `/api/board/groups/${id}/members`)).json.members as { underReview: boolean }[]
      expect(list).toHaveLength(4)
      expect(list.filter((m) => m.underReview)).toHaveLength(1)
    })
    it('the owner (super admin) is never marked under review, even with a flagged row', async () => {
      const h = harness()
      const [root, mem] = [await h.user('root'), await h.user('mem')]
      const { id, code } = await groupOf(h, root)
      await h.call(mem, 'POST', '/api/board/join', { code })
      await h.setScore(root, WEEK, 9999, 7, 1)
      await h.setScore(mem, WEEK, 9999, 7, 1)
      const list = (await h.call(root, 'GET', `/api/board/groups/${id}/members`)).json.members as { isMe: boolean; underReview: boolean }[]
      expect(list.find((m) => m.isMe)!.underReview).toBe(false)
      expect(list.find((m) => !m.isMe)!.underReview).toBe(true)
      expect((await board(h, mem, id)).json.rows).toHaveLength(2)
    })
    it('the focus view lists members with no focus XP too, and an empty focus board still reports the real member count', async () => {
      const { h, id, users } = await setup(3)
      const off = await board(h, users[0]!, id, '&view=focus')
      expect(off.json.rows).toEqual([])
      expect(off.json.group.memberCount).toBe(3)
      await h.call(users[0]!, 'PUT', `/api/board/groups/${id}/focus`, { enabled: true, lessons: ['1-1'] })
      const on = await board(h, users[1]!, id, '&view=focus')
      expect(on.json.rows).toHaveLength(3)
      expect(on.json.rows.every((x: { xp: number }) => x.xp === 0)).toBe(true)
    })
  })

  it('defaults to the current Monday, allows 8 weeks back, rejects the rest', async () => {
    const { h, id, users } = await setup(2)
    const a = users[0]!
    await h.optIn(a)
    await h.setScore(a, '2026-09-07', 42, 2) // 7 weeks before 2026-10-26? (that is 7 weeks)
    expect((await board(h, a, id)).json.week).toBe(WEEK)
    expect((await board(h, a, id, '&week=2026-09-07')).json.rows[0]).toMatchObject({ xp: 42 })
    expect((await board(h, a, id, '&week=2026-08-31')).status).toBe(200) // exactly 8 weeks back
    expect((await board(h, a, id, '&week=2026-08-24')).status).toBe(400) // 9 weeks back
    expect((await board(h, a, id, '&week=2026-11-02')).status).toBe(400) // the future
    expect((await board(h, a, id, '&week=2026-10-27')).status).toBe(400) // not a Monday
    expect((await board(h, a, id, '&week=nope')).status).toBe(400)
  })

  it('moves to the next week on Monday (UTC) and everyone starts at zero', async () => {
    const { h, id, users } = await setup(2)
    const a = users[0]!
    await h.optIn(a)
    await h.setScore(a, WEEK, 100, 3)
    h.clock.t = Date.UTC(2026, 10, 2, 0, 5) // Monday 2026-11-02
    const r = await board(h, a, id)
    expect(r.json.week).toBe('2026-11-02')
    expect(r.json.me).toMatchObject({ xp: 0, activeDays: 0 })
    expect((await board(h, a, id, `&week=${WEEK}`)).json.me.xp).toBe(100)
  })

  it('reports hide a custom nickname behind the default until the owner clears it', async () => {
    const h = harness({ ALLOW_CUSTOM_NAMES: '1' })
    const [o, m] = [await h.user('owner'), await h.user('mem')]
    const { id, code } = await groupOf(h, o)
    await h.call(m, 'POST', '/api/board/join', { code })
    await h.optIn(o); await h.optIn(m, { nickname: 'Sunny Day' })
    const row = (r: { json: { rows: { isMe: boolean; nickname: string; key: string }[] } }) => r.json.rows.find((x) => !x.isMe)!
    const seen = row(await h.call(o, 'GET', `/api/board?group=${id}`))
    expect(seen.nickname).toBe('Sunny Day')
    expect((await h.call(o, 'POST', `/api/board/groups/${id}/report`, { key: seen.key })).status).toBe(200)
    expect(row(await h.call(o, 'GET', `/api/board?group=${id}`)).nickname).toBe(generateNickname(m.id))
    // the reported person sees their own name as hidden too (consistent for the group)
    const members = await h.call(o, 'GET', `/api/board/groups/${id}/members`)
    expect(members.json.members.find((x: { isMe: boolean }) => !x.isMe).reported).toBe(true)
    expect((await h.call(m, 'POST', `/api/board/groups/${id}/members/${seen.key}/clear-report`)).status).toBe(403)
    expect((await h.call(o, 'POST', `/api/board/groups/${id}/members/${seen.key}/clear-report`)).status).toBe(200)
    expect(row(await h.call(o, 'GET', `/api/board?group=${id}`)).nickname).toBe('Sunny Day')
    // validation of the report itself
    expect((await h.call(o, 'POST', `/api/board/groups/${id}/report`, { key: 'nonsense' })).status).toBe(404)
    const own = (await h.call(o, 'GET', `/api/board?group=${id}`)).json.me.key
    expect((await h.call(o, 'POST', `/api/board/groups/${id}/report`, { key: own })).status).toBe(400)
  })

  it('keeps generated nicknames distinct inside one board', async () => {
    const { h, id, users } = await setup(2)
    for (const u of users) await h.optIn(u)
    await h.db.prepare('UPDATE profiles SET nickname = ?').bind('Quick Panda').run()
    const r = await board(h, users[0]!, id)
    expect(r.json.rows.map((x: { nickname: string }) => x.nickname).sort()).toEqual(['Quick Panda', 'Quick Panda 2'])
  })

  it('isolates users: two groups never see each other', async () => {
    const h = harness()
    const [a, b] = [await h.user('ann'), await h.user('bob')]
    const g1 = await groupOf(h, a, 'Ann group')
    const g2 = await groupOf(h, b, 'Bob group')
    await h.optIn(a); await h.optIn(b)
    await h.setScore(a, WEEK, 11, 1); await h.setScore(b, WEEK, 22, 2)
    expect((await h.call(a, 'GET', `/api/board?group=${g1.id}`)).json.rows).toHaveLength(1)
    expect((await h.call(a, 'GET', `/api/board?group=${g2.id}`)).status).toBe(403)
    expect((await h.call(b, 'GET', '/api/board/me')).json.groups.map((g: { id: string }) => g.id)).toEqual([g2.id])
  })
})

describe('score integration', () => {
  it('computes my score from the synced days page when I create or join a group', async () => {
    const h = harness()
    const u = await h.user('ann')
    const days = { schema: 1, month: '2026-10', days: { '2026-10-27': { date: '2026-10-27', answers: { a: 3 }, finished: [], xp: 120 }, '2026-10-26': { date: '2026-10-26', answers: {}, finished: [], xp: 30 } } }
    await h.db.prepare("INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, 'days', ?, 1, 1, ?)").bind(u.id, 2026 * 12 + 9, JSON.stringify(days)).run()
    await groupOf(h, u)
    const me = await h.call(u, 'GET', '/api/board/me')
    expect(me.json.week).toEqual({ start: WEEK, xp: 150, activeDays: 2 })
  })
})

describe('delete my leaderboard data', () => {
  it('leaves all groups and deletes profile, memberships and scores but not the synced data', async () => {
    const h = harness()
    const [o, m] = [await h.user('owner'), await h.user('mem')]
    const g1 = await groupOf(h, o, 'Owned one')
    const g2 = await groupOf(h, m, 'Second')
    await h.call(o, 'POST', '/api/board/join', { code: g2.code })
    await h.call(m, 'POST', '/api/board/join', { code: g1.code })
    await h.optIn(o)
    await h.setScore(o, WEEK, 5, 1)
    await h.db.prepare("INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, 'lessons', 0, 1, 1, '{}')").bind(o.id).run()
    const r = await h.call(o, 'DELETE', '/api/board/me')
    expect(r.status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?', o.id)).toBe(0)
    expect(await h.count('SELECT COUNT(*) AS n FROM profiles WHERE user_id = ?', o.id)).toBe(0)
    expect(await h.count('SELECT COUNT(*) AS n FROM weekly_scores WHERE user_id = ?', o.id)).toBe(0)
    expect(await h.count('SELECT COUNT(*) AS n FROM pages WHERE user_id = ?', o.id)).toBe(1)
    expect(await h.count('SELECT COUNT(*) AS n FROM users WHERE id = ?', o.id)).toBe(1)
    // group 1 passed to the remaining member; group 2 is untouched
    expect((await h.call(m, 'GET', '/api/board/me')).json.groups.map((g: { id: string; role: string }) => [g.id, g.role]).sort()).toEqual([[g1.id, 'owner'], [g2.id, 'owner']].sort())
    // the board no longer lists me, and nothing about me survives in a later view
    const view = await h.call(m, 'GET', `/api/board?group=${g1.id}`)
    expect(view.json.group.memberCount).toBe(1)
  })
})

describe('roles: super admin, admins and plain users', () => {
  it('a plain user cannot create a group (403, plain message) but can join by code; /me shows the role', async () => {
    const h = harness()
    const [ann, bob] = [await h.user('ann'), await h.user('bob')]
    const me = await h.call(ann, 'GET', '/api/board/me')
    expect(me.json).toMatchObject({ role: 'user', canCreateGroups: false })
    expect((await h.call(ann, 'GET', '/api/account/me')).json.role).toBe('user')
    const denied = await h.call(ann, 'POST', '/api/board/groups', { name: 'My club' })
    expect(denied.status).toBe(403)
    expect(denied.json).toMatchObject({ error: 'forbidden' })
    expect(denied.json.message).toMatch(/Only group admins can create groups/)
    expect(await h.count('SELECT COUNT(*) AS n FROM groups')).toBe(0)
    // joining still works, and a joined member is still just a member
    const g = await groupOf(h, bob)
    const joined = await h.call(ann, 'POST', '/api/board/join', { code: g.code })
    expect(joined.status).toBe(200)
    expect((await h.call(ann, 'POST', `/api/board/groups/${g.id}/rotate-code`)).status).toBe(403)
    expect((await h.call(ann, 'GET', `/api/board/groups/${g.id}/members`)).status).toBe(403)
  })

  it('the super admin comes from SUPER_ADMIN_EMAIL, compared case-insensitively, and can create groups', async () => {
    const h = harness()
    const root = await h.user('root')
    expect((await h.call(root, 'GET', '/api/board/me')).json).toMatchObject({ role: 'super', canCreateGroups: true })
    expect((await h.call(root, 'GET', '/api/account/me')).json.role).toBe('super')
    expect((await h.call(root, 'POST', '/api/board/groups', { name: 'Staff room' })).status).toBe(201)
    // nothing is stored for the super admin: it is derived from the environment
    expect(await h.count('SELECT COUNT(*) AS n FROM admin_grants')).toBe(0)
    // with the variable unset nobody is super
    const h2 = harness({ SUPER_ADMIN_EMAIL: undefined })
    const r2 = await h2.user('root')
    expect((await h2.call(r2, 'GET', '/api/board/me')).json.role).toBe('user')
    expect((await h2.call(r2, 'GET', '/api/admin/admins')).status).toBe(403)
  })

  it('only the super admin can list, grant and revoke admins; admins and users get 403, signed-out 401', async () => {
    const h = harness()
    const [root, ann, adm] = [await h.user('root'), await h.user('ann'), await h.user('adm')]
    await h.grantAdmin(adm)
    for (const who of [ann, adm]) {
      expect((await h.call(who, 'GET', '/api/admin/admins')).status).toBe(403)
      expect((await h.call(who, 'POST', '/api/admin/admins', { email: 'x@example.test' })).status).toBe(403)
      expect((await h.call(who, 'DELETE', '/api/admin/admins', { email: adm.email })).status).toBe(403)
    }
    expect((await h.raw('GET', '/api/admin/admins')).status).toBe(401)
    expect((await h.raw('POST', '/api/admin/admins', { email: 'x@example.test' }, root.cookie, true)).status).toBe(403) // CSRF header
    expect((await h.call(root, 'GET', '/api/admin/admins')).status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM admin_grants')).toBe(1)
  })

  it('grant makes a signed-up user an admin at once; revoke takes it away; creation follows the role', async () => {
    const h = harness()
    const [root, ann] = [await h.user('root'), await h.user('ann')]
    const g = await h.call(root, 'POST', '/api/admin/admins', { email: '  ANN@Example.TEST ' })
    expect(g.json).toEqual({ ok: true, email: 'ann@example.test', role: 'admin', signedUp: true })
    expect((await h.call(root, 'POST', '/api/admin/admins', { email: 'ann@example.test' })).status).toBe(200) // idempotent
    expect(await h.count('SELECT COUNT(*) AS n FROM admin_grants')).toBe(1)
    expect((await h.call(ann, 'GET', '/api/board/me')).json).toMatchObject({ role: 'admin', canCreateGroups: true })
    expect((await h.call(ann, 'GET', '/api/account/me')).json.role).toBe('admin')
    const list = await h.call(root, 'GET', '/api/admin/admins')
    expect(list.json).toMatchObject({ superAdmin: 'root@example.test', admins: [{ email: 'ann@example.test', signedUp: true }] })
    expect((await h.call(ann, 'POST', '/api/board/groups', { name: 'Ann class' })).status).toBe(201)
    // revoke: back to a plain user, cannot create another group; the group she made stays
    expect((await h.call(root, 'DELETE', '/api/admin/admins', { email: 'Ann@example.test' })).status).toBe(200)
    expect((await h.call(ann, 'GET', '/api/board/me')).json).toMatchObject({ role: 'user', canCreateGroups: false })
    expect((await h.call(ann, 'POST', '/api/board/groups', { name: 'Another' })).status).toBe(403)
    expect((await h.call(ann, 'GET', '/api/board/me')).json.groups).toHaveLength(1)
    expect((await h.call(root, 'DELETE', '/api/admin/admins', { email: 'ann@example.test' })).status).toBe(200) // revoke twice is fine
  })

  it("an invite to an address that has not signed up yet takes effect at that address's first sign-in", async () => {
    const h = harness()
    const root = await h.user('root')
    const inv = await h.call(root, 'POST', '/api/admin/admins', { email: 'Newbie@example.test' })
    expect(inv.json).toMatchObject({ role: 'admin', signedUp: false })
    expect((await h.call(root, 'GET', '/api/admin/admins')).json.admins).toEqual([expect.objectContaining({ email: 'newbie@example.test', signedUp: false })])
    expect(await h.count('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'newbie@example.test')).toBe(0)
    const newbie = await h.user('newbie')
    expect((await h.call(newbie, 'GET', '/api/board/me')).json).toMatchObject({ role: 'admin', canCreateGroups: true })
    expect((await h.call(newbie, 'POST', '/api/board/groups', { name: 'First class' })).status).toBe(201)
    expect((await h.call(root, 'GET', '/api/admin/admins')).json.admins[0]).toMatchObject({ signedUp: true })
  })

  it('the super admin cannot be demoted or removed, and bad input is rejected', async () => {
    const h = harness()
    const root = await h.user('root')
    const del = await h.call(root, 'DELETE', '/api/admin/admins', { email: 'ROOT@example.test' })
    expect(del.status).toBe(400)
    expect(del.json.message).toMatch(/owner cannot be removed/)
    expect((await h.call(root, 'GET', '/api/board/me')).json.role).toBe('super')
    // granting the super admin's own address stores nothing
    expect((await h.call(root, 'POST', '/api/admin/admins', { email: 'root@example.test' })).json).toMatchObject({ role: 'super' })
    expect(await h.count('SELECT COUNT(*) AS n FROM admin_grants')).toBe(0)
    for (const email of ['', 'nope', 42, null, 'a b@c.de']) {
      expect((await h.call(root, 'POST', '/api/admin/admins', { email })).status, String(email)).toBe(400)
    }
    expect((await h.call(root, 'PUT', '/api/admin/admins', {})).status).toBe(404)
  })

  it('caps the number of admins', async () => {
    const h = harness()
    const root = await h.user('root')
    const { MAX_ADMINS } = await import('../routes/admin')
    for (let i = 0; i < MAX_ADMINS; i++) {
      await h.db.prepare('INSERT INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(`a${i}@example.test`, 'root@example.test', T0).run()
    }
    expect((await h.call(root, 'POST', '/api/admin/admins', { email: 'one-more@example.test' })).status).toBe(409)
    expect((await h.call(root, 'POST', '/api/admin/admins', { email: 'a1@example.test' })).status).toBe(200) // an existing one is not "more"
  })

  it('the admin routes are dark when accounts are off', async () => {
    const h = harness({ FEATURE_ACCOUNTS: '0' })
    expect((await h.raw('GET', '/api/admin/admins')).status).toBe(404)
  })

  it('admins can rotate codes and remove members of their own groups', async () => {
    const h = harness()
    const [adm, mem] = [await h.user('adm'), await h.user('mem')]
    const g = await groupOf(h, adm)
    await h.call(mem, 'POST', '/api/board/join', { code: g.code })
    const rot = await h.call(adm, 'POST', `/api/board/groups/${g.id}/rotate-code`)
    expect(rot.status).toBe(200)
    expect(rot.json.code).not.toBe(g.code)
    const members = (await h.call(adm, 'GET', `/api/board/groups/${g.id}/members`)).json.members as { key: string; isMe: boolean }[]
    const other = members.find((m) => !m.isMe)!
    expect((await h.call(adm, 'DELETE', `/api/board/groups/${g.id}/members/${other.key}`)).status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ?', g.id)).toBe(1)
  })
})

describe('group admins: per-group roles, independent of the global admin grant', () => {
  type H = ReturnType<typeof harness>
  type U = Awaited<ReturnType<H['user']>>
  const revoke = (h: H, u: { email: string }) => h.db.prepare('DELETE FROM admin_grants WHERE email = ?').bind(u.email).run()
  const keyOf = async (h: H, mgr: U, id: string, target: U) => {
    const list = (await h.call(mgr, 'GET', `/api/board/groups/${id}/members`)).json.members as { key: string; nickname: string }[]
    return list.find((m) => m.nickname === generateNickname(target.id))!.key
  }
  const setRole = (h: H, by: U, id: string, key: string, role: unknown) => h.call(by, 'POST', `/api/board/groups/${id}/members/${key}/role`, { role })
  const tools = async (h: H, u: U, id: string, key = 'abcdef0123456789') => ({
    rotate: (await h.call(u, 'POST', `/api/board/groups/${id}/rotate-code`)).status,
    list: (await h.call(u, 'GET', `/api/board/groups/${id}/members`)).status,
    remove: (await h.call(u, 'DELETE', `/api/board/groups/${id}/members/${key}`)).status,
    clear: (await h.call(u, 'POST', `/api/board/groups/${id}/members/${key}/clear-report`)).status,
    role: (await h.call(u, 'POST', `/api/board/groups/${id}/members/${key}/role`, { role: 'admin' })).status,
  })
  async function world() {
    const h = harness()
    const [root, own, mem, other] = [await h.user('root'), await h.user('own'), await h.user('mem'), await h.user('other')]
    const g = await groupOf(h, own)
    await h.call(mem, 'POST', '/api/board/join', { code: g.code })
    return { h, root, own, mem, other, ...g }
  }

  it('permissions matrix: owner and super manage; a plain member, a stranger and a foreign global admin do not', async () => {
    const { h, root, own, mem, other, id } = await world()
    expect(await tools(h, own, id)).toEqual({ rotate: 200, list: 200, remove: 404, clear: 404, role: 404 })
    expect(await tools(h, root, id)).toEqual({ rotate: 200, list: 200, remove: 404, clear: 404, role: 404 })
    const none = { rotate: 403, list: 403, remove: 403, clear: 403, role: 403 }
    expect(await tools(h, mem, id)).toEqual(none)
    expect(await tools(h, other, id)).toEqual(none)
    await h.grantAdmin(other) // a global admin who is not an admin of THIS group has no rights over it
    expect(await tools(h, other, id)).toEqual(none)
    const denied = await h.call(mem, 'POST', `/api/board/groups/${id}/rotate-code`)
    expect(denied.json).toEqual({ error: 'forbidden', message: 'Only group admins can manage this group' })
    expect((await h.raw('POST', `/api/board/groups/${id}/members/abcdef0123456789/role`, { role: 'admin' })).status).toBe(401)
    expect((await h.call(root, 'POST', '/api/board/groups/nonexistent1/rotate-code')).status).toBe(404)
  })

  it('an admin can make another member an admin of that group, who then manages it, and can remove admin again', async () => {
    const { h, own, mem, id } = await world()
    const key = await keyOf(h, own, id, mem)
    expect((await h.call(mem, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ role: 'member', canManage: false })
    const r = await setRole(h, own, id, key, 'admin')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ ok: true, role: 'admin' })
    expect((await h.call(mem, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ role: 'admin', canManage: true })
    expect(await tools(h, mem, id)).toMatchObject({ rotate: 200, list: 200, remove: 404 })
    const listed = (await h.call(own, 'GET', `/api/board/groups/${id}/members`)).json.members as { role: string }[]
    expect(listed.map((m) => m.role).sort()).toEqual(['admin', 'owner'])
    expect((await setRole(h, own, id, key, 'member')).status).toBe(200)
    expect((await h.call(mem, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ role: 'member', canManage: false })
    expect((await h.call(mem, 'POST', `/api/board/groups/${id}/rotate-code`)).status).toBe(403)
  })

  it('a group admin cannot create groups unless they hold the global admin role', async () => {
    const { h, own, mem, id } = await world()
    await setRole(h, own, id, await keyOf(h, own, id, mem), 'admin')
    const me = (await h.call(mem, 'GET', '/api/board/me')).json
    expect(me.canCreateGroups).toBe(false)
    expect((await h.call(mem, 'POST', '/api/board/groups', { name: 'Mine now' })).status).toBe(403)
    await h.grantAdmin(mem)
    expect((await h.call(mem, 'POST', '/api/board/groups', { name: 'Mine now' })).status).toBe(201)
  })

  it('revoking a GLOBAL admin grant removes group creation but keeps the per-group admin role', async () => {
    const { h, own, id } = await world()
    await revoke(h, own)
    expect((await h.call(own, 'GET', '/api/board/me')).json.canCreateGroups).toBe(false)
    expect((await h.call(own, 'POST', '/api/board/groups', { name: 'Another' })).status).toBe(403)
    expect((await h.call(own, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ role: 'owner', canManage: true })
    expect((await h.call(own, 'POST', `/api/board/groups/${id}/rotate-code`)).status).toBe(200)
  })

  it('last-admin protection: the owner cannot be demoted or removed by a group admin; the last admin cannot be demoted', async () => {
    const { h, root, own, mem, id } = await world()
    const ownKey = await keyOf(h, own, id, own)
    const memKey = await keyOf(h, own, id, mem)
    expect((await setRole(h, own, id, ownKey, 'member')).status).toBe(409) // owner demoting self
    await setRole(h, own, id, memKey, 'admin')
    expect((await setRole(h, mem, id, ownKey, 'member')).status).toBe(409) // admin demoting the owner
    expect((await h.call(mem, 'DELETE', `/api/board/groups/${id}/members/${ownKey}`)).status).toBe(403)
    expect((await h.call(mem, 'DELETE', `/api/board/groups/${id}/members/${memKey}`)).status).toBe(400) // not themselves
    expect(await h.count("SELECT COUNT(*) AS n FROM memberships WHERE group_id = ? AND role IN ('owner','admin')", id)).toBe(2)
    // an inconsistent group whose only admin row is the target: demotion is refused
    await h.db.prepare("UPDATE memberships SET role = 'member' WHERE group_id = ? AND role = 'owner'").bind(id).run()
    expect((await setRole(h, root, id, memKey, 'member')).status).toBe(409)
  })

  it('validates the role and the key, and never exposes emails or ids', async () => {
    const { h, own, mem, id } = await world()
    const key = await keyOf(h, own, id, mem)
    for (const bad of [undefined, 'owner', 'ADMIN', 1, null]) expect((await setRole(h, own, id, key, bad)).status).toBe(400)
    expect((await setRole(h, own, id, 'abcdef0123456789', 'admin')).status).toBe(404)
    expect((await setRole(h, own, id, 'zz', 'admin')).status).toBe(404)
    const text = JSON.stringify((await h.call(own, 'GET', `/api/board/groups/${id}/members`)).json)
    expect(text).not.toContain('example.test')
    expect(text).not.toContain(mem.id)
  })

  it('removing the owner is for the super admin only and hands the group on, preferring an admin', async () => {
    const { h, root, own, mem, id } = await world()
    const third = await h.user('third')
    const code = (await h.call(own, 'POST', `/api/board/groups/${id}/rotate-code`)).json.code as string
    await h.call(third, 'POST', '/api/board/join', { code })
    await setRole(h, own, id, await keyOf(h, own, id, third), 'admin')
    expect((await h.call(root, 'DELETE', `/api/board/groups/${id}/members/${await keyOf(h, root, id, own)}`)).status).toBe(200)
    const roles = await h.db.prepare('SELECT user_id, role FROM memberships WHERE group_id = ?').bind(id).all<{ user_id: string; role: string }>()
    expect(roles.results.find((r) => r.user_id === third.id)!.role).toBe('owner')
    expect(roles.results.find((r) => r.user_id === mem.id)!.role).toBe('member')
    expect((await h.db.prepare('SELECT owner_id FROM groups WHERE id = ?').bind(id).first<{ owner_id: string }>())!.owner_id).toBe(third.id)
  })

  it('an owner who leaves hands the group to an existing admin first', async () => {
    const { h, own, mem, id } = await world()
    const third = await h.user('third')
    const code = (await h.call(own, 'POST', `/api/board/groups/${id}/rotate-code`)).json.code as string
    await h.call(third, 'POST', '/api/board/join', { code })
    await setRole(h, own, id, await keyOf(h, own, id, third), 'admin')
    await h.call(own, 'POST', `/api/board/groups/${id}/leave`)
    expect((await h.call(third, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ role: 'owner', canManage: true })
    expect((await h.call(mem, 'GET', '/api/board/me')).json.groups[0]).toMatchObject({ role: 'member' })
  })

  it('a plain member can still leave; the group stays when the owner loses the global grant', async () => {
    const { h, own, mem, id } = await world()
    await revoke(h, own)
    expect((await h.call(mem, 'POST', `/api/board/groups/${id}/leave`)).status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM groups WHERE id = ?', id)).toBe(1)
  })
})

describe('admin rename and nickname at join (custom names on)', () => {
  type H = ReturnType<typeof harness>
  type U = Awaited<ReturnType<H['user']>>
  const rename = (h: H, by: U, id: string, key: string, nickname: unknown) => h.call(by, 'PUT', `/api/board/groups/${id}/members/${key}/nickname`, { nickname })
  const keyOf = async (h: H, mgr: U, id: string, target: U) => {
    const list = (await h.call(mgr, 'GET', `/api/board/groups/${id}/members`)).json.members as { key: string; nickname: string }[]
    return list.find((m) => m.nickname === generateNickname(target.id))!.key
  }
  async function world() {
    const h = harness({ ALLOW_CUSTOM_NAMES: '1' })
    const [root, own, mem, other, stranger] = [await h.user('root'), await h.user('own'), await h.user('mem'), await h.user('other'), await h.user('stranger')]
    const g = await groupOf(h, own)
    await h.call(mem, 'POST', '/api/board/join', { code: g.code })
    await h.call(other, 'POST', '/api/board/join', { code: g.code })
    return { h, root, own, mem, other, stranger, ...g }
  }

  it('permission matrix: owner, group admin and super rename; member, stranger and foreign group admin cannot', async () => {
    const { h, root, own, mem, other, stranger, id } = await world()
    const key = await keyOf(h, own, id, mem)
    expect((await rename(h, mem, id, key, 'Sneaky')).status).toBe(403)
    expect((await rename(h, stranger, id, key, 'Sneaky')).status).toBe(403)
    // an admin of ANOTHER group has no rights here
    await groupOf(h, stranger, 'Other class')
    expect((await rename(h, stranger, id, key, 'Sneaky')).status).toBe(403)
    expect((await h.raw('PUT', `/api/board/groups/${id}/members/${key}/nickname`, { nickname: 'Anon' })).status).toBe(401)
    const r = await rename(h, own, id, key, 'Mei Mei')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ ok: true, nickname: 'Mei Mei' })
    // shows everywhere (profile + board), and the member can change it back themselves (no lock)
    expect((await h.call(mem, 'GET', '/api/board/me')).json.profile).toMatchObject({ nickname: 'Mei Mei', customNickname: true })
    expect((await h.call(mem, 'PUT', '/api/board/profile', { nickname: 'My Own' })).json.profile.nickname).toBe('My Own')
    // a group admin made by the owner, and the super admin, can rename too
    await h.call(own, 'POST', `/api/board/groups/${id}/members/${await keyOf(h, own, id, other)}/role`, { role: 'admin' })
    const k2 = (await h.call(own, 'GET', `/api/board/groups/${id}/members`)).json.members.find((m: { nickname: string }) => m.nickname === 'My Own').key
    expect((await rename(h, other, id, k2, 'Blue Fox')).status).toBe(200)
    expect((await rename(h, root, id, k2, 'Red Fox')).status).toBe(200)
    const board = (await h.call(own, 'GET', `/api/board?group=${id}`)).json
    expect(board.rows.map((x: { nickname: string }) => x.nickname)).toContain('Red Fox')
    expect(JSON.stringify(board)).not.toContain('example.test')
  })

  it('404 for an unknown or non-member key, 404 for an unknown group', async () => {
    const { h, own, stranger, id } = await world()
    expect((await rename(h, own, id, 'abcdef0123456789', 'Fine Name')).status).toBe(404)
    expect((await rename(h, own, id, 'zz', 'Fine Name')).status).toBe(404)
    // a real member of a different group is not a member of this one
    const g2 = await groupOf(h, stranger, 'Other class')
    const strangerKey = (await h.call(stranger, 'GET', `/api/board/groups/${g2.id}/members`)).json.members[0].key
    expect((await rename(h, own, id, strangerKey, 'Fine Name')).status).toBe(404)
    expect((await rename(h, own, 'nonexistent1', 'abcdef0123456789', 'Fine Name')).status).toBe(404)
  })

  it('rejects profanity, staff impersonation and bad shapes; nothing changes', async () => {
    const { h, own, mem, id } = await world()
    const key = await keyOf(h, own, id, mem)
    for (const bad of ['f u c k', 'Admin', 'Teacher Li', 'x', 'a'.repeat(21), '<b>hi</b>', '', null, undefined, 5]) {
      expect((await rename(h, own, id, key, bad)).status).toBe(400)
    }
    expect((await h.call(mem, 'GET', '/api/board/me')).json.profile.customNickname).toBe(false)
  })

  it('is refused when custom names are off, and rate limited', async () => {
    const off = harness()
    const [o, m] = [await off.user('own'), await off.user('mem')]
    const g = await groupOf(off, o)
    await off.call(m, 'POST', '/api/board/join', { code: g.code })
    expect((await rename(off, o, g.id, await keyOf(off, o, g.id, m), 'Fine Name')).status).toBe(400)
    const { h, own, mem, id } = await world()
    const key = await keyOf(h, own, id, mem)
    let last = 200
    for (let i = 0; i < 31; i++) last = (await rename(h, own, id, key, 'Name ' + String.fromCharCode(97 + (i % 26)))).status
    expect(last).toBe(429)
  })

  it('join with a nickname sets it atomically; an invalid one fails the whole join', async () => {
    const { h, own, id, code } = await world()
    const ann = await h.user('ann')
    const bad = await h.call(ann, 'POST', '/api/board/join', { code, nickname: 'f u c k' })
    expect(bad.status).toBe(400)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ? AND user_id = ?', id, ann.id)).toBe(0)
    expect((await h.call(ann, 'POST', '/api/board/join', { code, nickname: 'Admin' })).status).toBe(400)
    expect((await h.call(ann, 'POST', '/api/board/join', { code, avatar: 'x' })).status).toBe(400)
    expect(await h.count('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ? AND user_id = ?', id, ann.id)).toBe(0)
    const ok = await h.call(ann, 'POST', '/api/board/join', { code, nickname: ' Lucky  Ann ', avatar: AVATARS[3] })
    expect(ok.status).toBe(200)
    expect((await h.call(ann, 'GET', '/api/board/me')).json.profile).toMatchObject({ nickname: 'Lucky Ann', customNickname: true, avatar: AVATARS[3] })
    expect((await h.call(own, 'GET', `/api/board?group=${id}`)).json.rows.map((r: { nickname: string }) => r.nickname)).toContain('Lucky Ann')
    // omitting nickname keeps an existing custom one
    const bob = await h.user('bob')
    await h.call(bob, 'PUT', '/api/board/profile', { nickname: 'Keep Me' })
    await h.call(bob, 'POST', '/api/board/join', { code })
    expect((await h.call(bob, 'GET', '/api/board/me')).json.profile.nickname).toBe('Keep Me')
  })

  it('join ignores nickname when already a member, and refuses it when custom names are off', async () => {
    const off = harness()
    const [o, m] = [await off.user('own'), await off.user('mem')]
    const g = await groupOf(off, o)
    expect((await off.call(m, 'POST', '/api/board/join', { code: g.code, nickname: 'Fine Name' })).status).toBe(400)
    expect((await off.call(m, 'POST', '/api/board/join', { code: g.code })).status).toBe(200)
    const { h, mem, code } = await world()
    expect((await h.call(mem, 'POST', '/api/board/join', { code, nickname: 'Changed Late' })).status).toBe(200)
    expect((await h.call(mem, 'GET', '/api/board/me')).json.profile.customNickname).toBe(false)
  })
})

describe('GET /api/admin/groups: the groups a caller may manage', () => {
  const names = (r: { json: { groups: { name: string }[] } }) => r.json.groups.map((g) => g.name).sort()

  it('is refused for plain users (403) and signed-out callers (401)', async () => {
    const h = harness()
    const mem = await h.user('mem')
    const r = await h.call(mem, 'GET', '/api/admin/groups')
    expect(r.status).toBe(403)
    expect((await h.raw('GET', '/api/admin/groups')).status).toBe(401)
  })

  it('lists every group for the super admin, with member counts, and never leaks emails or codes', async () => {
    const h = harness()
    const [root, ann, bob, mem] = [await h.user('root'), await h.user('ann'), await h.user('bob'), await h.user('mem')]
    const a = await groupOf(h, ann, 'Class A')
    await groupOf(h, bob, 'Class B')
    await h.call(mem, 'POST', '/api/board/join', { code: a.code })
    const r = await h.call(root, 'GET', '/api/admin/groups')
    expect(r.status).toBe(200)
    expect(r.json.role).toBe('super')
    expect(names(r)).toEqual(['Class A', 'Class B'])
    expect(r.json.groups.find((g: { name: string }) => g.name === 'Class A')).toMatchObject({ memberCount: 2, mine: false })
    const text = JSON.stringify(r.json)
    expect(text).not.toContain('example.test')
    expect(text).not.toContain(a.code)
  })

  it('shows each caller the groups where they are an owner or group admin, whatever their global role', async () => {
    const h = harness()
    const [ann, bob, carl] = [await h.user('ann'), await h.user('bob'), await h.user('carl')]
    const a = await groupOf(h, ann, 'Ann group')
    await groupOf(h, bob, 'Bob group')
    await h.call(carl, 'POST', '/api/board/join', { code: a.code })
    expect((await h.call(carl, 'GET', '/api/admin/groups')).status).toBe(403) // a plain member of a group
    const key = ((await h.call(ann, 'GET', `/api/board/groups/${a.id}/members`)).json.members as { key: string; isMe: boolean }[]).find((m) => !m.isMe)!.key
    await h.call(ann, 'POST', `/api/board/groups/${a.id}/members/${key}/role`, { role: 'admin' })
    // carl is a group admin without the global admin role: he sees that group only
    const r = await h.call(carl, 'GET', '/api/admin/groups')
    expect(r.status).toBe(200)
    expect(names(r)).toEqual(['Ann group'])
    expect(r.json.groups[0]).toMatchObject({ id: a.id, mine: false })
    // Bob loses the global admin role: he still administers his own group
    await h.db.prepare('DELETE FROM admin_grants WHERE email = ?').bind('bob@example.test').run()
    expect(names(await h.call(bob, 'GET', '/api/admin/groups'))).toEqual(['Bob group'])
  })

  it('works for the super admin who has no group and has not opted in to the board', async () => {
    const h = harness()
    const root = await h.user('root')
    const r = await h.call(root, 'GET', '/api/admin/groups')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ role: 'super', groups: [] })
  })
})

describe('focus leaderboard (per-chapter weekly XP)', () => {
  type H = ReturnType<typeof harness>
  type U = Awaited<ReturnType<H['user']>>
  const PREV = '2026-10-19'
  const NEXT = '2026-11-02'

  async function setup(n: number) {
    const h = harness()
    const owner = await h.user('u0')
    const { id, code } = await groupOf(h, owner)
    const users = [owner]
    for (let i = 1; i < n; i++) {
      const u = await h.user('u' + i)
      await h.call(u, 'POST', '/api/board/join', { code })
      users.push(u)
    }
    return { h, id, code, users }
  }
  const lessonXp = (h: H, u: U, week: string, lesson: string, xp: number) =>
    h.db.prepare('INSERT OR REPLACE INTO user_lesson_weeks (user_id, week, lesson_id, xp, updated) VALUES (?, ?, ?, ?, ?)').bind(u.id, week, lesson, xp, T0).run()
  const keyOf = async (h: H, mgr: U, id: string, target: U) => {
    const list = (await h.call(mgr, 'GET', `/api/board/groups/${id}/members`)).json.members as { key: string; nickname: string }[]
    return list.find((m) => m.nickname === generateNickname(target.id))!.key
  }
  const setFocus = (h: H, u: U, id: string, body: object) => h.call(u, 'PUT', `/api/board/groups/${id}/focus`, body)
  const focusBoard = (h: H, u: U, id: string, qs = '') => h.call(u, 'GET', `/api/board?group=${id}&view=focus${qs}`)
  const xps = (r: { json: { rows: { xp: number }[] } }) => r.json.rows.map((x) => x.xp)

  it('only an admin who may manage the group can edit; members can read; strangers cannot', async () => {
    const { h, id, users } = await setup(2)
    const [owner, member] = users as [U, U]
    const stranger = await h.user('stranger')
    const otherAdmin = await h.user('otheradmin')
    await h.grantAdmin(otherAdmin)
    const body = { enabled: true, lessons: ['2-3'] }
    // plain member: 403 with the calm manage message, nothing saved
    const denied = await setFocus(h, member, id, body)
    expect(denied.status).toBe(403)
    expect(denied.json.message).toBe('Only group admins can manage this group')
    expect(await h.count('SELECT COUNT(*) AS n FROM group_focus')).toBe(0)
    // a different current admin does not manage someone else's (non-orphaned) group
    expect((await setFocus(h, otherAdmin, id, body)).status).toBe(403)
    // signed-out, missing CSRF header, unknown and malformed group ids
    expect((await h.raw('PUT', `/api/board/groups/${id}/focus`, body)).status).toBe(401)
    expect((await h.raw('PUT', `/api/board/groups/${id}/focus`, body, owner.cookie, true)).status).toBe(403)
    expect((await setFocus(h, owner, 'does-not-exist-123', body)).status).toBe(404)
    expect((await setFocus(h, owner, 'x', body)).status).toBe(404)
    // the owner can; the member can then read it; the stranger still cannot
    const ok = await setFocus(h, owner, id, body)
    expect(ok.status).toBe(200)
    expect(ok.json).toMatchObject({ week: WEEK, canManage: true, focus: { enabled: true, lessons: ['2-3'], from: WEEK } })
    const read = await h.call(member, 'GET', `/api/board/groups/${id}/focus`)
    expect(read.status).toBe(200)
    expect(read.json).toEqual({ week: WEEK, canManage: false, focus: { enabled: true, lessons: ['2-3'] } })
    expect((await h.call(stranger, 'GET', `/api/board/groups/${id}/focus`)).status).toBe(403)
    expect((await h.call(stranger, 'PUT', `/api/board/groups/${id}/focus`, body)).status).toBe(403)
    // the super admin manages any group, member or not
    const root = await h.user('root')
    const asRoot = await setFocus(h, root, id, { enabled: true, lessons: ['2-3', '2-4'] })
    expect(asRoot.status).toBe(200)
    expect((await h.call(root, 'GET', `/api/board/groups/${id}/focus`)).json.focus.lessons).toEqual(['2-3', '2-4'])
  })

  it('a group admin can edit the focus; revoking the global grant keeps group rights', async () => {
    const { h, id, users } = await setup(2)
    const [owner, member] = users as [U, U]
    const body = { enabled: true, lessons: ['2-3'] }
    expect((await setFocus(h, member, id, body)).status).toBe(403)
    await h.call(owner, 'POST', `/api/board/groups/${id}/members/${await keyOf(h, owner, id, member)}/role`, { role: 'admin' })
    expect((await setFocus(h, member, id, body)).status).toBe(200)
    await h.db.prepare('DELETE FROM admin_grants WHERE email = ?').bind(owner.email).run()
    expect((await setFocus(h, owner, id, { enabled: false })).status).toBe(200)
  })

  it('validates the setting: 1 to 5 well-formed chapters when on', async () => {
    const { h, id, users } = await setup(1)
    const [owner] = users as [U]
    for (const bad of [
      {}, { enabled: 'yes', lessons: ['2-3'] }, { enabled: true }, { enabled: true, lessons: [] }, { enabled: true, lessons: ['b2-3'] },
      { enabled: true, lessons: ['1-1', '1-2', '1-3', '1-4', '1-5', '1-6'] }, { enabled: true, lessons: 'all' }, { enabled: true, lessons: ['2-3'], from: 'later' },
      { enabled: true, lessons: ['2-3'], from: '2026-11-02' },
    ]) {
      expect((await setFocus(h, owner, id, bad)).status).toBe(400)
    }
    expect(await h.count('SELECT COUNT(*) AS n FROM group_focus')).toBe(0)
    const five = await setFocus(h, owner, id, { enabled: true, lessons: ['1-5', '1-4', '1-3', '1-2', '1-1', '1-1'] })
    expect(five.status).toBe(200)
    expect(five.json.focus.lessons).toEqual(['1-1', '1-2', '1-3', '1-4', '1-5'])
    const off = await setFocus(h, owner, id, { enabled: false })
    expect(off.json.focus).toMatchObject({ enabled: false, lessons: [] })
  })

  it('/api/board/me tells members whether to show the focus card, and the lessons only while it is on', async () => {
    const { h, id, users } = await setup(2)
    const [owner, member] = users as [U, U]
    expect((await h.call(member, 'GET', '/api/board/me')).json.groups[0].focus).toEqual({ enabled: false, lessons: [] })
    await setFocus(h, owner, id, { enabled: true, lessons: ['2-3', '2-4'] })
    expect((await h.call(member, 'GET', '/api/board/me')).json.groups[0].focus).toEqual({ enabled: true, lessons: ['2-3', '2-4'] })
    await setFocus(h, owner, id, { enabled: false, lessons: ['2-3', '2-4'] })
    expect((await h.call(member, 'GET', '/api/board/me')).json.groups[0].focus).toEqual({ enabled: false, lessons: [] })
  })

  it('ranks by XP in the focus chapters only; ties share a rank; nothing else leaks', async () => {
    const { h, id, users } = await setup(4)
    const [a, b, c, d] = users as [U, U, U, U]
    for (const u of users) await h.optIn(u)
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3', '2-4'] })
    await lessonXp(h, a, WEEK, '2-3', 100); await lessonXp(h, a, WEEK, '2-4', 50); await lessonXp(h, a, WEEK, '9-9', 9000) // 150 in focus
    await lessonXp(h, b, WEEK, '2-3', 150) // ties with a
    await lessonXp(h, c, WEEK, '2-4', 400)
    await lessonXp(h, d, WEEK, '1-1', 700) // lots of XP, none in the focus chapters
    for (const u of users) await h.setScore(u, WEEK, 5000, 5)
    const r = await focusBoard(h, a, id)
    expect(r.status).toBe(200)
    expect(r.headers.get('Cache-Control')).toBe('private, no-cache')
    expect(r.json).toMatchObject({ view: 'focus', week: WEEK, focus: { enabled: true, lessons: ['2-3', '2-4'] }, group: { id, memberCount: 4 } })
    expect(xps(r)).toEqual([400, 150, 150, 0])
    expect(r.json.rows.map((x: { rank: number }) => x.rank)).toEqual([1, 2, 2, 4])
    expect(r.json.me).toMatchObject({ xp: 150, rank: 2 })
    // no days column for the focus view, no emails or ids
    expect('activeDays' in r.json.rows[0]).toBe(false)
    expect('activeDays' in r.json.me).toBe(false)
    const text = JSON.stringify(r.json)
    for (const u of users) { expect(text).not.toContain(u.id); expect(text).not.toContain(u.email) }
    // the ordinary views are untouched by the focus data
    expect(xps(await h.call(a, 'GET', `/api/board?group=${id}`))).toEqual([5000, 5000, 5000, 5000])
  })

  it('focus XP can never exceed the week score, even if lesson rows say more', async () => {
    const { h, id, users } = await setup(2)
    const [a, b] = users as [U, U]
    for (const u of users) await h.optIn(u)
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
    await lessonXp(h, b, WEEK, '2-3', 9999)
    await h.setScore(b, WEEK, 120, 2)
    expect((await focusBoard(h, a, id)).json.rows[0]).toMatchObject({ xp: 120 })
  })

  it('privacy rules match the main board: everyone is listed with a rank, flagged members too', async () => {
    const { h, id, users } = await setup(4)
    const [a, b, c, d] = users as [U, U, U, U]
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
    await lessonXp(h, a, WEEK, '2-3', 100); await lessonXp(h, b, WEEK, '2-3', 300); await lessonXp(h, c, WEEK, '2-3', 900); await lessonXp(h, d, WEEK, '2-3', 5000)
    for (const u of users) await h.setScore(u, WEEK, 6000, 3, u === c ? 1 : 0) // c is flagged
    // everyone sees c, ranked by the stored focus XP
    const others = await focusBoard(h, a, id)
    expect(xps(others)).toEqual([5000, 900, 300, 100])
    expect(others.json.rows.map((x: { rank: number }) => x.rank)).toEqual([1, 2, 3, 4])
    const self = await focusBoard(h, c, id)
    expect(xps(self)).toEqual([5000, 900, 300, 100])
    expect(self.json.me.rank).toBe(2)
  })

  it('a group without a focus (or with it switched off) shows nothing, and never an error', async () => {
    const { h, id, users } = await setup(2)
    const [a, b] = users as [U, U]
    for (const u of users) await h.optIn(u)
    await lessonXp(h, a, WEEK, '2-3', 100)
    await h.setScore(a, WEEK, 100, 1)
    for (const state of ['never set', 'switched off']) {
      if (state === 'switched off') {
        await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
        expect(xps(await focusBoard(h, b, id))).toEqual([100, 0])
        await setFocus(h, a, id, { enabled: false })
      }
      const r = await focusBoard(h, b, id)
      expect(r.status).toBe(200)
      expect(r.json).toMatchObject({ view: 'focus', rows: [], focus: { enabled: false, lessons: [] } })
      expect(r.json.me).toMatchObject({ nickname: '', xp: 0 }) // nothing about anybody
    }
  })

  it('history: editing this week leaves last week on the chapters that were in force, "from next week" waits', async () => {
    const { h, id, users } = await setup(2)
    const [a, b] = users as [U, U]
    for (const u of users) await h.optIn(u)
    // Last week's focus was set back then (a row from the 19th), then changed this week
    await h.db.prepare("INSERT INTO group_focus (group_id, week, enabled, lessons, updated) VALUES (?, ?, 1, '[\"1-1\"]', 1)").bind(id, PREV).run()
    await lessonXp(h, b, PREV, '1-1', 80); await lessonXp(h, b, PREV, '2-3', 500)
    await lessonXp(h, b, WEEK, '1-1', 30); await lessonXp(h, b, WEEK, '2-3', 60)
    await h.setScore(b, PREV, 9999, 3); await h.setScore(b, WEEK, 9999, 3)
    expect(xps(await focusBoard(h, a, id))).toEqual([30, 0]) // this week: still 1-1 (inherited: "until changed")
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] }) // from this week
    expect(xps(await focusBoard(h, a, id))).toEqual([60, 0])
    expect(xps(await focusBoard(h, a, id, `&week=${PREV}`))).toEqual([80, 0]) // last week is still right
    // next week: a change saved for the 2nd of November does not touch this week
    const next = await setFocus(h, a, id, { enabled: true, lessons: ['3-1'], from: 'next' })
    expect(next.json).toMatchObject({ focus: { lessons: ['2-3'], from: WEEK }, upcoming: { enabled: true, lessons: ['3-1'], from: NEXT } })
    expect(xps(await focusBoard(h, a, id))).toEqual([60, 0])
    expect((await h.call(b, 'GET', '/api/board/me')).json.groups[0].focus.lessons).toEqual(['2-3'])
    expect((await h.call(b, 'GET', `/api/board/groups/${id}/focus`)).json.upcoming).toBeUndefined() // members do not see unannounced changes
    // when the week turns over, the new set applies
    h.clock.t = Date.UTC(2026, 10, 2, 0, 0, 1)
    expect((await h.call(b, 'GET', '/api/board/me')).json.groups[0].focus.lessons).toEqual(['3-1'])
    expect(xps(await focusBoard(h, a, id))).toEqual([0, 0])
    expect(xps(await focusBoard(h, a, id, `&week=${WEEK}`))).toEqual([60, 0])
  })

  it('week parameter rules are the main board rules (a Monday, up to 8 weeks back)', async () => {
    const { h, id, users } = await setup(1)
    const [a] = users as [U]
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
    expect((await focusBoard(h, a, id, '&week=2026-10-27')).status).toBe(400) // a Tuesday
    expect((await focusBoard(h, a, id, '&week=2026-11-02')).status).toBe(400) // the future
    expect((await focusBoard(h, a, id, '&week=2026-08-24')).status).toBe(400) // 9 weeks back
    expect((await focusBoard(h, a, id, '&week=2026-08-31')).status).toBe(200)
    expect((await h.call(a, 'GET', `/api/board?group=${id}&view=bogus`)).status).toBe(400)
  })

  it('leaving a group (or being removed) takes you off its focus board at once', async () => {
    const { h, id, users } = await setup(3)
    const [a, b, c] = users as [U, U, U]
    for (const u of users) await h.optIn(u)
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
    for (const u of users) await lessonXp(h, u, WEEK, '2-3', 100)
    expect((await focusBoard(h, a, id)).json.rows).toHaveLength(3)
    await h.call(b, 'POST', `/api/board/groups/${id}/leave`)
    expect((await focusBoard(h, a, id)).json.rows).toHaveLength(2)
    expect((await focusBoard(h, b, id)).status).toBe(403)
    const key = (await h.call(a, 'GET', `/api/board/groups/${id}/members`)).json.members.find((m: { isMe: boolean }) => !m.isMe).key
    await h.call(a, 'DELETE', `/api/board/groups/${id}/members/${key}`)
    expect((await focusBoard(h, a, id)).json.rows).toHaveLength(1)
    expect(c).toBeTruthy()
  })

  it('"delete my leaderboard data" removes my per-chapter rows; deleting the last member removes the group and its focus', async () => {
    const { h, id, users } = await setup(2)
    const [a, b] = users as [U, U]
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
    await lessonXp(h, b, WEEK, '2-3', 40)
    expect(await h.count('SELECT COUNT(*) AS n FROM user_lesson_weeks WHERE user_id = ?', b.id)).toBe(1)
    expect((await h.call(b, 'DELETE', '/api/board/me')).status).toBe(200)
    expect(await h.count('SELECT COUNT(*) AS n FROM user_lesson_weeks WHERE user_id = ?', b.id)).toBe(0)
    expect(await h.count('SELECT COUNT(*) AS n FROM group_focus WHERE group_id = ?', id)).toBe(1)
    await h.call(a, 'POST', `/api/board/groups/${id}/leave`) // last member: the group goes, and its focus rows with it
    expect(await h.count('SELECT COUNT(*) AS n FROM groups WHERE id = ?', id)).toBe(0)
    expect(await h.count('SELECT COUNT(*) AS n FROM group_focus WHERE group_id = ?', id)).toBe(0)
  })

  it('end to end: a real sync push of a day with xpByLesson reaches the focus board; pushing again does not double count', async () => {
    const { h, id, users } = await setup(2)
    const [a, b] = users as [U, U]
    for (const u of users) await h.optIn(u)
    await setFocus(h, a, id, { enabled: true, lessons: ['2-3'] })
    const month = { schema: 1, month: '2026-10', days: { '2026-10-27': { date: '2026-10-27', answers: { lesson: 4 }, finished: [], xp: 90, xpBy: { lesson: 90 }, xpByLesson: { '2-3': 60, '1-1': 30 } } } }
    const push = (baseRev: number) =>
      h.raw('POST', '/api/sync/push', { deviceId: 'device-bbbb2222', epoch: 0, schema: 1, pages: [{ kind: 'days', page: pageNumber('days', '2026-10'), baseRev, data: month }] }, b.cookie)
    const first = await push(0)
    expect(first.status).toBe(200)
    expect(xps(await focusBoard(h, a, id))).toEqual([60, 0])
    expect((await h.call(b, 'GET', '/api/board/me')).json.week.xp).toBe(90)
    const rev = ((await first.json()) as { pages: { rev: number }[] }).pages[0]!.rev
    await push(rev)
    await push(rev + 1)
    expect(xps(await focusBoard(h, a, id))).toEqual([60, 0])
    expect(await h.count('SELECT COUNT(*) AS n FROM user_lesson_weeks WHERE user_id = ?', b.id)).toBe(2)
    // a page with a malformed lesson id is refused at the door and changes nothing
    const bad = { ...month, days: { '2026-10-27': { ...month.days['2026-10-27'], xpByLesson: { 'not-a-lesson': 5000 } } } }
    const refused = await h.raw('POST', '/api/sync/push', { deviceId: 'device-bbbb2222', epoch: 0, schema: 1, pages: [{ kind: 'days', page: pageNumber('days', '2026-10'), baseRev: rev + 1, data: bad }] }, b.cookie)
    expect(((await refused.json()) as { pages: { status: string }[] }).pages[0]!.status).toBe('rejected')
    expect(xps(await focusBoard(h, a, id))).toEqual([60, 0])
  })
})

describe('invite links: the code encrypted at rest, re-revealed to admins only', () => {
  const invite = (h: ReturnType<typeof harness>, u: Parameters<ReturnType<typeof harness>['call']>[0], id: string) => h.call(u, 'GET', `/api/board/groups/${id}/invite`)

  it('encrypts the code (not plaintext), keeps the hash for joining, and round-trips it', async () => {
    const h = harness()
    const o = await h.user('owner')
    const { id, code } = await groupOf(h, o)
    const row = await h.db.prepare('SELECT code_hash, code_enc FROM groups WHERE id = ?').bind(id).first<{ code_hash: string; code_enc: string }>()
    expect(row!.code_enc).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect(row!.code_enc).not.toContain(code)
    expect(row!.code_hash).not.toContain(code)
    const r = await invite(h, o, id)
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ available: true, code })
    expect(r.headers.get('Cache-Control')).toBe('no-store')
    // a fresh random IV every time
    const { encryptCode } = await import('../board/vault')
    expect(await encryptCode(h.env, id, code)).not.toBe(await encryptCode(h.env, id, code))
  })

  it('is bound to the group and the secret: tampering, another group or another secret reveal nothing', async () => {
    const h = harness()
    const { encryptCode, decryptCode } = await import('../board/vault')
    const enc = await encryptCode(h.env, 'group-one-id', 'ABCD2345')
    expect(await decryptCode(h.env, 'group-one-id', enc)).toBe('ABCD2345')
    expect(await decryptCode(h.env, 'group-two-id', enc)).toBeNull()
    expect(await decryptCode({ AUTH_SECRET: 'another-secret-another-secret-another-1' }, 'group-one-id', enc)).toBeNull()
    expect(await decryptCode(h.env, 'group-one-id', enc.slice(0, -2) + 'AA')).toBeNull()
    expect(await decryptCode(h.env, 'group-one-id', 'v2' + enc.slice(2))).toBeNull()
    expect(await decryptCode(h.env, 'group-one-id', null)).toBeNull()
    expect(await decryptCode(h.env, 'group-one-id', 'garbage')).toBeNull()
    await expect(encryptCode({}, 'g', 'ABCD2345')).rejects.toThrow() // no usable secret: callers store no encrypted copy
  })

  it('only someone who may manage the group can reveal it (members, strangers and signed-out callers cannot)', async () => {
    const h = harness()
    const [o, m, x] = [await h.user('owner'), await h.user('mem'), await h.user('stranger')]
    const { id, code } = await groupOf(h, o)
    await h.call(m, 'POST', '/api/board/join', { code })
    expect((await invite(h, m, id)).status).toBe(403)
    expect((await invite(h, x, id)).status).toBe(403)
    expect(JSON.stringify((await invite(h, m, id)).json)).not.toContain(code)
    expect((await h.raw('GET', `/api/board/groups/${id}/invite`)).status).toBe(401)
    expect((await invite(h, o, 'nonexistent1')).status).toBe(404)
    // a group admin (owner) keeps the tool even after their GLOBAL admin grant is revoked
    await h.db.prepare('DELETE FROM admin_grants WHERE email = ?').bind(o.email).run()
    expect((await invite(h, o, id)).status).toBe(200)
  })

  it('rotating replaces the revealed code and kills the old one', async () => {
    const h = harness()
    const [o, x] = [await h.user('owner'), await h.user('late')]
    const { id, code } = await groupOf(h, o)
    const rot = await h.call(o, 'POST', `/api/board/groups/${id}/rotate-code`)
    expect(rot.headers.get('Cache-Control')).toBe('no-store')
    const r = await invite(h, o, id)
    expect(r.json).toEqual({ available: true, code: rot.json.code })
    expect(r.json.code).not.toBe(code)
    expect((await h.call(x, 'POST', '/api/board/join', { code })).status).toBe(400)
    expect((await h.call(x, 'POST', '/api/board/join', { code: r.json.code })).status).toBe(200)
  })

  it('backfill: a group without an encrypted copy says so, and one rotation fixes it', async () => {
    const h = harness()
    const o = await h.user('owner')
    const { id } = await groupOf(h, o)
    await h.db.prepare('UPDATE groups SET code_enc = NULL WHERE id = ?').bind(id).run() // as groups made before migration 0007
    expect((await invite(h, o, id)).json).toEqual({ available: false })
    const rot = await h.call(o, 'POST', `/api/board/groups/${id}/rotate-code`)
    expect((await invite(h, o, id)).json).toEqual({ available: true, code: rot.json.code })
  })
})
