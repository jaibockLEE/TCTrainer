import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown
    env: unknown
    constructor(ctx: unknown, env: unknown) { this.ctx = ctx; this.env = env }
  },
}))
vi.mock('../webpush', async (importOriginal) => ({ ...(await importOriginal<typeof import('../webpush')>()), sendPush: vi.fn() }))

const { PushStore, handlePush, SUBSCRIBE_PER_HOUR, MAX_FAILS, STALE_MS } = await import('../push')
const { sendPush } = await import('../webpush')
import type { Env } from '../env'

const send = vi.mocked(sendPush)
const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 2, 12, 0) // a Monday, 12:00 UTC
const DUE_MIN = 11 * 60 + 50 // reminder 11:50 UTC: inside the window at NOW

/** Durable Object SQL storage on node:sqlite (the subset PushStore uses). */
function fakeSql(sqlite = new DatabaseSync(':memory:')) {
  return {
    sqlite,
    exec(query: string, ...binds: unknown[]) {
      const rows = sqlite.prepare(query).all(...(binds as SQLInputValue[])) as Record<string, unknown>[]
      const rowsWritten = Number((sqlite.prepare('SELECT changes() AS n').get() as { n: number }).n)
      return { toArray: () => rows, one: () => { if (!rows[0]) throw new Error('no row'); return rows[0] }, rowsWritten }
    },
  }
}

function setup(sqlite?: DatabaseSync) {
  const sql = fakeSql(sqlite)
  const env = { SITE_URL: 'https://example.test' } as Env
  const store = new PushStore({ storage: { sql } } as unknown as DurableObjectState, env)
  ;(env as { PUSH: unknown }).PUSH = { idFromName: () => 'main', get: () => store }
  return { sql, store, env }
}

const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64url')
let goodKey = ''
const goodAuth = b64url(new Uint8Array(16).fill(7))
const endpoint = (n: number | string) => 'https://fcm.googleapis.com/fcm/send/' + n

beforeEach(async () => {
  send.mockReset()
  if (!goodKey) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
    goodKey = b64url(await crypto.subtle.exportKey('raw', pair.publicKey))
  }
})

function post(env: Env, path: string, body: Record<string, unknown>, ip = '1.2.3.4') {
  const req = new Request('https://example.test' + path, { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify(body) })
  return handlePush(req, env, path)
}
const subscribeBody = (ep: string, over: Record<string, unknown> = {}) =>
  ({ endpoint: ep, p256dh: goodKey, auth: goodAuth, tz: 'UTC', reminder: '11:50', doneDate: null, ...over })

/** Inserts a device directly (seen `lastSeen`, reminder due at NOW). */
function seed(sql: ReturnType<typeof fakeSql>, ep: string, lastSeen: number) {
  sql.exec(
    'INSERT INTO subs (endpoint, p256dh, auth, tz, remind_min, done_date, sent_date, last_seen, created) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)',
    ep, goodKey, goodAuth, 'UTC', DUE_MIN, lastSeen, lastSeen,
  )
}
const fails = (sql: ReturnType<typeof fakeSql>, ep: string) =>
  (sql.exec('SELECT fails FROM subs WHERE endpoint = ?', ep).toArray()[0] as { fails: number } | undefined)?.fails

describe('push subscribe: key checks', () => {
  it('accepts a real P-256 public key and a 16-byte auth secret', async () => {
    const { env, sql } = setup()
    expect((await post(env, '/api/push/subscribe', subscribeBody(endpoint('a')))).status).toBe(200)
    expect(sql.exec('SELECT COUNT(*) AS n FROM subs').one().n).toBe(1)
  })

  it('refuses 65 bytes that are not a point on the curve, and wrong-length auth', async () => {
    const { env, sql } = setup()
    const offCurve = b64url(new Uint8Array([4, ...new Uint8Array(64).fill(1)]))
    const compressedSized = b64url(new Uint8Array([2, ...new Uint8Array(64).fill(1)]))
    for (const over of [{ p256dh: offCurve }, { p256dh: compressedSized }, { p256dh: 42 }, { auth: b64url(new Uint8Array(15)) }]) {
      const res = await post(env, '/api/push/subscribe', subscribeBody(endpoint('a'), over))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Bad keys' })
    }
    expect(sql.exec('SELECT COUNT(*) AS n FROM subs').one().n).toBe(0)
  })
})

describe('push subscribe: rate limit per address', () => {
  it(`allows ${SUBSCRIBE_PER_HOUR} new devices per IPv6 /64 per hour, then 429; other addresses and known devices are unaffected`, async () => {
    const { env } = setup()
    for (let i = 0; i < SUBSCRIBE_PER_HOUR; i++) {
      expect((await post(env, '/api/push/subscribe', subscribeBody(endpoint(i)), `2001:db8:1:2::${i.toString(16)}`)).status).toBe(200)
    }
    const over = await post(env, '/api/push/subscribe', subscribeBody(endpoint('x')), '2001:db8:1:2:ffff::9')
    expect(over.status).toBe(429)
    expect(await over.json()).toEqual({ error: 'Too many requests' })
    // A device that is already stored can always refresh itself.
    expect((await post(env, '/api/push/subscribe', subscribeBody(endpoint(0)), '2001:db8:1:2::1')).status).toBe(200)
    // Another /64 and an IPv4 address have their own allowance.
    expect((await post(env, '/api/push/subscribe', subscribeBody(endpoint('y')), '2001:db8:1:3::1')).status).toBe(200)
    expect((await post(env, '/api/push/subscribe', subscribeBody(endpoint('z')), '5.6.7.8')).status).toBe(200)
  })

  it('resets the next hour', async () => {
    const { store } = setup()
    const input = (ep: string) => ({ endpoint: ep, p256dh: goodKey, auth: goodAuth, tz: 'UTC', remindMin: DUE_MIN, doneDate: null })
    for (let i = 0; i < SUBSCRIBE_PER_HOUR; i++) expect(await store.subscribe(input(endpoint(i)), '1.1.1.1', NOW)).toBe('ok')
    expect(await store.subscribe(input(endpoint('x')), '1.1.1.1', NOW)).toBe('limited')
    expect(await store.subscribe(input(endpoint('x')), '1.1.1.1', NOW + 3_600_000)).toBe('ok')
  })
})

describe('push store: schema', () => {
  it('adds the fails column to a table made by an older version, keeping its rows', () => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite.exec(`CREATE TABLE subs (
      endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      tz TEXT NOT NULL, remind_min INTEGER NOT NULL,
      done_date TEXT, sent_date TEXT, last_seen INTEGER NOT NULL, created INTEGER NOT NULL)`)
    sqlite.prepare("INSERT INTO subs VALUES ('e', 'k', 'a', 'UTC', 0, NULL, NULL, 1, 1)").run()
    const { sql } = setup(sqlite)
    expect(fails(sql, 'e')).toBe(0)
    setup(sqlite) // constructing again is harmless
    expect(fails(sql, 'e')).toBe(0)
  })
})

describe('push store: tick', () => {
  it('forgets a device after MAX_FAILS failed sends in a row (errors or refusals), and a success resets the count', async () => {
    const { store, sql } = setup()
    seed(sql, 'e1', NOW - DAY)
    send.mockResolvedValueOnce(500).mockRejectedValueOnce(new Error('network'))
    await store.tick(NOW)
    await store.tick(NOW)
    expect(fails(sql, 'e1')).toBe(2)
    send.mockResolvedValueOnce(201)
    expect(await store.tick(NOW)).toEqual({ sent: 1, removed: 0, failed: 0 })
    expect(fails(sql, 'e1')).toBe(0)

    sql.exec('UPDATE subs SET sent_date = NULL') // due again
    send.mockResolvedValue(429)
    for (let i = 1; i < MAX_FAILS; i++) expect(await store.tick(NOW)).toEqual({ sent: 0, removed: 0, failed: 1 })
    expect(fails(sql, 'e1')).toBe(MAX_FAILS - 1)
    expect(await store.tick(NOW)).toEqual({ sent: 0, removed: 1, failed: 1 })
    expect(fails(sql, 'e1')).toBeUndefined()
  })

  it('still removes a device at once when the push service says it is gone', async () => {
    const { store, sql } = setup()
    seed(sql, 'e1', NOW - DAY)
    send.mockResolvedValue(410)
    expect(await store.tick(NOW)).toEqual({ sent: 0, removed: 1, failed: 0 })
  })

  it('prunes devices not seen for 60 days', async () => {
    const { store, sql } = setup()
    seed(sql, 'old', NOW - STALE_MS - 1)
    seed(sql, 'recent', NOW - STALE_MS + DAY)
    const r = await store.tick(NOW)
    expect(r.removed).toBe(1)
    expect(sql.exec('SELECT endpoint FROM subs').toArray()).toEqual([{ endpoint: 'recent' }])
  })

  it('sends to the most recently seen devices first when more are due than one run sends', async () => {
    const { store, sql } = setup()
    for (let i = 0; i < 45; i++) seed(sql, 'e' + i, NOW - DAY + i * 60_000) // e44 is the most recent
    send.mockResolvedValue(201)
    expect((await store.tick(NOW)).sent).toBe(40)
    const sentTo = send.mock.calls.map((c) => c[0].endpoint)
    expect(new Set(sentTo)).toEqual(new Set(Array.from({ length: 40 }, (_, k) => 'e' + (44 - k))))
  })
})

describe('push subscribe: full', () => {
  it('prunes stale devices before refusing a new one as Full', async () => {
    const { store, sql } = setup()
    const input = (ep: string) => ({ endpoint: ep, p256dh: goodKey, auth: goodAuth, tz: 'UTC', remindMin: DUE_MIN, doneDate: null })
    const insert = sql.sqlite.prepare("INSERT INTO subs (endpoint, p256dh, auth, tz, remind_min, last_seen, created) VALUES (?, 'k', 'a', 'UTC', 0, ?, 0)")
    sql.sqlite.exec('BEGIN')
    for (let i = 0; i < 10_000; i++) insert.run('s' + i, i < 10 ? NOW - STALE_MS - 1 : NOW)
    sql.sqlite.exec('COMMIT')
    expect(await store.subscribe(input('new1'), 'ip', NOW)).toBe('ok') // 10 stale rows pruned
    sql.sqlite.exec('UPDATE subs SET last_seen = ' + NOW)
    for (let i = 0; i < 9; i++) expect(await store.subscribe(input('more' + i), 'ip2', NOW)).toBe('ok')
    expect(await store.subscribe(input('one-too-many'), 'ip3', NOW)).toBe('full')
  })
})
