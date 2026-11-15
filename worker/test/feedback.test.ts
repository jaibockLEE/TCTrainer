import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE, FEEDBACK_MAX_BODY_BYTES, FEEDBACK_MAX_CHARS } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { devOutbox } = await import('../email')
const { sqliteDb } = await import('./sqliteDb')
const { FEEDBACK_PER_ADDRESS_PER_DAY, FEEDBACK_PER_ACCOUNT_PER_DAY, FEEDBACK_GLOBAL_PER_DAY, FEEDBACK_PAGE_SIZE } = await import('../feedback')
const { runRetention } = await import('../retentionJob')
const { FEEDBACK_KEEP_MS } = await import('../retention')

import type { Env } from '../env'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)
const DAY = 24 * 3600_000
const GOOD = { category: 'bug', message: 'The audio button does nothing on lesson 3.' }

function harness(extra: Partial<Env> = {}) {
  const clock = { t: T0 }
  const db = sqliteDb()
  const ctx = { waitUntil: () => {} } as unknown as ExecutionContext
  const env = {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    PUSH: {} as Env['PUSH'],
    SITE_URL: 'https://example.test',
    FEATURE_ACCOUNTS: '1',
    ENVIRONMENT: 'dev',
    SUPER_ADMIN_EMAIL: 'Root@Example.test',
    AUTH_SECRET: 'test-secret-test-secret-test-secret-123456',
    TEST_DB: db,
    TEST_NOW: () => clock.t,
    ...extra,
  } as Env
  let ipN = 0
  const fetchRaw = (req: Request) => worker.fetch!(req as never, env, ctx)
  interface Opts { ip?: string; cookie?: string; headers?: Record<string, string>; method?: string; raw?: string }
  async function send(body: unknown, o: Opts = {}) {
    const method = o.method ?? 'POST'
    const headers: Record<string, string> = {
      Origin: 'https://example.test', [CSRF_HEADER]: CSRF_HEADER_VALUE, 'Content-Type': 'application/json',
      'CF-Connecting-IP': o.ip ?? '198.51.100.7', 'User-Agent': 'TestBrowser/1.0', ...o.headers,
    }
    if (o.cookie) headers.Cookie = o.cookie
    const payload = method === 'GET' ? undefined : (o.raw ?? JSON.stringify(body))
    return fetchRaw(new Request('https://example.test/api/feedback', { method, headers, body: payload }))
  }
  async function raw(method: string, path: string, body?: unknown, cookie?: string) {
    const headers: Record<string, string> = { Origin: 'https://example.test', 'CF-Connecting-IP': '8.8.8.' + (ipN++ % 200), [CSRF_HEADER]: CSRF_HEADER_VALUE }
    if (cookie) headers.Cookie = cookie
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    return fetchRaw(new Request('https://example.test' + path, { method, headers, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) }))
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
  const rows = async () =>
    (await db.prepare('SELECT * FROM feedback ORDER BY created_at').all<Record<string, unknown>>()).results
  return { clock, db, env, send, call, user, rows }
}

beforeEach(() => { devOutbox.length = 0 })

describe('POST /api/feedback: request checks', () => {
  it('stores good feedback signed out, with a hashed address and no account', async () => {
    const h = harness()
    const res = await h.send({ ...GOOD, appVersion: '2026-11-15 09:30', lang: 'en-GB' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    const [r] = await h.rows()
    expect(r).toMatchObject({ category: 'bug', message: GOOD.message, account_id: null, app_version: '2026-11-15 09:30', lang: 'en-GB', read: 0, user_agent: 'TestBrowser/1.0', created_at: T0, day: Math.floor(T0 / DAY) })
    expect(r!.ip_key).toMatch(/^[0-9a-f]{32}$/)
    expect(JSON.stringify(r)).not.toContain('198.51.100.7')
  })

  it('refuses a missing CSRF header or a foreign origin', async () => {
    const h = harness()
    expect((await h.send(GOOD, { headers: { [CSRF_HEADER]: '' } })).status).toBe(403)
    expect((await h.send(GOOD, { headers: { Origin: 'https://evil.test' } })).status).toBe(403)
    expect(await h.rows()).toHaveLength(0)
  })

  it('answers 404 to other methods', async () => {
    const h = harness()
    expect((await h.send(undefined, { method: 'GET' })).status).toBe(404)
    expect((await h.send(GOOD, { method: 'PUT' })).status).toBe(404)
  })

  it('needs a JSON content type', async () => {
    const h = harness()
    expect((await h.send(GOOD, { headers: { 'Content-Type': 'text/plain' } })).status).toBe(400)
    expect((await h.send(GOOD, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status).toBe(400)
    expect((await h.send(GOOD, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })).status).toBe(200)
  })

  it('refuses an oversize body (declared or actually read) before parsing', async () => {
    const h = harness()
    const big = JSON.stringify({ ...GOOD, message: 'x'.repeat(FEEDBACK_MAX_BODY_BYTES) })
    expect((await h.send(null, { raw: big })).status).toBe(413)
    expect((await h.send(GOOD, { headers: { 'Content-Length': String(FEEDBACK_MAX_BODY_BYTES + 1) } })).status).toBe(413)
    expect((await h.send(GOOD, { headers: { 'Content-Length': 'abc' } })).status).toBe(413)
    // A streamed body with no Content-Length is cut off while it is read.
    const stream = new ReadableStream<Uint8Array>({
      start(c) { for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode('a'.repeat(1000))); c.close() },
    })
    const req = new Request('https://example.test/api/feedback', {
      method: 'POST', body: stream, duplex: 'half',
      headers: { Origin: 'https://example.test', [CSRF_HEADER]: CSRF_HEADER_VALUE, 'Content-Type': 'application/json' },
    } as RequestInit)
    expect((await worker.fetch!(req as never, h.env, { waitUntil() {} } as unknown as ExecutionContext)).status).toBe(413)
    expect(await h.rows()).toHaveLength(0)
  })

  it('refuses bad JSON and bodies that are not a plain object', async () => {
    const h = harness()
    for (const raw of ['{', '', 'null', '[]', '"text"', '42']) expect((await h.send(null, { raw })).status).toBe(400)
    expect(await h.rows()).toHaveLength(0)
  })

  it('refuses unknown keys, a bad category, and bad optional fields', async () => {
    const h = harness()
    const bad: unknown[] = [
      { ...GOOD, accountId: 'someone' },
      { ...GOOD, __proto__x: 1 },
      { ...GOOD, category: 'spam' },
      { ...GOOD, category: undefined },
      { ...GOOD, message: 42 },
      { ...GOOD, appVersion: '<script>' },
      { ...GOOD, appVersion: 'x'.repeat(40) },
      { ...GOOD, lang: 'english please' },
      { ...GOOD, website: 5 },
    ]
    for (const b of bad) expect((await h.send(b)).status).toBe(400)
    expect((await h.send(null, { raw: `{"category":"bug","message":"${GOOD.message}","__proto__":{"x":1}}` })).status).toBe(400)
    expect(await h.rows()).toHaveLength(0)
  })

  it('enforces 10 to 2000 characters after cleaning', async () => {
    const h = harness()
    expect((await h.send({ ...GOOD, message: 'too short' })).status).toBe(400)
    expect((await h.send({ ...GOOD, message: '   \n\n  short \u0000\u0001  ' })).status).toBe(400)
    expect((await h.send({ ...GOOD, message: 'x'.repeat(FEEDBACK_MAX_CHARS + 1) })).status).toBe(400)
    expect((await h.send({ ...GOOD, message: 'x'.repeat(FEEDBACK_MAX_CHARS) })).status).toBe(200)
    expect((await h.send({ ...GOOD, message: '1234567890' })).status).toBe(200)
  })

  it('stores the cleaned text: control and bidi characters removed, blank lines collapsed, NFKC', async () => {
    const h = harness()
    const rlo = String.fromCharCode(0x202e) // right-to-left override
    const wideA = String.fromCharCode(0xff21) // fullwidth A: NFKC makes it "A"
    const lsep = String.fromCharCode(0x2028) // line separator: becomes \n
    const msg = `  Hello\u0000 there${rlo}\r\n\r\n\r\n\r\nSecond\tline \u0007 ${wideA}${lsep}end `
    expect((await h.send({ ...GOOD, message: msg })).status).toBe(200)
    expect((await h.rows())[0]!.message).toBe('Hello there\n\nSecond\tline  A\nend')
  })

  it('a filled honeypot looks like success but stores nothing', async () => {
    const h = harness()
    const res = await h.send({ ...GOOD, website: 'http://spam.example' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(await h.rows()).toHaveLength(0)
    expect((await h.send({ ...GOOD, website: '' })).status).toBe(200)
    expect(await h.rows()).toHaveLength(1)
  })
})

describe('POST /api/feedback: limits and accounts', () => {
  it('caps each address per UTC day, and the cap resets the next day', async () => {
    const h = harness()
    for (let i = 0; i < FEEDBACK_PER_ADDRESS_PER_DAY; i++) expect((await h.send(GOOD)).status).toBe(200)
    const over = await h.send(GOOD)
    expect(over.status).toBe(429)
    expect(await over.json()).toEqual({ error: 'rate_limited' })
    expect((await h.send(GOOD, { ip: '198.51.100.8' })).status).toBe(200) // another address has its own allowance
    h.clock.t += DAY
    expect((await h.send(GOOD)).status).toBe(200)
  })

  it('counts an IPv6 /64 as one address', async () => {
    const h = harness()
    for (let i = 0; i < FEEDBACK_PER_ADDRESS_PER_DAY; i++) expect((await h.send(GOOD, { ip: `2001:db8:1:2::${i + 1}` })).status).toBe(200)
    expect((await h.send(GOOD, { ip: '2001:db8:1:2:ffff::9' })).status).toBe(429)
  })

  it('caps each account per day across addresses', async () => {
    const h = harness()
    const u = await h.user('amy')
    for (let i = 0; i < FEEDBACK_PER_ACCOUNT_PER_DAY; i++) expect((await h.send(GOOD, { cookie: u.cookie, ip: `203.0.113.${i}` })).status).toBe(200)
    expect((await h.send(GOOD, { cookie: u.cookie, ip: '203.0.113.200' })).status).toBe(429)
    expect((await h.send(GOOD, { ip: '203.0.113.201' })).status).toBe(200) // signed out from a new address: fine
  })

  it('has a global daily ceiling', async () => {
    const h = harness()
    const ins = h.db.prepare("INSERT INTO feedback (id, created_at, day, category, message, ip_key) VALUES (?, ?, ?, 'other', 'filler text', ?)")
    for (let i = 0; i < FEEDBACK_GLOBAL_PER_DAY; i++) await ins.bind('id' + i, T0 - 1000, Math.floor(T0 / DAY), 'k' + i).run()
    expect((await h.send(GOOD)).status).toBe(429)
  })

  it('the rate limit binding refusing (or failing) answers 429 and stores nothing', async () => {
    const no = { limit: vi.fn(async () => ({ success: false })) }
    const h = harness({ FEEDBACK_LIMIT: no })
    expect((await h.send(GOOD)).status).toBe(429)
    expect(no.limit).toHaveBeenCalledWith({ key: 'feedback:198.51.100.7' })
    const broken = harness({ FEEDBACK_LIMIT: { limit: async () => { throw new Error('down') } } })
    expect((await broken.send(GOOD)).status).toBe(429)
    const yes = harness({ FEEDBACK_LIMIT: { limit: async () => ({ success: true }) } })
    expect((await yes.send(GOOD)).status).toBe(200)
    expect(await h.rows()).toHaveLength(0)
    expect(await broken.rows()).toHaveLength(0)
  })

  it('attaches the account only from a valid session, never from the body', async () => {
    const h = harness()
    const u = await h.user('amy')
    expect((await h.send(GOOD, { cookie: u.cookie })).status).toBe(200)
    expect((await h.send(GOOD, { cookie: 'tcs=' + 'A'.repeat(43) })).status).toBe(200) // forged cookie: signed out
    expect((await h.send({ ...GOOD, account_id: u.id })).status).toBe(400)
    const r = await h.rows()
    expect(r.map((x) => x.account_id)).toEqual([u.id, null])
  })

  it('feedback goes away with the account', async () => {
    const h = harness()
    const u = await h.user('amy')
    await h.send(GOOD, { cookie: u.cookie })
    await h.send(GOOD)
    await h.db.prepare('DELETE FROM users WHERE id = ?').bind(u.id).run()
    expect((await h.rows()).map((x) => x.account_id)).toEqual([null])
  })

  it('answers 503 without the table, the database or a usable AUTH_SECRET', async () => {
    const h = harness()
    h.db.sqlite.exec('DROP TABLE feedback')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await h.send(GOOD)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'unavailable' })
    expect(err.mock.calls.flat().join(' ')).not.toContain(GOOD.message)
    expect((await harness({ TEST_DB: undefined }).send(GOOD)).status).toBe(503)
    expect((await harness({ AUTH_SECRET: 'short' }).send(GOOD)).status).toBe(503)
    err.mockRestore()
  })

  it('works with accounts switched off (only the database is needed)', async () => {
    const h = harness({ FEATURE_ACCOUNTS: '0' })
    expect((await h.send(GOOD)).status).toBe(200)
  })

  it('never logs the message', async () => {
    const h = harness()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await h.send({ ...GOOD, message: 'A secret-ish message 12345' })
    expect(log.mock.calls.flat().join(' ')).not.toContain('secret-ish')
    log.mockRestore()
  })
})

describe('/api/admin/feedback (super admin only)', () => {
  async function setup() {
    const h = harness()
    const root = await h.user('root')
    const amy = await h.user('amy')
    for (let i = 0; i < 3; i++) {
      h.clock.t += 1000
      await h.send({ category: 'idea', message: `<b>Idea number ${i}</b> & more` }, { ip: '192.0.2.' + i, cookie: i === 2 ? amy.cookie : undefined })
    }
    return { h, root, amy }
  }

  it('refuses everyone but the super admin', async () => {
    const { h, amy } = await setup()
    await h.db.prepare('INSERT INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(amy.email, 'root@example.test', T0).run()
    const id = (await h.rows())[0]!.id as string
    expect((await h.call(null, 'GET', '/api/admin/feedback')).status).toBe(401)
    expect((await h.call(amy, 'GET', '/api/admin/feedback')).status).toBe(403)
    expect((await h.call(amy, 'POST', `/api/admin/feedback/${id}/read`, { read: true })).status).toBe(403)
    expect((await h.call(amy, 'DELETE', `/api/admin/feedback/${id}`)).status).toBe(403)
    expect((await h.rows())[0]).toMatchObject({ read: 0 })
    expect(await h.rows()).toHaveLength(3)
  })

  it('lists newest first with the text as stored, and only whether the sender was signed in', async () => {
    const { h, root } = await setup()
    const r = await h.call(root, 'GET', '/api/admin/feedback')
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ page: 1, pageSize: FEEDBACK_PAGE_SIZE, total: 3, unread: 3 })
    expect(r.json.items.map((i: { message: string }) => i.message)).toEqual(['<b>Idea number 2</b> & more', '<b>Idea number 1</b> & more', '<b>Idea number 0</b> & more'])
    expect(r.json.items.map((i: { signedIn: boolean }) => i.signedIn)).toEqual([true, false, false])
    expect(Object.keys(r.json.items[0]).sort()).toEqual(['appVersion', 'category', 'created', 'id', 'lang', 'message', 'read', 'signedIn', 'userAgent'])
  })

  it('paginates 50 per page', async () => {
    const h = harness()
    const root = await h.user('root')
    const ins = h.db.prepare("INSERT INTO feedback (id, created_at, day, category, message, ip_key) VALUES (?, ?, 0, 'other', ?, 'k')")
    for (let i = 0; i < 60; i++) await ins.bind(`00000000-0000-0000-0000-${String(i).padStart(12, '0')}`, i, 'm' + i).run()
    const p1 = (await h.call(root, 'GET', '/api/admin/feedback?page=1')).json
    const p2 = (await h.call(root, 'GET', '/api/admin/feedback?page=2')).json
    expect(p1.items).toHaveLength(50)
    expect(p1.items[0].message).toBe('m59')
    expect(p2.items).toHaveLength(10)
    expect(p2.total).toBe(60)
    expect((await h.call(root, 'GET', '/api/admin/feedback?page=-4')).json.page).toBe(1)
  })

  it('marks read and unread, filters unread, and deletes', async () => {
    const { h, root } = await setup()
    const [first, second] = (await h.call(root, 'GET', '/api/admin/feedback')).json.items
    expect((await h.call(root, 'POST', `/api/admin/feedback/${first.id}/read`, { read: true })).json).toEqual({ ok: true, read: true })
    let list = (await h.call(root, 'GET', '/api/admin/feedback?filter=unread')).json
    expect(list.total).toBe(2)
    expect(list.unread).toBe(2)
    expect(list.items.map((i: { id: string }) => i.id)).not.toContain(first.id)
    expect((await h.call(root, 'POST', `/api/admin/feedback/${first.id}/read`, { read: false })).json).toEqual({ ok: true, read: false })
    expect((await h.call(root, 'POST', `/api/admin/feedback/${first.id}/read`, { read: 'yes' })).status).toBe(400)
    expect((await h.call(root, 'DELETE', `/api/admin/feedback/${second.id}`)).status).toBe(200)
    expect((await h.call(root, 'DELETE', `/api/admin/feedback/${second.id}`)).status).toBe(404)
    expect((await h.call(root, 'POST', '/api/admin/feedback/00000000-0000-0000-0000-000000000000/read', {})).status).toBe(404)
    expect((await h.call(root, 'DELETE', "/api/admin/feedback/1' OR '1'='1")).status).toBe(400)
    list = (await h.call(root, 'GET', '/api/admin/feedback')).json
    expect(list.total).toBe(2)
  })

  it('answers 503 when the table is missing', async () => {
    const h = harness()
    const root = await h.user('root')
    h.db.sqlite.exec('DROP TABLE feedback')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await h.call(root, 'GET', '/api/admin/feedback')).status).toBe(503)
    err.mockRestore()
  })
})

describe('feedback retention', () => {
  it('the daily job deletes feedback older than a year, and survives a missing table', async () => {
    const h = harness()
    const ins = h.db.prepare("INSERT INTO feedback (id, created_at, day, category, message, ip_key) VALUES (?, ?, 0, 'other', 'text text text', 'k')")
    await ins.bind('old', T0 - FEEDBACK_KEEP_MS - 1).run()
    await ins.bind('edge', T0 - FEEDBACK_KEEP_MS).run()
    await ins.bind('new', T0 - DAY).run()
    await runRetention(h.env, { send: async () => ({ ok: true }) })
    expect((await h.rows()).map((r) => r.id)).toEqual(['edge', 'new'])
    h.db.sqlite.exec('DROP TABLE feedback')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await expect(runRetention(h.env, { send: async () => ({ ok: true }) })).resolves.toMatchObject({ deleted: 0 })
    log.mockRestore()
  })
})
