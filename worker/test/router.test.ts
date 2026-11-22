import { describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE, CODE_TTL_MS, ERROR_STATUS, MAX_PUSH_PAGES, PAGE_KINDS, type PushRequest } from '../../shared'

// The Durable Object base class only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker, PushStore, accountsEnabled, leaderboardEnabled } = await import('../index')
const { csrfCheck } = await import('../http')
const { applyMigrations, sqliteDb } = await import('./sqliteDb')
const { DatabaseSync } = await import('node:sqlite')
const { readdirSync } = await import('node:fs')
const { dirname, join } = await import('node:path')
const { fileURLToPath } = await import('node:url')

import type { Env } from '../env'

const ASSET = 'asset!'
function makeEnv(extra: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: async () => new Response(ASSET) } as unknown as Fetcher,
    PUSH: { idFromName: () => 'id', get: () => ({ publicKey: async () => 'PUBKEY' }) } as unknown as Env['PUSH'],
    SITE_URL: 'https://example.test',
    ...extra,
  }
}
const ctx = { waitUntil() {} } as unknown as ExecutionContext
const call = (req: Request, env: Env) => worker.fetch!(req as never, env, ctx)
const get = (path: string) => new Request('https://example.test' + path)
const post = (path: string, headers: Record<string, string> = {}) =>
  new Request('https://example.test' + path, { method: 'POST', body: '{}', headers: { Origin: 'https://example.test', [CSRF_HEADER]: CSRF_HEADER_VALUE, ...headers } })

describe('router', () => {
  it('still exports the Durable Object class and a scheduled handler', () => {
    expect(typeof PushStore).toBe('function')
    expect(typeof worker.scheduled).toBe('function')
  })

  it('serves /api/push/key through the router', async () => {
    const res = await call(get('/api/push/key'), makeEnv())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ publicKey: 'PUBKEY' })
  })

  it('passes other paths to the static assets', async () => {
    expect(await (await call(get('/index.html'), makeEnv())).text()).toBe(ASSET)
  })

  it('reports everything off by default', async () => {
    const res = await call(get('/api/config'), makeEnv())
    expect(await res.json()).toEqual({ accounts: false, leaderboard: false })
  })

  it('answers 404 for account routes when the flags are off', async () => {
    const env = makeEnv({ TEST_DB: sqliteDb() })
    for (const p of ['/api/auth/start', '/api/sync/pull', '/api/account/me', '/api/board']) {
      expect((await call(post(p), env)).status).toBe(404)
      expect((await call(get(p), env)).status).toBe(404)
    }
  })

  it('treats a flag without a database as off', async () => {
    const env = makeEnv({ FEATURE_ACCOUNTS: '1', FEATURE_LEADERBOARD: '1' })
    expect(accountsEnabled(env)).toBe(false)
    expect(leaderboardEnabled(env)).toBe(false)
    expect(await (await call(get('/api/config'), env)).json()).toEqual({ accounts: false, leaderboard: false })
    expect((await call(post('/api/auth/start'), env)).status).toBe(404)
  })

  it('turns accounts on only for flag "1" with a database', async () => {
    const db = sqliteDb()
    expect(accountsEnabled(makeEnv({ FEATURE_ACCOUNTS: 'true', TEST_DB: db }))).toBe(false)
    const env = makeEnv({ FEATURE_ACCOUNTS: '1', TEST_DB: db })
    expect(await (await call(get('/api/config'), env)).json()).toEqual({ accounts: true, leaderboard: false })
    const res = await call(post('/api/sync/push'), env)
    expect(res.status).toBe(401) // sync is implemented: it needs a session
    expect(await res.json()).toEqual({ error: 'unauthorized' })
    expect((await call(get('/api/board'), env)).status).toBe(404)
  })

  it('needs accounts for the leaderboard', async () => {
    const db = sqliteDb()
    expect(leaderboardEnabled(makeEnv({ FEATURE_LEADERBOARD: '1', TEST_DB: db }))).toBe(false)
    const env = makeEnv({ FEATURE_ACCOUNTS: '1', FEATURE_LEADERBOARD: '1', TEST_DB: db })
    expect(await (await call(get('/api/config'), env)).json()).toEqual({ accounts: true, leaderboard: true })
    expect((await call(get('/api/board'), env)).status).toBe(401) // implemented: needs a session
    expect((await call(get('/api/sync/pull'), env)).status).toBe(401) // implemented: needs a session
    expect((await call(get('/api/account/nope-route-ok'), env)).status).toBe(501)
  })

  it('applies the CSRF check to mutating account requests', async () => {
    const env = makeEnv({ FEATURE_ACCOUNTS: '1', TEST_DB: sqliteDb() })
    const noHeader = new Request('https://example.test/api/auth/start', { method: 'POST', body: '{}' })
    expect((await call(noHeader, env)).status).toBe(403)
  })

  it('leaves unknown /api paths to the asset handler', async () => {
    expect(await (await call(get('/api/other'), makeEnv())).text()).toBe(ASSET)
  })
})

describe('csrfCheck', () => {
  const req = (method: string, headers: Record<string, string> = {}) => new Request('https://example.test/api/x', { method, headers })
  it('lets safe verbs through', () => {
    expect(csrfCheck(req('GET'))).toBeNull()
    expect(csrfCheck(req('HEAD'))).toBeNull()
  })
  it('requires the custom header on mutating verbs', () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(csrfCheck(req(m))?.status).toBe(403)
      expect(csrfCheck(req(m, { [CSRF_HEADER]: 'nope' }))?.status).toBe(403)
      expect(csrfCheck(req(m, { [CSRF_HEADER]: CSRF_HEADER_VALUE }))).toBeNull()
    }
  })
  it('rejects a foreign Origin even with the header', () => {
    expect(csrfCheck(req('POST', { [CSRF_HEADER]: CSRF_HEADER_VALUE, Origin: 'https://evil.test' }))?.status).toBe(403)
    expect(csrfCheck(req('POST', { [CSRF_HEADER]: CSRF_HEADER_VALUE, Origin: 'https://example.test' }))).toBeNull()
  })
})

describe('migrations', () => {
  const tables = (db: InstanceType<typeof DatabaseSync>) =>
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name").all().map((r) => String(r.name))

  it('create every table', () => {
    expect(tables(sqliteDb().sqlite)).toEqual(['admin_grants', 'admin_invites', 'feedback', 'group_focus', 'groups', 'memberships', 'otp', 'pages', 'profiles', 'rate', 'reports', 'sessions', 'teacher_requests', 'user_lesson_weeks', 'users', 'weekly_scores'])
  })

  it('can be run twice safely', () => {
    const sqlite = new DatabaseSync(':memory:')
    const files = readdirSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort()
    expect(applyMigrations(sqlite)).toEqual(files)
    expect(applyMigrations(sqlite)).toEqual([])
    expect(tables(sqlite)).toHaveLength(16)
  })

  it('support the Db interface (insert, first, all, batch, cascade)', async () => {
    const db = sqliteDb()
    await db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, ?)').bind('u1', 'a@b.test', 1).run()
    await db.batch([
      db.prepare('INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, ?, ?, ?, ?, ?)').bind('u1', 'cards', 0, 1, 1, '{}'),
      db.prepare('INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, ?, ?, ?, ?, ?)').bind('u1', 'days', 0, 1, 2, '{}'),
    ])
    expect((await db.prepare('SELECT * FROM users WHERE id = ?').bind('u1').first<{ email: string }>())?.email).toBe('a@b.test')
    expect((await db.prepare('SELECT kind FROM pages ORDER BY seq').all<{ kind: string }>()).results.map((r) => r.kind)).toEqual(['cards', 'days'])
    await expect(db.prepare('INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, ?, ?, ?, ?, ?)').bind('u1', 'bogus', 0, 1, 1, '{}').run()).rejects.toThrow()
    await db.prepare('DELETE FROM users WHERE id = ?').bind('u1').run()
    expect((await db.prepare('SELECT COUNT(*) AS n FROM pages').first<{ n: number }>())?.n).toBe(0)
  })
})

describe('shared contracts', () => {
  it('export the limits and kinds', () => {
    expect(MAX_PUSH_PAGES).toBe(8)
    expect(CODE_TTL_MS).toBe(600_000)
    expect(PAGE_KINDS).toHaveLength(5)
    expect(ERROR_STATUS.rate_limited).toBe(429)
    const req: PushRequest = { deviceId: 'd', epoch: 0, schema: 1, pages: [] }
    expect(req.pages).toEqual([])
  })
})

describe('two hosts (move to the new domain)', () => {
  const moveEnv = (now: number) => makeEnv({ SITE_URL: 'https://tctrainer.app', OLD_HOST: 'tctrainer.jaibock.workers.dev', MOVE_REDIRECT_AFTER: '2027-01-04', TEST_NOW: () => now })
  const BEFORE = Date.UTC(2027, 0, 3)
  const AFTER = Date.UTC(2027, 0, 4)

  it('redirects www and, once the date is reached, the old host', async () => {
    const www = await call(new Request('https://www.tctrainer.app/x?y=1'), moveEnv(BEFORE))
    expect([www.status, www.headers.get('Location')]).toEqual([301, 'https://tctrainer.app/x?y=1'])
    const old = new Request('https://tctrainer.jaibock.workers.dev/')
    expect((await call(old, moveEnv(BEFORE))).status).toBe(200)
    expect((await call(old, moveEnv(AFTER))).status).toBe(301)
    expect((await call(new Request('https://tctrainer.jaibock.workers.dev/api/config'), moveEnv(AFTER))).status).toBe(410)
    expect((await call(new Request('https://tctrainer.app/api/config'), moveEnv(AFTER))).status).toBe(200)
  })

  it('csrfCheck accepts the origin of whichever host served the request (new host and old host)', () => {
    for (const host of ['tctrainer.app', 'tctrainer.jaibock.workers.dev']) {
      const ok = new Request(`https://${host}/api/sync/push`, { method: 'POST', headers: { Origin: `https://${host}`, [CSRF_HEADER]: CSRF_HEADER_VALUE } })
      expect(csrfCheck(ok)).toBeNull()
    }
    const cross = new Request('https://tctrainer.app/api/sync/push', { method: 'POST', headers: { Origin: 'https://tctrainer.jaibock.workers.dev', [CSRF_HEADER]: CSRF_HEADER_VALUE } })
    expect(csrfCheck(cross)?.status).toBe(403)
  })
})
