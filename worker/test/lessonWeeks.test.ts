import { describe, expect, it, vi } from 'vitest'
import { pageNumber, type SyncDay } from '../../shared'
import { computeLessonWeeks, computeWeeklyScores, recomputeLessonWeeks, recomputeWeeklyScores, writableWeeks } from '../board/scores'
import { sqliteDb } from './sqliteDb'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const NOW = Date.UTC(2026, 10, 1, 12) // Sunday 2026-11-01; its week starts 2026-10-26
const W = '2026-10-26'
const day = (date: string, xp: number, extra: Partial<SyncDay> = {}): SyncDay => ({ date, answers: {}, finished: [], xp, ...extra })
const obj = (m: Map<string, number> | undefined) => Object.fromEntries([...(m ?? [])].sort())

describe('computeLessonWeeks (Focus leaderboard)', () => {
  const lw = (days: Record<string, SyncDay>, weeks = [W]) => computeLessonWeeks(days, weeks)

  it('sums each lesson over the Monday-to-Sunday week', () => {
    const days = {
      '2026-10-26': day('2026-10-26', 60, { xpByLesson: { '2-3': 40, '1-1': 20 } }),
      '2026-10-28': day('2026-10-28', 30, { xpByLesson: { '2-3': 30 } }),
      '2026-11-01': day('2026-11-01', 10, { xpByLesson: { '4-5': 10 } }),
    }
    expect(obj(lw(days).get(W))).toEqual({ '1-1': 20, '2-3': 70, '4-5': 10 })
  })

  it('week boundaries: Sunday ends the week that began the Monday before, and the next Monday starts a new one', () => {
    const days = {
      '2026-10-25': day('2026-10-25', 50, { xpByLesson: { '2-3': 50 } }), // Sunday of the previous week
      '2026-10-26': day('2026-10-26', 20, { xpByLesson: { '2-3': 20 } }), // Monday
      '2026-11-01': day('2026-11-01', 7, { xpByLesson: { '2-3': 7 } }), // Sunday
      '2026-11-02': day('2026-11-02', 99, { xpByLesson: { '2-3': 99 } }), // next Monday
    }
    const r = lw(days, ['2026-10-19', W, '2026-11-02'])
    expect(obj(r.get('2026-10-19'))).toEqual({ '2-3': 50 })
    expect(obj(r.get(W))).toEqual({ '2-3': 27 })
    expect(obj(r.get('2026-11-02'))).toEqual({ '2-3': 99 })
  })

  it('never exceeds the day or the week score, whatever the page claims', () => {
    const days = {
      '2026-10-26': day('2026-10-26', 100, { xpByLesson: { '2-3': 5000, '1-1': 5000 } }),
      '2026-10-27': day('2026-10-27', 0, { xpByLesson: { '2-3': 300 } }), // no day XP: nothing counts
    }
    const lessonTotal = [...lw(days).get(W)!.values()].reduce((a, b) => a + b, 0)
    expect(lessonTotal).toBeLessThanOrEqual(100)
    expect(lessonTotal).toBeLessThanOrEqual(computeWeeklyScores(days, null, [W]).get(W)!.xp)
  })

  it('ignores bad ids and values, and days without the field', () => {
    const days = {
      '2026-10-26': day('2026-10-26', 100, { xpByLesson: { 'b2-3': 50, '2-3': -5, '3-3': 'x' as unknown as number, '4-4': 12.4 } }),
      '2026-10-27': day('2026-10-27', 50), // an older app version: no per-lesson detail
    }
    expect(obj(lw(days).get(W))).toEqual({ '4-4': 12 })
    expect(lw({}).get(W)!.size).toBe(0)
  })

  it('uses the larger of xp and the sum of xpBy as the day total, like the weekly score', () => {
    const days = { '2026-10-26': day('2026-10-26', 10, { xpBy: { lesson: 80 }, xpByLesson: { '2-3': 80 } }) }
    expect(obj(lw(days).get(W))).toEqual({ '2-3': 80 })
  })
})

describe('user_lesson_weeks follows the synced days pages', () => {
  async function setup() {
    const db = sqliteDb()
    await db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, 0)').bind('u1', 'u1@x.test').run()
    const putDays = (month: string, days: Record<string, SyncDay>) =>
      db
        .prepare('INSERT OR REPLACE INTO pages (user_id, kind, page, rev, seq, data) VALUES (?, ?, ?, 1, 1, ?)')
        .bind('u1', 'days', pageNumber('days', month), JSON.stringify({ schema: 1, month, days }))
        .run()
    const rows = async () => (await db.prepare('SELECT week, lesson_id, xp, updated FROM user_lesson_weeks WHERE user_id = ? ORDER BY week, lesson_id').bind('u1').all()).results
    return { db, putDays, rows }
  }

  it('writes per-lesson rows with the scores, across a month boundary', async () => {
    const { db, putDays, rows } = await setup()
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 70, { xpByLesson: { '2-3': 50, '1-1': 20 } }), '2026-10-31': day('2026-10-31', 10, { xpByLesson: { '2-3': 10 } }) })
    await putDays('2026-11', { '2026-11-01': day('2026-11-01', 5, { xpByLesson: { '2-3': 5 } }) })
    await recomputeWeeklyScores(db, 'u1', NOW)
    expect(await rows()).toEqual([
      { week: W, lesson_id: '1-1', xp: 20, updated: NOW },
      { week: W, lesson_id: '2-3', xp: 65, updated: NOW },
    ])
  })

  it('syncing the same data again does not double count or even touch the rows; a bigger value updates only its row', async () => {
    const { db, putDays, rows } = await setup()
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 50, { xpByLesson: { '2-3': 50 } }) })
    await recomputeWeeklyScores(db, 'u1', NOW)
    const first = await rows()
    await recomputeWeeklyScores(db, 'u1', NOW + 60_000)
    await recomputeWeeklyScores(db, 'u1', NOW + 120_000)
    expect(await rows()).toEqual(first)
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 80, { xpByLesson: { '2-3': 80 } }) })
    await recomputeWeeklyScores(db, 'u1', NOW + 180_000)
    expect(await rows()).toEqual([{ week: W, lesson_id: '2-3', xp: 80, updated: NOW + 180_000 }])
  })

  it('deletes rows that no longer apply and writes nothing for days without detail', async () => {
    const { db, putDays, rows } = await setup()
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 50, { xpByLesson: { '2-3': 30, '1-1': 20 } }) })
    await recomputeWeeklyScores(db, 'u1', NOW)
    expect(await rows()).toHaveLength(2)
    expect(await recomputeLessonWeeks(db, 'u1', { '2026-10-26': day('2026-10-26', 50, { xpByLesson: { '2-3': 30 } }) }, writableWeeks(NOW), NOW + 1)).toBe(1)
    expect(await rows()).toMatchObject([{ lesson_id: '2-3', xp: 30 }])
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 50) })
    await recomputeWeeklyScores(db, 'u1', NOW + 2)
    expect(await rows()).toEqual([])
  })

  it('only the three writable weeks are touched: older rows stay as they were', async () => {
    const { db, putDays, rows } = await setup()
    await db.prepare("INSERT INTO user_lesson_weeks (user_id, week, lesson_id, xp, updated) VALUES ('u1', '2026-09-07', '2-3', 99, 1)").run()
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 50, { xpByLesson: { '2-3': 30 } }) })
    await recomputeWeeklyScores(db, 'u1', NOW)
    expect((await rows()).map((r) => r.week)).toEqual(['2026-09-07', W])
  })

  it('a missing table never fails the score recompute (migration 0006 not applied yet)', async () => {
    const { db, putDays } = await setup()
    await db.prepare('DROP TABLE user_lesson_weeks').run()
    await putDays('2026-10', { '2026-10-26': day('2026-10-26', 50, { xpByLesson: { '2-3': 30 } }) })
    expect(await recomputeWeeklyScores(db, 'u1', NOW)).toBe(1)
  })
})
