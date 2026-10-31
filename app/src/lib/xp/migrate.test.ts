// Dexie v4 upgrade against fake-indexeddb: a v3 database with history opens as v4 and gets backfilled.
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'

const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h)

describe('db v4 upgrade', () => {
  it('backfills review XP once, keeps existing xp, and is idempotent on reopen', async () => {
    const old = new Dexie('tctrainer')
    old.version(1).stores({ cards: 'id, wordId, skill, due, state, introduced', reviews: '++id, cardId, reviewedAt' })
    old.version(2).stores({ days: 'date' })
    old.version(3).stores({ lessons: 'lessonId, completedAt' })
    await old.open()
    const reviews = [
      { cardId: 'a:pinyin', rating: 3, stateBefore: 2, reviewedAt: local(2026, 10, 1), durationMs: 1 },
      { cardId: 'a:pinyin', rating: 3, stateBefore: 2, reviewedAt: local(2026, 10, 1, 13), durationMs: 1 },
      { cardId: 'b:pinyin', rating: 2, stateBefore: 2, reviewedAt: local(2026, 10, 1, 14), durationMs: 1 },
      { cardId: 'c:pinyin', rating: 4, stateBefore: 0, reviewedAt: local(2026, 10, 1, 15), durationMs: 1 },
      { cardId: 'a:pinyin', rating: 1, stateBefore: 2, reviewedAt: local(2026, 10, 2), durationMs: 1 },
    ]
    await old.table('reviews').bulkAdd(reviews)
    await old.table('days').bulkPut([
      { date: '2026-10-01', answers: { pinyin: 4 }, finished: [], xp: 50 },
      { date: '2026-10-02', answers: { pinyin: 1 }, finished: [] },
      { date: '2026-10-03', answers: {}, finished: [], xp: 7 },
    ])
    old.close()

    const { db } = await import('../db')
    await db.open()
    expect(db.verno).toBe(6)
    const days = Object.fromEntries((await db.days.toArray()).map((d) => [d.date, d]))
    expect(days['2026-10-01']).toMatchObject({ xp: 54, xpBy: { review: 4 }, xpBackfill: true })
    expect(days['2026-10-02']).toMatchObject({ xpBackfill: true })
    expect(days['2026-10-02'].xp).toBeUndefined()
    expect(days['2026-10-03']).toEqual({ date: '2026-10-03', answers: {}, finished: [], xp: 7 })

    db.close()
    await db.open()
    expect((await db.days.get('2026-10-01'))?.xp).toBe(54)
  })
})
