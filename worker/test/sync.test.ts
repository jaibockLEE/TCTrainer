import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CSRF_HEADER, CSRF_HEADER_VALUE, MAX_PUSH_PAGES, pageNumber, SYNC_SCHEMA, type PageKind, type PullResponse, type PushResponse,
} from '../../shared'
import {
  groupCards, groupDays, groupLessons, groupMastery, groupReviews, pagesToBackup, type CardRow, type PageDraft,
} from '../../shared/convert'

// The Durable Object base class only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const { default: worker } = await import('../index')
const { sqliteDb } = await import('./sqliteDb')
const { clearAfterPushHooks, registerAfterPush, runAfterPush } = await import('../hooks')

import type { Db, Stmt } from '../db'
import type { Env } from '../env'

const SECRET = 'test-secret-test-secret-test-secret-123456'
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)
const D1 = new Date(Date.UTC(2026, 9, 15, 8, 30, 15))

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
    TEST_DB: db as Db,
    TEST_NOW: () => clock.t,
    ...extra,
  } as Env
  async function api(method: string, path: string, body?: unknown, cookie?: string, raw?: string) {
    const headers: Record<string, string> = { Origin: 'https://example.test', [CSRF_HEADER]: CSRF_HEADER_VALUE }
    if (cookie) headers.Cookie = cookie
    const res = await worker.fetch!(
      new Request('https://example.test' + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }) as never,
      env,
      ctx,
    )
    await Promise.allSettled(pending.splice(0))
    return res
  }
  async function signIn(email: string, deviceId = 'device-aaaa1111') {
    const s = await api('POST', '/api/auth/start', { email, confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    const v = await api('POST', '/api/auth/verify', { email, code, deviceId, label: 'Test' })
    expect(v.status).toBe(200)
    return v.headers.get('Set-Cookie')!.split(';')[0]!
  }
  const userId = async (email: string) => (await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>())!.id

  const wire = (drafts: PageDraft[], baseRevs: Record<string, number> = {}) =>
    drafts.map((d) => ({ kind: d.kind, page: pageNumber(d.kind, d.pageId), baseRev: baseRevs[`${d.kind}/${d.pageId}`] ?? 0, data: d.data }))
  const push = (cookie: string | undefined, pages: unknown[], o: { epoch?: number; schema?: number; deviceId?: string } = {}) =>
    api('POST', '/api/sync/push', { deviceId: o.deviceId ?? 'device-aaaa1111', epoch: o.epoch ?? 0, schema: o.schema ?? SYNC_SCHEMA, pages }, cookie)
  const pushDrafts = (cookie: string, drafts: PageDraft[], o: { epoch?: number; baseRevs?: Record<string, number> } = {}) =>
    push(cookie, wire(drafts, o.baseRevs), o)
  const pull = (cookie: string | undefined, query = '') => api('GET', '/api/sync/pull' + query, undefined, cookie)
  return { clock, db, env, api, signIn, userId, push, pushDrafts, pull, wire }
}

const card = (wordId: string, skill = 'recall', extra: object = {}): CardRow => ({
  id: `${wordId}:${skill}`, wordId, skill, introduced: '2026-10-05', due: D1, stability: 3.5, difficulty: 5.25, elapsed_days: 2,
  scheduled_days: 4, learning_steps: 0, reps: 3, lapses: 1, state: 2, last_review: new Date(D1.getTime() - 864e5), ...extra,
})
const day = (date: string, xp = 10) => ({ date, answers: { a: 3 }, finished: ['x'], xp })
const lesson = (lessonId: string) => ({
  lessonId, completedAt: D1, runs: 2, bestAccuracy: 0.9, lastAccuracy: 0.8, xpTotal: 40, missed: { w1: 2 },
})
const mastery = (key: string) => ({
  key, kind: (key[0] === 'w' ? 'word' : 'char') as 'word' | 'char', level: 2, lastGainDay: '2026-10-14', passDays: ['2026-10-14'], updatedAt: 1_760_000_000_000,
})
const monthDrafts = (months: string[]) => months.flatMap((m) => groupDays([day(`${m}-05`)]))
const jsonOf = async <T>(res: Response) => (await res.json()) as T

afterEach(() => clearAfterPushHooks())

describe('sync auth and routing', () => {
  it('requires a session for every sync route and export', async () => {
    const h = harness()
    expect((await h.pull(undefined)).status).toBe(401)
    expect((await h.push(undefined, [])).status).toBe(401)
    expect((await h.api('POST', '/api/sync/reset', { confirm: true })).status).toBe(401)
    expect((await h.api('GET', '/api/account/export')).status).toBe(401)
  })

  it('is dark (404) when the flag or the database is missing', async () => {
    const off = harness({ FEATURE_ACCOUNTS: '0' })
    expect((await off.pull('tcs=x')).status).toBe(404)
    expect((await off.push('tcs=x', [])).status).toBe(404)
    expect((await off.api('GET', '/api/account/export')).status).toBe(404)
    const noDb = harness({ TEST_DB: undefined })
    expect((await noDb.pull('tcs=x')).status).toBe(404)
  })

  it('unknown sync paths are 404', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    expect((await h.api('GET', '/api/sync/nope', undefined, cookie)).status).toBe(404)
    expect((await h.api('GET', '/api/sync/push', undefined, cookie)).status).toBe(404)
  })
})

describe('push and pull', () => {
  it('pushes pages of every kind and pulls them back', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const drafts: PageDraft[] = [
      ...groupCards([card('alpha')]), ...groupMastery([mastery('w:alpha')]), ...groupDays([day('2026-10-14')]),
      ...groupLessons([lesson('L1')]), ...groupReviews([{ cardId: 'alpha:recall', rating: 3, stateBefore: 2, reviewedAt: D1, durationMs: 800 }], 'device-aaaa1111'),
    ]
    const res = await h.pushDrafts(cookie, drafts)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const out = await jsonOf<PushResponse>(res)
    expect(out.epoch).toBe(0)
    expect(out.seq).toBe(1)
    expect(out.pages).toHaveLength(5)
    for (const r of out.pages) {
      expect(r.status).toBe('ok')
      expect(r.rev).toBe(1)
      expect(r.data).toBeUndefined() // nothing differed from what was pushed
    }
    const pulled = await jsonOf<PullResponse>(await h.pull(cookie))
    expect(pulled.more).toBe(false)
    expect(pulled.seq).toBe(1)
    expect(pulled.pages).toHaveLength(5)
    const kinds = new Set<PageKind>(pulled.pages.map((p) => p.kind))
    expect(kinds.size).toBe(5)
    for (const p of pulled.pages) {
      const d = drafts.find((x) => x.kind === p.kind)!
      expect(p.page).toBe(pageNumber(p.kind, d.pageId))
      expect(p.data).toEqual(d.data)
      expect(p.seq).toBe(1)
      expect(p.rev).toBe(1)
    }
  })

  it('cursor: pull since the last seq returns nothing, later writes show up', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    await h.pushDrafts(cookie, monthDrafts(['2026-08']))
    const first = await jsonOf<PullResponse>(await h.pull(cookie, '?since=0'))
    expect(first.pages).toHaveLength(1)
    const none = await jsonOf<PullResponse>(await h.pull(cookie, `?since=${first.seq}`))
    expect(none).toMatchObject({ pages: [], more: false, seq: first.seq, epoch: 0 })
    await h.pushDrafts(cookie, monthDrafts(['2026-09']))
    const next = await jsonOf<PullResponse>(await h.pull(cookie, `?since=${first.seq}`))
    expect(next.pages.map((p) => p.page)).toEqual([pageNumber('days', '2026-09')])
    expect(next.seq).toBe(2)
    // orders by seq
    const all = await jsonOf<PullResponse>(await h.pull(cookie))
    expect(all.pages.map((p) => p.seq)).toEqual([1, 2])
  })

  it('paginates with limit and more, never splitting a push', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    await h.pushDrafts(cookie, monthDrafts(['2026-01', '2026-02']))
    await h.pushDrafts(cookie, monthDrafts(['2026-03', '2026-04']))
    await h.pushDrafts(cookie, monthDrafts(['2026-05', '2026-06']))
    const seen: number[] = []
    let since = 0, rounds = 0, more = true
    while (more) {
      const r = await jsonOf<PullResponse>(await h.pull(cookie, `?since=${since}&limit=3`))
      expect(r.pages.length).toBeLessThanOrEqual(3)
      expect(r.pages.length).toBeGreaterThan(0)
      seen.push(...r.pages.map((p) => p.page))
      since = r.seq
      more = r.more
      expect(++rounds).toBeLessThan(10)
    }
    expect(rounds).toBe(3)
    expect(seen.sort()).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => pageNumber('days', m)))
    // limit is capped at 8 and a first group larger than the limit is returned whole
    const big = harness()
    const c2 = await big.signIn('b@x.test')
    await big.pushDrafts(c2, monthDrafts(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08']))
    const r = await jsonOf<PullResponse>(await big.pull(c2, '?limit=2'))
    expect(r.pages).toHaveLength(8)
    expect(r.more).toBe(false)
    expect((await jsonOf<PullResponse>(await big.pull(c2, '?limit=100'))).pages).toHaveLength(8)
    expect((await big.pull(c2, '?since=-1')).status).toBe(400)
    expect((await big.pull(c2, '?limit=0')).status).toBe(400)
  })

  it('a replayed push is idempotent', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const drafts = [...groupCards([card('alpha'), card('beta')]), ...groupDays([day('2026-10-14')])]
    const a = await jsonOf<PushResponse>(await h.pushDrafts(cookie, drafts))
    const b = await jsonOf<PushResponse>(await h.pushDrafts(cookie, drafts))
    expect(b).toEqual(a)
    expect(b.seq).toBe(1)
    const rows = await h.db.prepare('SELECT rev, seq FROM pages').all<{ rev: number; seq: number }>()
    expect(rows.results.every((r) => r.rev === 1 && r.seq === 1)).toBe(true)
  })

  it('merges with the stored page and returns the merged data when it differs', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    // Two words on the same card page
    const first = 'w-merge'
    const second = Array.from({ length: 500 }, (_, i) => `x${i}`).find((w) => groupCards([card(w)])[0]!.pageId === groupCards([card(first)])[0]!.pageId)!
    await h.pushDrafts(cookie, groupCards([card(first)]))
    const res = await jsonOf<PushResponse>(await h.pushDrafts(cookie, groupCards([card(second)]), { baseRevs: {} }))
    const r = res.pages[0]!
    expect(r.status).toBe('ok')
    expect(r.rev).toBe(2)
    expect(Object.keys((r.data as { cards: object }).cards).sort()).toEqual([`${first}:recall`, `${second}:recall`].sort())
    expect(res.seq).toBe(2)
    const pulled = await jsonOf<PullResponse>(await h.pull(cookie))
    expect(pulled.pages).toHaveLength(1)
    expect(Object.keys((pulled.pages[0]!.data as { cards: object }).cards)).toHaveLength(2)
  })

  it('converges when a competing write lands between the read and the upsert', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const uid = await h.userId('a@x.test')
    const pageId = groupCards([card('w-race')])[0]!.pageId
    const same = (w: string) => groupCards([card(w)])[0]!.pageId === pageId
    const [w1, w2] = Array.from({ length: 800 }, (_, i) => `r${i}`).filter(same)
    await h.pushDrafts(cookie, groupCards([card('w-race')]))

    let fired = 0
    const real = h.db
    const wrap = (s: Stmt, sql: string): Stmt => ({
      bind: (...v) => wrap(s.bind(...v), sql),
      first: async <T,>() => {
        const r = await s.first<T>()
        if (/SELECT rev, data FROM pages/.test(sql) && fired++ === 0) {
          // another device's push commits now: adds w1's card, rev 1 -> 2
          const row = real.sqlite.prepare('SELECT data FROM pages WHERE user_id = ?').get(uid) as { data: string }
          const data = JSON.parse(row.data) as { cards: Record<string, unknown> }
          data.cards[`${w1}:recall`] = { ...groupCards([card(w1!)])[0]!.data.cards[`${w1}:recall`] }
          real.sqlite.prepare('UPDATE users SET seq = seq + 1 WHERE id = ?').run(uid)
          real.sqlite.prepare('UPDATE pages SET rev = rev + 1, seq = (SELECT seq FROM users WHERE id = ?), data = ? WHERE user_id = ?').run(uid, JSON.stringify(data), uid)
        }
        return r
      },
      all: <T,>() => s.all<T>(),
      run: () => s.run(),
    })
    h.env.TEST_DB = { ...real, prepare: (sql) => wrap(real.prepare(sql), sql), batch: (stmts) => real.batch(stmts) }

    const res = await jsonOf<PushResponse>(await h.pushDrafts(cookie, groupCards([card(w2!)])))
    expect(fired).toBeGreaterThanOrEqual(2) // read, lost the race, read again
    expect(res.pages[0]).toMatchObject({ status: 'ok', rev: 3 })
    const stored = JSON.parse((real.sqlite.prepare('SELECT data FROM pages WHERE user_id = ?').get(uid) as { data: string }).data) as { cards: object }
    expect(Object.keys(stored.cards).sort()).toEqual(['w-race:recall', `${w1}:recall`, `${w2}:recall`].sort())
    expect(Object.keys((res.pages[0]!.data as { cards: object }).cards)).toHaveLength(3)
  })

  it('rejects an invalid page per page while the valid ones succeed', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const good = h.wire(monthDrafts(['2026-10']))[0]!
    const wrongPage = { ...good, page: good.page + 1 } // days page number that does not match the month inside
    const futureDay = h.wire(groupDays([day('2030-01-01')]))[0]!
    const badKind = { kind: 'nope', page: 0, baseRev: 0, data: {} }
    const badCard = h.wire(groupCards([card('alpha')]))[0]!
    ;(badCard.data as { cards: Record<string, { stability: unknown }> }).cards['alpha:recall']!.stability = 'lots'
    const res = await h.push(cookie, [wrongPage, good, futureDay, badKind, badCard, 'junk'])
    expect(res.status).toBe(200)
    const out = await jsonOf<PushResponse>(res)
    expect(out.pages.map((p) => p.status)).toEqual(['rejected', 'ok', 'rejected', 'rejected', 'rejected', 'rejected'])
    expect(out.pages[0]!.errors!.length).toBeGreaterThan(0)
    expect(out.pages[4]!.errors!.join()).toContain('stability')
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM pages').first<{ n: number }>())!.n).toBe(1)
    // a page repeated within one push is rejected the second time
    const dup = await jsonOf<PushResponse>(await h.push(cookie, [good, good]))
    expect(dup.pages.map((p) => p.status)).toEqual(['ok', 'rejected'])
  })

  it('rejects cards that belong to another page', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const [d] = groupCards([card('alpha')])
    const other = (d!.pageId === 'c00' ? 'c01' : 'c00')
    const out = await jsonOf<PushResponse>(await h.push(cookie, [{ kind: 'cards', page: pageNumber('cards', other), baseRev: 0, data: d!.data }]))
    expect(out.pages[0]!.status).toBe('rejected')
    expect(out.pages[0]!.errors!.join()).toContain('another page')
  })

  it('rejects oversize bodies, too many pages and malformed bodies', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    expect((await h.api('POST', '/api/sync/push', { deviceId: 'd', epoch: 0, schema: 1, pages: [], pad: 'x'.repeat(300_000) }, cookie)).status).toBe(413)
    const many = h.wire(monthDrafts(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09']))
    expect(many.length).toBeGreaterThan(MAX_PUSH_PAGES)
    expect((await h.push(cookie, many)).status).toBe(413)
    expect((await h.api('POST', '/api/sync/push', undefined, cookie, 'not json')).status).toBe(400)
    expect((await h.api('POST', '/api/sync/push', { epoch: 0, schema: 1, pages: [] }, cookie)).status).toBe(400)
    expect((await h.api('POST', '/api/sync/push', { deviceId: 'd', epoch: 0, schema: 1, pages: {} }, cookie)).status).toBe(400)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM pages').first<{ n: number }>())!.n).toBe(0)
  })

  it('schema: below the minimum is 426, a larger unknown one is accepted', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const res = await h.push(cookie, [], { schema: 0 })
    expect(res.status).toBe(426)
    expect(await res.json()).toEqual({ error: 'upgrade_required' })
    expect((await h.push(cookie, h.wire(monthDrafts(['2026-10'])), { schema: SYNC_SCHEMA + 5 })).status).toBe(200)
  })

  it('an epoch mismatch is 409 and a reset starts a new epoch', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    await h.pushDrafts(cookie, monthDrafts(['2026-10']))
    expect((await h.api('POST', '/api/sync/reset', {}, cookie)).status).toBe(400)
    expect((await h.api('POST', '/api/sync/reset', { confirm: false }, cookie)).status).toBe(400)
    expect((await h.pull(cookie)).status).toBe(200)
    const reset = await h.api('POST', '/api/sync/reset', { confirm: true }, cookie)
    expect(reset.status).toBe(200)
    expect(await jsonOf<{ epoch: number }>(reset)).toMatchObject({ epoch: 1 })
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM pages').first<{ n: number }>())!.n).toBe(0)
    // the old device still pushes epoch 0
    const stale = await h.pushDrafts(cookie, monthDrafts(['2026-10']), { epoch: 0 })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({ error: 'epoch_changed', epoch: 1 })
    expect((await h.pull(cookie, '?epoch=0')).status).toBe(409)
    const pulled = await jsonOf<PullResponse>(await h.pull(cookie))
    expect(pulled).toMatchObject({ pages: [], epoch: 1, more: false })
    // after adopting the new epoch it pushes fine, and the seq kept growing
    const ok = await jsonOf<PushResponse>(await h.pushDrafts(cookie, monthDrafts(['2026-10']), { epoch: 1 }))
    expect(ok.pages[0]).toMatchObject({ status: 'ok', rev: 1 })
    expect(ok.seq).toBe(2)
    expect(ok.epoch).toBe(1)
  })

  it('a database failure is a 503 without SQL in the body', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const real = h.db
    const boom = (sql: string): Stmt => {
      const f = async () => { throw new Error('D1_ERROR: write quota exceeded: INSERT INTO pages secret-sql') }
      return { bind: () => boom(sql), first: f, all: f, run: f }
    }
    h.env.TEST_DB = { ...real, prepare: (sql) => (/pages|users SET seq|FROM users WHERE id = \? AND deleted/.test(sql) ? boom(sql) : real.prepare(sql)), batch: real.batch }
    const push = await h.pushDrafts(cookie, monthDrafts(['2026-10']))
    expect(push.status).toBe(503)
    const text = await push.text()
    expect(JSON.parse(text)).toEqual({ error: 'unavailable' })
    expect(text).not.toMatch(/INSERT|pages|D1_ERROR/)
    expect((await h.pull(cookie)).status).toBe(503)
    // a failing batch (write quota) is caught as well
    h.env.TEST_DB = { ...real, prepare: real.prepare, batch: async () => { throw new Error('D1 quota') } }
    expect((await h.pushDrafts(cookie, monthDrafts(['2026-10']))).status).toBe(503)
  })

  it('never reads or writes another user\'s pages', async () => {
    const h = harness()
    const a = await h.signIn('a@x.test', 'device-aaaa1111')
    const b = await h.signIn('b@x.test', 'device-bbbb2222')
    await h.pushDrafts(a, [...groupCards([card('alpha')]), ...monthDrafts(['2026-10'])])
    expect((await jsonOf<PullResponse>(await h.pull(b))).pages).toEqual([])
    // b pushes the very same page numbers with a different content; a's stored copy is untouched
    const bOut = await jsonOf<PushResponse>(await h.pushDrafts(b, [...groupCards([card('beta')]), ...groupDays([day('2026-10-09', 99)])]))
    expect(bOut.pages.every((p) => p.status === 'ok' && p.rev === 1)).toBe(true)
    const aPull = await jsonOf<PullResponse>(await h.pull(a))
    expect(JSON.stringify(aPull)).not.toContain('beta')
    expect(JSON.stringify(aPull)).not.toContain('2026-10-09')
    const bPull = await jsonOf<PullResponse>(await h.pull(b))
    expect(JSON.stringify(bPull)).not.toContain('alpha')
    // a reset by b leaves a's pages alone
    await h.api('POST', '/api/sync/reset', { confirm: true }, b)
    expect((await jsonOf<PullResponse>(await h.pull(a))).pages).toHaveLength(2)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM pages').first<{ n: number }>())!.n).toBe(2)
    // exports are separate too
    const aExport = JSON.stringify(await (await h.api('GET', '/api/account/export', undefined, a)).json())
    expect(aExport).toContain('alpha')
    expect(aExport).not.toContain('beta')
  })
})

describe('synced lesson selection (prefs on the lessons page)', () => {
  const page = (prefs?: unknown) => [{ kind: 'lessons' as const, pageId: 'all', data: { schema: SYNC_SCHEMA, lessons: {}, ...(prefs ? { prefs } : {}) } as never }] as PageDraft[]

  it('merges what two devices pushed per lesson, keeps it when an older client pushes a page without prefs, and rejects bad data', async () => {
    const h = harness()
    const cookie = await h.signIn('p@x.test')
    const t = h.clock.t
    const a = await h.pushDrafts(cookie, page({ sel: { '1-1': { on: true, at: t } }, vals: { dailyGoal: { v: 20, at: t } } }), { epoch: 0 })
    expect(a.status).toBe(200)
    const b = await jsonOf<PushResponse>(await h.pushDrafts(cookie, page({ sel: { '1-2': { on: true, at: t + 1 }, '1-1': { on: false, at: t + 2 } } }), { epoch: 0, baseRevs: { 'lessons/all': 1 } }))
    expect(b.pages[0]!.status).toBe('ok')
    // an older client's page has no prefs: the stored ones survive
    await h.pushDrafts(cookie, page(), { epoch: 0, baseRevs: { 'lessons/all': 2 } })
    const pulled = await jsonOf<PullResponse>(await h.pull(cookie))
    const stored = pulled.pages.find((p) => p.kind === 'lessons')!.data as { prefs: { sel: Record<string, unknown>; vals: Record<string, unknown> } }
    expect(stored.prefs.sel).toEqual({ '1-1': { on: false, at: t + 2 }, '1-2': { on: true, at: t + 1 } })
    expect(stored.prefs.vals).toEqual({ dailyGoal: { v: 20, at: t } })

    for (const bad of [
      { sel: { nope: { on: true, at: t } } },
      { sel: { '1-1': { on: 'yes', at: t } } },
      { sel: { '1-1': { on: true, at: t + 60 * 60_000 } } },
      { vals: { dailyGoal: { v: 'x', at: t } } },
      { sel: Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`${(i % 99) + 1}-${Math.floor(i / 99) + 1}`, { on: true, at: t }])) },
    ]) {
      const r = await jsonOf<PushResponse>(await h.pushDrafts(cookie, page(bad), { epoch: 0, baseRevs: { 'lessons/all': 3 } }))
      expect(r.pages[0]!.status, JSON.stringify(bad).slice(0, 60)).toBe('rejected')
    }
  })
})

describe('after-push hooks', () => {
  it('runs registered hooks with the changed kinds, only when something changed', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const uid = await h.userId('a@x.test')
    const calls: { userId: string; kinds: PageKind[]; now: number }[] = []
    registerAfterPush(({ userId, kinds, now, db, env }) => {
      expect(db).toBeTruthy()
      expect(env.FEATURE_ACCOUNTS).toBe('1')
      calls.push({ userId, kinds, now })
    })
    const drafts = [...groupDays([day('2026-10-14')]), ...groupLessons([lesson('L1')])]
    await h.pushDrafts(cookie, drafts)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.userId).toBe(uid)
    expect(calls[0]!.kinds.sort()).toEqual(['days', 'lessons'])
    expect(calls[0]!.now).toBe(T0)
    await h.pushDrafts(cookie, drafts) // replay: nothing changed
    expect(calls).toHaveLength(1)
    // rejected pages do not trigger it
    await h.push(cookie, [{ kind: 'days', page: 5, baseRev: 0, data: {} }])
    expect(calls).toHaveLength(1)
  })

  it('swallows hook failures, logs without details and keeps later hooks running', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    let later = 0
    registerAfterPush(() => { throw new Error('secret@example.test exploded') })
    registerAfterPush(async () => { await Promise.reject(new Error('async boom')) })
    registerAfterPush(() => { later++ })
    const res = await h.pushDrafts(cookie, monthDrafts(['2026-10']))
    expect(res.status).toBe(200)
    expect(later).toBe(1)
    const logged = warn.mock.calls.flat().join(' ')
    expect(logged).toContain('hook failed')
    expect(logged).not.toContain('secret@example.test')
    warn.mockRestore()
  })

  it('registerAfterPush returns an unregister function', async () => {
    let n = 0
    const off = registerAfterPush(() => { n++ })
    const args = { env: {} as Env, db: sqliteDb() as Db, userId: 'u', kinds: ['cards'] as PageKind[], now: 1 }
    await runAfterPush(args)
    off()
    await runAfterPush(args)
    expect(n).toBe(1)
  })
})

describe('export', () => {
  it('rebuilds a format-5 backup from the stored pages', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const rows = {
      cards: [card('alpha'), card('alpha', 'meaning', { last_review: undefined }), card('beta')],
      reviews: [{ cardId: 'alpha:recall', rating: 3, stateBefore: 2, reviewedAt: D1, durationMs: 800 }],
      days: [day('2026-10-14'), day('2026-09-30')],
      lessons: [lesson('L1')],
      mastery: [mastery('w:alpha'), mastery('c:你')],
    }
    const drafts: PageDraft[] = [
      ...groupCards(rows.cards), ...groupMastery(rows.mastery), ...groupDays(rows.days), ...groupLessons(rows.lessons),
      ...groupReviews(rows.reviews, 'device-aaaa1111'),
    ]
    await h.pushDrafts(cookie, drafts.slice(0, MAX_PUSH_PAGES))
    if (drafts.length > MAX_PUSH_PAGES) await h.pushDrafts(cookie, drafts.slice(MAX_PUSH_PAGES))
    const res = await h.api('GET', '/api/account/export', undefined, cookie)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="tctrainer-progress-2026-11-01.json"')
    expect(res.headers.get('Content-Type')).toContain('application/json')
    const backup = await jsonOf<ReturnType<typeof pagesToBackup>>(res)
    expect(backup.app).toBe('tc-trainer')
    expect(backup.format).toBe(5)
    expect(backup.exportedAt).toBe(new Date(T0).toISOString())
    expect(backup).toEqual(pagesToBackup(drafts, new Date(T0)))
    expect(backup.cards.map((c) => c.id)).toEqual(['alpha:meaning', 'alpha:recall', 'beta:recall'])
    expect(backup.cards[1]!.due).toBe(D1.toISOString())
    expect('last_review' in backup.cards[0]!).toBe(false)
    expect(backup.reviews).toEqual([{ cardId: 'alpha:recall', rating: 3, stateBefore: 2, reviewedAt: D1.toISOString(), durationMs: 800 }])
    expect(backup.days.map((d) => d.date)).toEqual(['2026-09-30', '2026-10-14'])
    expect(backup.lessons[0]!.completedAt).toBe(D1.toISOString())
    expect(backup.mastery.map((m) => m.key)).toEqual(['c:你', 'w:alpha'])
    expect(backup.settings).toEqual({})
  })

  it('exports an empty but valid backup for a fresh account', async () => {
    const h = harness()
    const cookie = await h.signIn('a@x.test')
    const b = await jsonOf<ReturnType<typeof pagesToBackup>>(await h.api('GET', '/api/account/export', undefined, cookie))
    expect(b).toMatchObject({ app: 'tc-trainer', format: 5, cards: [], reviews: [], days: [], lessons: [], mastery: [] })
  })
})
