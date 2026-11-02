import { describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../../shared'
import {
  DELETE_AFTER_MS, GRACE_MS, SCORE_KEEP_MS, WARN_AFTER_MS, deleteOnDate, planRetention, type RetentionRow,
} from '../retention'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
const { default: worker } = await import('../index')
const { sqliteDb } = await import('./sqliteDb')
const { RETENTION_CRON, runRetention } = await import('../retentionJob')

import type { Db } from '../db'
import type { EmailMessage, EmailSender } from '../email/types'
import type { Env } from '../env'

const DAY = 86_400_000
const NOW = Date.UTC(2028, 5, 1, 3, 17, 0)
const row = (id: string, lastActive: number, warnedAt: number | null = null, email = `${id}@example.org`): RetentionRow => ({
  id, email, lastActive, warnedAt,
})

describe('planRetention', () => {
  it('warns at exactly the warn threshold, not a millisecond before', () => {
    expect(planRetention(NOW, [row('a', NOW - WARN_AFTER_MS)]).warn.map((w) => w.id)).toEqual(['a'])
    expect(planRetention(NOW, [row('a', NOW - WARN_AFTER_MS + 1)]).warn).toEqual([])
  })

  it('states the deletion date: 24 months after last use, or 28 days from now if later', () => {
    const last = NOW - WARN_AFTER_MS
    expect(planRetention(NOW, [row('a', last)]).warn[0]!.deleteOn).toBe(last + DELETE_AFTER_MS)
    const old = NOW - DELETE_AFTER_MS - 100 * DAY // never warned, already past 24 months
    expect(planRetention(NOW, [row('a', old)]).warn[0]!.deleteOn).toBe(NOW + GRACE_MS)
    expect(deleteOnDate(old, NOW)).toBe(NOW + GRACE_MS)
  })

  it('never warns twice in a period', () => {
    const last = NOW - WARN_AFTER_MS - 5 * DAY
    expect(planRetention(NOW, [row('a', last, NOW - DAY)]).warn).toEqual([])
  })

  it('warns again for a new period after the learner was active since the old warning', () => {
    const warnedAt = NOW - 900 * DAY
    const last = NOW - WARN_AFTER_MS // active after that warning, idle again now
    expect(last).toBeGreaterThan(warnedAt)
    expect(planRetention(NOW, [row('a', last, warnedAt)]).warn.map((w) => w.id)).toEqual(['a'])
  })

  it('does not delete without a warning, however idle', () => {
    const p = planRetention(NOW, [row('a', NOW - 5 * 365 * DAY)])
    expect(p.delete).toEqual([])
    expect(p.warn.map((w) => w.id)).toEqual(['a'])
  })

  it('deletes only when idle >= 24 months AND warned >= 28 days ago (exact thresholds)', () => {
    const last = NOW - DELETE_AFTER_MS
    expect(planRetention(NOW, [row('a', last, NOW - GRACE_MS)]).delete).toEqual(['a'])
    expect(planRetention(NOW, [row('a', last, NOW - GRACE_MS + 1)]).delete).toEqual([]) // warned too recently
    expect(planRetention(NOW, [row('a', last + 1, NOW - GRACE_MS)]).delete).toEqual([]) // not idle long enough
    expect(planRetention(NOW, [row('a', last, NOW - GRACE_MS)]).warn).toEqual([])
  })

  it('does not delete someone whose only warning predates their last activity', () => {
    const last = NOW - DELETE_AFTER_MS - DAY
    const p = planRetention(NOW, [row('a', last, last - DAY)])
    expect(p.delete).toEqual([])
    expect(p.warn.map((w) => w.id)).toEqual(['a'])
  })

  it('does not touch recently active accounts', () => {
    const p = planRetention(NOW, [row('a', NOW), row('b', NOW - 365 * DAY), row('c', NOW - WARN_AFTER_MS + DAY, NOW - 40 * DAY)])
    expect(p.warn).toEqual([])
    expect(p.delete).toEqual([])
  })

  it('exempts SUPER_ADMIN_EMAIL, case-insensitively, and ignores an empty setting', () => {
    const rows = [row('boss', NOW - 5 * 365 * DAY, NOW - 100 * DAY, 'Boss@Example.org'), row('x', NOW - 5 * 365 * DAY)]
    const p = planRetention(NOW, rows, { exemptEmail: ' boss@example.ORG ' })
    expect(p.delete).toEqual([])
    expect(p.warn.map((w) => w.id)).toEqual(['x'])
    expect(planRetention(NOW, rows, { exemptEmail: '' }).delete).toEqual(['boss'])
    expect(planRetention(NOW, rows, { exemptEmail: undefined }).delete).toEqual(['boss'])
  })

  it('limits warnings and deletions per run independently', () => {
    const warnRows = Array.from({ length: 10 }, (_, i) => row(`w${i}`, NOW - WARN_AFTER_MS - i))
    const delRows = Array.from({ length: 10 }, (_, i) => row(`d${i}`, NOW - DELETE_AFTER_MS - 60 * DAY, NOW - 40 * DAY))
    const p = planRetention(NOW, [...warnRows, ...delRows], { batch: 3 })
    expect(p.warn.map((w) => w.id)).toEqual(['w0', 'w1', 'w2'])
    expect(p.delete).toEqual(['d0', 'd1', 'd2'])
    const none = planRetention(NOW, [...warnRows, ...delRows], { batch: 0 })
    expect(none.warn).toEqual([])
    expect(none.delete).toEqual([])
  })

  it('keeps weekly scores for 8 weeks', () => {
    expect(planRetention(NOW, []).pruneScoresBefore).toBe(NOW - SCORE_KEEP_MS)
    expect(SCORE_KEEP_MS).toBe(56 * DAY)
  })
})

function harness(extra: Partial<Env> = {}) {
  const clock = { t: NOW }
  const db = sqliteDb()
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext
  const outbox: EmailMessage[] = []
  const sender: EmailSender = { send: async (m) => (outbox.push(m), { ok: true }) }
  const env = {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    PUSH: { idFromName: () => 'id', get: () => ({ tick: async () => {} }) } as unknown as Env['PUSH'],
    SITE_URL: 'https://example.test',
    FEATURE_ACCOUNTS: '1',
    ENVIRONMENT: 'dev',
    AUTH_SECRET: 'test-secret-test-secret-test-secret-123456',
    TEST_DB: db as Db,
    TEST_NOW: () => clock.t,
    ...extra,
  } as Env
  const addUser = async (id: string, email: string, lastActive: number, warnedAt: number | null = null) => {
    await db.prepare('INSERT INTO users (id, email, created, last_active, warned_at) VALUES (?, ?, ?, ?, ?)').bind(id, email, lastActive, lastActive, warnedAt).run()
    await db.prepare('INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, ?, ?, ?, ?, ?)').bind(id, 'cards', 0, 1, 1, '{}').run()
    await db.prepare('INSERT INTO weekly_scores (user_id, week, xp, active_days, updated) VALUES (?, ?, 5, 1, ?)').bind(id, '2020-W01', lastActive).run()
  }
  const exists = async (id: string) => !!(await db.prepare('SELECT 1 AS x FROM users WHERE id = ?').bind(id).first())
  const runCron = async (cron: string) => {
    await worker.scheduled!({ cron, scheduledTime: clock.t, noRetry() {} } as never, env, ctx)
    await Promise.allSettled(pending.splice(0))
  }
  return { clock, db, env, outbox, sender, addUser, exists, runCron }
}

describe('retention job', () => {
  it('is a no-op when accounts are off or there is no database', async () => {
    const h = harness({ FEATURE_ACCOUNTS: '0' })
    await h.addUser('u1', 'u1@example.org', NOW - 5 * 365 * DAY)
    expect(await runRetention(h.env, h.sender)).toEqual({ warned: 0, deleted: 0, pruned: 0 })
    expect(h.outbox).toEqual([])
    expect(await h.exists('u1')).toBe(true)
    const none = harness({ TEST_DB: undefined })
    expect(await runRetention(none.env, none.sender)).toEqual({ warned: 0, deleted: 0, pruned: 0 })
  })

  it('the warning, grace period and deletion play out through the scheduled handler', async () => {
    const h = harness({ SUPER_ADMIN_EMAIL: 'boss@example.org' })
    // Reads the sender from EMAIL_PROVIDER=dev: capture through the dev outbox.
    const { devOutbox } = await import('../email')
    devOutbox.length = 0
    await h.addUser('idle', 'idle@example.org', NOW - WARN_AFTER_MS - DAY)
    await h.addUser('fresh', 'fresh@example.org', NOW - 30 * DAY)
    await h.addUser('boss', 'boss@example.org', NOW - 5 * 365 * DAY)
    await h.runCron('*/5 * * * *') // the push cron does not run retention
    expect(devOutbox).toEqual([])

    await h.runCron(RETENTION_CRON)
    expect(devOutbox.map((m) => m.to)).toEqual(['idle@example.org'])
    const mail = devOutbox[0]!
    const deleteOn = new Date(NOW - WARN_AFTER_MS - DAY + DELETE_AFTER_MS)
    expect(mail.text).toContain(String(deleteOn.getUTCFullYear()))
    expect(mail.text).toContain('permanently deleted')
    expect(mail.text).toContain('sign in')
    expect(mail.text).not.toMatch(/\d{6}/)
    const warned = await h.db.prepare('SELECT warned_at FROM users WHERE id = ?').bind('idle').first<{ warned_at: number }>()
    expect(warned!.warned_at).toBe(NOW)

    // Next day: not warned again, not deleted.
    h.clock.t += DAY
    await h.runCron(RETENTION_CRON)
    expect(devOutbox).toHaveLength(1)
    expect(await h.exists('idle')).toBe(true)

    // 28 days after the warning the account is 729 days idle: not yet 24 months, so it stays.
    h.clock.t = NOW + GRACE_MS
    await h.runCron(RETENTION_CRON)
    expect(await h.exists('idle')).toBe(true)

    // The day it reaches 24 months idle (and the warning is over 28 days old): deleted, with everything attached.
    h.clock.t = NOW - WARN_AFTER_MS - DAY + DELETE_AFTER_MS
    await h.runCron(RETENTION_CRON)
    expect(await h.exists('idle')).toBe(false)
    for (const t of ['pages', 'weekly_scores']) {
      expect(await h.db.prepare(`SELECT 1 AS x FROM ${t} WHERE user_id = 'idle'`).first()).toBeNull()
    }
    expect(await h.exists('fresh')).toBe(true)
    expect(await h.exists('boss')).toBe(true)
    expect(devOutbox).toHaveLength(1)
  })

  it('does not mark the account warned when the email fails to send', async () => {
    const h = harness()
    await h.addUser('idle', 'idle@example.org', NOW - WARN_AFTER_MS)
    const failing: EmailSender = { send: async () => ({ ok: false, retryable: true }) }
    expect((await runRetention(h.env, failing)).warned).toBe(0)
    expect((await h.db.prepare('SELECT warned_at FROM users WHERE id = ?').bind('idle').first<{ warned_at: number | null }>())!.warned_at).toBeNull()
    expect((await runRetention(h.env, h.sender)).warned).toBe(1) // retried on the next run
  })

  it('sends the warning only to that account address and respects the batch limit', async () => {
    const h = harness()
    for (let i = 0; i < 5; i++) await h.addUser(`u${i}`, `u${i}@example.org`, NOW - WARN_AFTER_MS - i * 1000)
    const r = await runRetention(h.env, h.sender, 2)
    expect(r.warned).toBe(2)
    expect(h.outbox.map((m) => m.to)).toEqual(['u4@example.org', 'u3@example.org']) // longest idle first
    await runRetention(h.env, h.sender, 2)
    await runRetention(h.env, h.sender, 2)
    expect(h.outbox).toHaveLength(5)
    expect(new Set(h.outbox.map((m) => m.to)).size).toBe(5)
  })

  it('prunes weekly scores older than 8 weeks, for accounts that stay', async () => {
    const h = harness()
    await h.addUser('u', 'u@example.org', NOW - DAY)
    const ins = (week: string, updated: number) =>
      h.db.prepare('INSERT INTO weekly_scores (user_id, week, xp, active_days, updated) VALUES (?, ?, 1, 1, ?)').bind('u', week, updated).run()
    await ins('old', NOW - SCORE_KEEP_MS - 1)
    await ins('edge', NOW - SCORE_KEEP_MS)
    await ins('new', NOW - DAY)
    await h.db.prepare("DELETE FROM weekly_scores WHERE week = '2020-W01'").run()
    expect((await runRetention(h.env, h.sender)).pruned).toBe(1)
    const weeks = (await h.db.prepare('SELECT week FROM weekly_scores ORDER BY week').all<{ week: string }>()).results.map((r) => r.week)
    expect(weeks).toEqual(['edge', 'new'])
  })

  it('signing in after the warning clears it and keeps the account', async () => {
    const h = harness()
    const { devOutbox } = await import('../email')
    devOutbox.length = 0
    await h.addUser('u', 'u@example.org', NOW - WARN_AFTER_MS - DAY)
    await h.runCron(RETENTION_CRON)
    expect(devOutbox).toHaveLength(1)

    h.clock.t = NOW + 10 * DAY
    const api = async (path: string, body: unknown) =>
      worker.fetch!(
        new Request('https://example.test' + path, {
          method: 'POST',
          headers: { Origin: 'https://example.test', [CSRF_HEADER]: CSRF_HEADER_VALUE },
          body: JSON.stringify(body),
        }) as never,
        h.env,
        { waitUntil() {} } as unknown as ExecutionContext,
      )
    const s = await api('/api/auth/start', { email: 'u@example.org', confirm13: true })
    const code = s.headers.get('X-Dev-Code')!
    expect((await api('/api/auth/verify', { email: 'u@example.org', code, deviceId: 'device-aaaa1111', label: 'T' })).status).toBe(200)
    const u = await h.db.prepare('SELECT last_active, warned_at FROM users WHERE id = ?').bind('u').first<{ last_active: number; warned_at: number | null }>()
    expect(u).toEqual({ last_active: NOW + 10 * DAY, warned_at: null })

    // Long after the original 24-month date and 28-day grace: still there.
    h.clock.t = NOW + GRACE_MS + 400 * DAY
    await h.runCron(RETENTION_CRON)
    expect(await h.exists('u')).toBe(true)
  })

  it('an authenticated request updates last_active at most once a day', async () => {
    const h = harness()
    await h.addUser('u', 'u@example.org', NOW - DAY)
    const { createSession } = await import('../auth/session')
    const { token } = await createSession(h.db, h.env, 'u', 'device-aaaa1111', null, NOW)
    const get = async () => {
      const res = await worker.fetch!(
        new Request('https://example.test/api/account/me', { headers: { Cookie: `tcs=${token}` } }) as never,
        h.env,
        { waitUntil() {} } as unknown as ExecutionContext,
      )
      expect(res.status).toBe(200)
    }
    const active = async () => (await h.db.prepare('SELECT last_active FROM users WHERE id = ?').bind('u').first<{ last_active: number }>())!.last_active
    expect(await active()).toBe(NOW) // sign-in
    h.clock.t = NOW + 3_600_000
    await get()
    expect(await active()).toBe(NOW) // under a day: not rewritten
    h.clock.t = NOW + DAY + 1
    await get()
    expect(await active()).toBe(NOW + DAY + 1)
  })

  it('migration backfills last_active from sessions and creation time', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    const { applyMigrations } = await import('./sqliteDb')
    const { dirname, join } = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const { mkdtempSync, copyFileSync, readdirSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
    const dir = mkdtempSync(join(tmpdir(), 'mig-'))
    for (const f of readdirSync(src).filter((n) => n < '0005')) copyFileSync(join(src, f), join(dir, f))
    const sqlite = new DatabaseSync(':memory:')
    applyMigrations(sqlite, dir)
    sqlite.exec("INSERT INTO users (id, email, created) VALUES ('a','a@x.org',1000),('b','b@x.org',1000),('c','c@x.org',9000)")
    sqlite.exec("INSERT INTO sessions (token_hash, user_id, device, created, last_used, expires) VALUES ('t1','a','d1',1000,5000,9),('t2','a','d2',1000,7000,9),('t3','c','d1',1000,2000,9)")
    applyMigrations(sqlite, src)
    const got = Object.fromEntries(sqlite.prepare('SELECT id, last_active, warned_at FROM users').all().map((r) => [r.id, [r.last_active, r.warned_at]]))
    expect(got).toEqual({ a: [7000, null], b: [1000, null], c: [9000, null] })
  })
})
