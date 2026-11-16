import { describe, expect, it, vi } from 'vitest'
import { maxPlausibleDayXp, pageNumber, type ReviewRow, type SyncDay } from '../../shared'
import { addDaysStr, computeWeeklyScores, currentWeek, isMonday, recomputeWeeklyScores, viewerWeek, weekStartOf, writableWeeks } from '../board/scores'
import { registerBoardHooks } from '../board/register'
import { runAfterPush } from '../hooks'
import { sqliteDb } from './sqliteDb'
import type { Env } from '../env'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const NOW = Date.UTC(2026, 10, 1, 12) // Sunday 2026-11-01; week starts 2026-10-26
const MAX = maxPlausibleDayXp()
const day = (date: string, xp: number, extra: Partial<SyncDay> = {}): SyncDay => ({ date, answers: {}, finished: [], xp, ...extra })

describe('the viewer’s own week', () => {
  // Monday 16 Nov 2026, 02:48 UTC: Sunday 8:48 PM in Chicago, Monday 10:48 AM in Taipei.
  const MON = Date.UTC(2026, 10, 16, 2, 48)
  it('follows the viewer’s local date, so Sunday evening west of UTC is still last week', () => {
    expect(currentWeek(MON)).toBe('2026-11-16')
    expect(viewerWeek(MON, '2026-11-15')).toBe('2026-11-09')
    expect(viewerWeek(MON, '2026-11-16')).toBe('2026-11-16')
  })
  it('a viewer east of UTC can already be in the next week', () => {
    expect(viewerWeek(Date.UTC(2026, 10, 15, 20), '2026-11-16')).toBe('2026-11-16')
  })
  it('ignores a missing, malformed or impossible date (falls back to the UTC week)', () => {
    for (const t of [null, undefined, '', 'yesterday', '2026-11-31', '2026-11-13', '2026-11-18']) expect(viewerWeek(MON, t)).toBe('2026-11-16')
  })
})

describe('week arithmetic', () => {
  it('finds Mondays across months, years and leap days', () => {
    expect(weekStartOf('2026-11-01')).toBe('2026-10-26')
    expect(weekStartOf('2026-10-26')).toBe('2026-10-26')
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28')
    expect(weekStartOf('2024-03-01')).toBe('2024-02-26')
    expect(addDaysStr('2024-02-28', 2)).toBe('2024-03-01')
    expect(currentWeek(Date.UTC(2026, 10, 2, 0, 0))).toBe('2026-11-02')
    expect(currentWeek(Date.UTC(2026, 10, 1, 23, 59))).toBe('2026-10-26')
    expect(isMonday('2026-10-26')).toBe(true)
    expect(isMonday('2026-10-27')).toBe(false)
    expect(isMonday('2026-02-30')).toBe(false)
    // Sunday noon UTC: it is already Monday 2 Nov in UTC+14, so that week is writable too.
    expect(writableWeeks(NOW)).toEqual(['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02'])
    expect(writableWeeks(Date.UTC(2026, 10, 1, 6))).toEqual(['2026-10-12', '2026-10-19', '2026-10-26'])
  })
})

describe('computeWeeklyScores', () => {
  const W = '2026-10-26'
  it('sums xp, counts active days (answers or xp) and starts at zero', () => {
    const days = {
      '2026-10-26': day('2026-10-26', 100),
      '2026-10-27': day('2026-10-27', 0, { answers: { a: 2 } }),
      '2026-10-28': day('2026-10-28', 0),
      '2026-11-02': day('2026-11-02', 500), // next week
    }
    expect(computeWeeklyScores(days, null, [W]).get(W)).toEqual({ xp: 100, activeDays: 2, flagged: false })
    expect(computeWeeklyScores({}, null, [W]).get(W)).toEqual({ xp: 0, activeDays: 0, flagged: false })
  })

  it('uses the larger of xp and the sum of xpBy', () => {
    const days = { '2026-10-26': day('2026-10-26', 10, { xpBy: { review: 50, lesson: 40 } }) }
    expect(computeWeeklyScores(days, null, [W]).get(W)!.xp).toBe(90)
  })

  it('clamps each day to the plausible maximum and ignores junk values', () => {
    const days = {
      '2026-10-26': day('2026-10-26', 10_000_000),
      '2026-10-27': day('2026-10-27', -50),
      '2026-10-28': { date: '2026-10-28', answers: {}, finished: [], xp: 'lots' as unknown as number },
    }
    const s = computeWeeklyScores(days, null, [W]).get(W)!
    expect(s.xp).toBe(MAX)
    expect(s.activeDays).toBe(1)
  })

  const rows = (n: number, t0: number, gapMs: number, dur = 3000): ReviewRow[] => Array.from({ length: n }, (_, i) => ['c' + i, 3, 2, t0 + i * gapMs, dur])
  const noon = (d: string) => Date.parse(d + 'T12:00:00Z')

  it('does not flag xp that the synced reviews explain', () => {
    const days = { '2026-10-26': day('2026-10-26', 100, { xpBy: { review: 100 } }) }
    const r = rows(30, noon('2026-10-26'), 20_000)
    expect(computeWeeklyScores(days, r, [W]).get(W)!.flagged).toBe(false)
  })

  it('flags xp far beyond what the reviews can explain', () => {
    const days = { '2026-10-26': day('2026-10-26', 3000, { xpBy: { review: 3000 } }) }
    const r = rows(30, noon('2026-10-26'), 20_000)
    expect(computeWeeklyScores(days, r, [W]).get(W)).toMatchObject({ flagged: true, xp: 3000 })
  })

  it('counts lesson runs as evidence', () => {
    const days = { '2026-10-26': day('2026-10-26', 600, { xpBy: { lesson: 600 }, lessonRuns: 1 }) }
    const r = rows(5, noon('2026-10-26'), 20_000)
    expect(computeWeeklyScores(days, r, [W]).get(W)!.flagged).toBe(false)
  })

  it('flags an implausible review rate', () => {
    const days = { '2026-10-26': day('2026-10-26', 100) }
    const r = rows(100, noon('2026-10-26'), 100, 0) // 100 reviews in 10 s with no duration
    expect(computeWeeklyScores(days, r, [W]).get(W)!.flagged).toBe(true)
  })

  it('stays neutral without any known reviews (they may simply not be synced)', () => {
    const days = { '2026-10-26': day('2026-10-26', 3000, { xpBy: { review: 3000 } }) }
    expect(computeWeeklyScores(days, null, [W]).get(W)!.flagged).toBe(false)
    expect(computeWeeklyScores(days, [], [W]).get(W)!.flagged).toBe(false)
  })

  it('does not apply the review check to days the known reviews do not cover', () => {
    const days = { '2026-10-26': day('2026-10-26', 3000, { xpBy: { review: 3000 } }) }
    const r = rows(30, noon('2026-08-01'), 20_000)
    expect(computeWeeklyScores(days, r, [W]).get(W)!.flagged).toBe(false)
  })
})

describe('recomputeWeeklyScores', () => {
  async function setup() {
    const db = sqliteDb()
    await db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, 0)').bind('u1', 'u1@x.test').run()
    await db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, 0)').bind('u2', 'u2@x.test').run()
    let seq = 0
    const put = (user: string, kind: string, page: number, data: unknown) =>
      db.prepare('INSERT OR REPLACE INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, ?, ?, 1, ?, ?)').bind(user, kind, page, ++seq, JSON.stringify(data)).run()
    const putDays = (user: string, month: string, days: Record<string, SyncDay>) => put(user, 'days', pageNumber('days', month), { schema: 1, month, days })
    const scores = async (user = 'u1') =>
      (await db.prepare('SELECT week, xp, active_days, flagged, updated FROM weekly_scores WHERE user_id = ? ORDER BY week').bind(user).all()).results
    return { db, put, putDays, scores }
  }

  it('writes the current and previous weeks from days pages across a month boundary', async () => {
    const { db, putDays, scores } = await setup()
    await putDays('u1', '2026-10', {
      '2026-10-14': day('2026-10-14', 40),
      '2026-10-20': day('2026-10-20', 70),
      '2026-10-26': day('2026-10-26', 100),
      '2026-10-31': day('2026-10-31', 20),
    })
    await putDays('u1', '2026-11', { '2026-11-01': day('2026-11-01', 5) })
    expect(await recomputeWeeklyScores(db, 'u1', NOW)).toBe(3)
    expect(await scores()).toEqual([
      { week: '2026-10-12', xp: 40, active_days: 1, flagged: 0, updated: NOW },
      { week: '2026-10-19', xp: 70, active_days: 1, flagged: 0, updated: NOW },
      { week: '2026-10-26', xp: 125, active_days: 3, flagged: 0, updated: NOW },
    ])
  })

  it('skips the write when nothing changed and rewrites only what did', async () => {
    const { db, putDays, scores } = await setup()
    await putDays('u1', '2026-10', { '2026-10-26': day('2026-10-26', 100) })
    expect(await recomputeWeeklyScores(db, 'u1', NOW)).toBe(1)
    expect(await recomputeWeeklyScores(db, 'u1', NOW + 60_000)).toBe(0)
    expect((await scores())[0]!.updated).toBe(NOW)
    await putDays('u1', '2026-10', { '2026-10-26': day('2026-10-26', 100), '2026-10-27': day('2026-10-27', 10) })
    expect(await recomputeWeeklyScores(db, 'u1', NOW + 120_000)).toBe(1)
    expect((await scores())[0]).toMatchObject({ xp: 110, active_days: 2, updated: NOW + 120_000 })
  })

  it('leaves older weeks untouched (immutable) and never creates empty rows', async () => {
    const { db, putDays, scores } = await setup()
    await putDays('u1', '2026-09', { '2026-09-07': day('2026-09-07', 999) })
    await db.prepare("INSERT INTO weekly_scores (user_id, week, xp, active_days, flagged, updated) VALUES ('u1', '2026-09-07', 1, 1, 0, 5)").run()
    expect(await recomputeWeeklyScores(db, 'u1', NOW)).toBe(0)
    expect(await scores()).toEqual([{ week: '2026-09-07', xp: 1, active_days: 1, flagged: 0, updated: 5 }])
  })

  it('drops a week back to zero if the synced days shrink (a reset)', async () => {
    const { db, putDays, scores } = await setup()
    await putDays('u1', '2026-10', { '2026-10-26': day('2026-10-26', 100) })
    await recomputeWeeklyScores(db, 'u1', NOW)
    await putDays('u1', '2026-10', {})
    await recomputeWeeklyScores(db, 'u1', NOW + 1)
    expect((await scores())[0]).toMatchObject({ xp: 0, active_days: 0 })
  })

  it('uses synced review chunks for the plausibility flag, and only for this user', async () => {
    const { db, put, putDays, scores } = await setup()
    const t = Date.parse('2026-10-26T12:00:00Z')
    await putDays('u1', '2026-10', { '2026-10-26': day('2026-10-26', 4000, { xpBy: { review: 4000 } }) })
    await putDays('u2', '2026-10', { '2026-10-26': day('2026-10-26', 4000, { xpBy: { review: 4000 } }) })
    const chunk = { schema: 1, deviceId: 'd', n: 0, rows: Array.from({ length: 30 }, (_, i) => ['c' + i, 3, 2, t + i * 20_000, 3000]) }
    await put('u1', 'reviews', 0, chunk)
    await recomputeWeeklyScores(db, 'u1', NOW)
    await recomputeWeeklyScores(db, 'u2', NOW)
    expect(await scores('u1')).toMatchObject([{ week: '2026-10-26', flagged: 1 }])
    expect(await scores('u2')).toMatchObject([{ week: '2026-10-26', flagged: 0 }]) // no reviews known: neutral
  })

  it('tolerates corrupt pages', async () => {
    const { db, scores } = await setup()
    await db.prepare("INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES ('u1', 'days', ?, 1, 1, 'not json')").bind(pageNumber('days', '2026-10')).run()
    expect(await recomputeWeeklyScores(db, 'u1', NOW)).toBe(0)
    expect(await scores()).toEqual([])
  })
})

describe('after-push hook', () => {
  it('recomputes for members of a group when days change, and only then', async () => {
    registerBoardHooks()
    registerBoardHooks() // idempotent
    const db = sqliteDb()
    await db.prepare("INSERT INTO users (id, email, created) VALUES ('u1', 'u1@x.test', 0)").run()
    await db.prepare("INSERT INTO pages (user_id, kind, page, rev, seq, data) VALUES ('u1', 'days', ?, 1, 1, ?)").bind(
      pageNumber('days', '2026-10'),
      JSON.stringify({ schema: 1, month: '2026-10', days: { '2026-10-26': day('2026-10-26', 100) } }),
    ).run()
    const env = { FEATURE_ACCOUNTS: '1', FEATURE_LEADERBOARD: '1' } as Env
    const rows = async () => (await db.prepare('SELECT COUNT(*) AS n FROM weekly_scores').first<{ n: number }>())!.n
    await runAfterPush({ env, db, userId: 'u1', kinds: ['days'], now: NOW })
    expect(await rows()).toBe(0) // not in a group
    await db.prepare("INSERT INTO groups (id, name, code_hash, owner_id, created) VALUES ('g', 'G', 'h', 'u1', 0)").run()
    await db.prepare("INSERT INTO memberships (group_id, user_id, joined, role) VALUES ('g', 'u1', 0, 'owner')").run()
    await runAfterPush({ env, db, userId: 'u1', kinds: ['cards'], now: NOW })
    expect(await rows()).toBe(0) // irrelevant kind
    await runAfterPush({ env: { ...env, FEATURE_LEADERBOARD: undefined } as Env, db, userId: 'u1', kinds: ['days'], now: NOW })
    expect(await rows()).toBe(0) // flag off
    await runAfterPush({ env, db, userId: 'u1', kinds: ['days'], now: NOW })
    expect(await rows()).toBe(1)
  })
})
