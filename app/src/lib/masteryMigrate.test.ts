// Dexie v6 upgrade and backup restore against fake-indexeddb.
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'

describe('db v6/v7 upgrade', () => {
  it('backfills mastery from cards, stamping the migration day, and leaves it alone on reopen', async () => {
    const old = new Dexie('tctrainer')
    old.version(1).stores({ cards: 'id, wordId, skill, due, state, introduced', reviews: '++id, cardId, reviewedAt' })
    old.version(2).stores({ days: 'date' })
    old.version(3).stores({ lessons: 'lessonId, completedAt' })
    old.version(5).stores({ lessonRuns: 'lessonId, savedAt' })
    await old.open()
    const c = (wordId: string, skill: string, state: number, over = {}) =>
      ({ id: `${wordId}:${skill}`, wordId, skill, state, due: new Date(), scheduled_days: 1, introduced: '2026-10-01', ...over })
    await old.table('cards').bulkPut([
      c('b1-1-1', 'pinyin', 2), c('b1-1-1', 'recall', 2), c('b1-1-2', 'recognition', 1), c('b1-1-3', 'pinyin', 0),
      c('b1-1-4', 'pinyin', 2, { scheduled_days: 30 }), c('b1-1-5', 'writing', 2, { tries: 5, guidedLeft: 0 }),
    ])
    await old.table('lessons').put({ lessonId: '1-1', completedAt: new Date(), runs: 1, bestAccuracy: 1, lastAccuracy: 1, xpTotal: 1, missed: { 'b1-1-3': 2 } })
    old.close()

    const { db, today } = await import('./db')
    await db.open()
    expect(db.verno).toBe(7)
    const rows = Object.fromEntries((await db.mastery.toArray()).map((r) => [r.key, r]))
    expect(Object.keys(rows).sort()).toEqual(['w:b1-1-1', 'w:b1-1-2', 'w:b1-1-4', 'w:b1-1-5'])
    expect(rows['w:b1-1-1'].level).toBe(3)
    expect(rows['w:b1-1-2'].level).toBe(1)
    expect(rows['w:b1-1-4'].level).toBe(5)
    expect(rows['w:b1-1-5'].level).toBe(4)
    expect(rows['w:b1-1-1'].lastGainDay).toBe(today())

    await db.mastery.update('w:b1-1-2', { level: 2 })
    db.close()
    await db.open()
    expect((await db.mastery.get('w:b1-1-2'))!.level).toBe(2)
  })

  it('restoreBackup replaces mastery rows and rebuilds them for files without any', async () => {
    const { db } = await import('./db')
    const { parseBackup, restoreBackup, createBackup } = await import('./backup')
    await db.open()
    const card = { id: 'b1-2-1:recall', wordId: 'b1-2-1', skill: 'recall', due: '2026-10-07T10:00:00.000Z', state: 2, scheduled_days: 1, introduced: '2026-10-01' }
    const row = { key: 'w:b1-9-9', kind: 'word', level: 2, lastGainDay: '2026-10-06', passDays: [], updatedAt: 1 }
    await restoreBackup(parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [card], reviews: [], mastery: [row], settings: {} }))).backup)
    expect((await db.mastery.toArray()).map((r) => r.key)).toEqual(['w:b1-9-9'])
    expect((await createBackup()).mastery).toHaveLength(1)
    await restoreBackup(parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 4, cards: [card], reviews: [], settings: {} }))).backup)
    expect((await db.mastery.toArray()).map((r) => [r.key, r.level])).toEqual([['w:b1-2-1', 3]])
  })
})
