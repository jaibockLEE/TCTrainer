// Dirty tracking started at app boot (before, and without, any sync engine).
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { pageIdForCard, pageIdForDay } from '@shared/pages'
import { describe, expect, it } from 'vitest'
import { getTracker, startDirtyTracking } from './dirty'
import { readStateRow, updateState, type AppDb } from './state'
import { card, day, STORES } from './syncTestKit'

let n = 0
async function bareDb(): Promise<AppDb> {
  // No sync engine is created: this is a page load that starts signed out or with an expired session.
  const db = new Dexie(`dirty-${++n}-${Math.random().toString(36).slice(2, 7)}`) as unknown as AppDb
  ;(db as unknown as Dexie).version(1).stores(STORES)
  await (db as unknown as Dexie).open()
  return db
}

describe('startDirtyTracking', () => {
  it('marks study done while signed out, so it uploads after signing back in', async () => {
    const db = await bareDb()
    await updateState(db, (s) => { s.userId = 'u1' }, { create: true }) // this device synced before
    await startDirtyTracking(db)
    await db.cards.put(card('b1-1-1', 'recall') as never)
    await db.days.put(day('2026-10-05') as never)
    await getTracker(db).flush()
    expect((await readStateRow(db))?.dirty).toEqual(expect.arrayContaining([
      `cards:${pageIdForCard('b1-1-1')}`,
      `days:${pageIdForDay('2026-10-05')}`,
    ]))
  })

  it('never drops keys saved by an earlier page load, even when a write and a flush come before the load finished', async () => {
    const db = await bareDb()
    const saved = `days:${pageIdForDay('2026-09-01')}`
    await updateState(db, (s) => { s.dirty = [saved] }, { create: true })
    const fresh = `cards:${pageIdForCard('b1-1-2')}`
    void startDirtyTracking(db) // not awaited on purpose: the flush below starts while the saved list is still being read
    getTracker(db).add(fresh)
    await getTracker(db).flush()
    expect((await readStateRow(db))?.dirty).toEqual(expect.arrayContaining([saved, fresh]))
  })
})
