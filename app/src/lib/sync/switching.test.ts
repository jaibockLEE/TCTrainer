// Account switching, restore and backups, status text.
import 'fake-indexeddb/auto'
import { pageIdForCard, pageIdForMastery } from '@shared/pages'
import { describe, expect, it } from 'vitest'
import { createBackup, parseBackup, restoreBackup } from '../backup'
import { db } from '../db'
import { getSettings, updateSettings } from '../settings'
import { getTracker } from './dirty'
import { startSyncForSession, stopSync } from './index'
import { createStatusStore, describeStatus } from './status'
import { readState, readStateRow, updateState } from './state'
import { prepareSignIn } from './switching'
import { card, day, FakeClock, FakeServer, makeDevice, mastery, review, snapshot, T0 } from './syncTestKit'

async function device() {
  const clock = new FakeClock()
  return { clock, server: new FakeServer(clock), d: await makeDevice(new FakeServer(clock), clock) }
}

async function progress(d: { db: typeof db }) {
  await d.db.cards.put(card('b1-1-1', 'recall') as never)
  await d.db.reviews.add(review('b1-1-1:recall', T0 - 1) as never)
  await d.db.days.put(day('2026-10-05') as never)
  await d.db.mastery.put(mastery('w:b1-1-1', 2) as never)
}

describe('prepareSignIn', () => {
  it('first login on a device with progress marks everything for upload and keeps the data', async () => {
    const { d } = await device()
    await progress(d)
    expect(await prepareSignIn('u1', undefined, d.db)).toEqual({ ok: true, firstLogin: true })
    expect((await readState(d.db)).userId).toBe('u1')
    expect(getTracker(d.db).size()).toBeGreaterThanOrEqual(3)
    expect(await d.db.cards.count()).toBe(1)
  })

  it('same user again proceeds without touching anything', async () => {
    const { d } = await device()
    await progress(d)
    await prepareSignIn('u1', undefined, d.db)
    await updateState(d.db, (s) => { s.cursor = 42; s.epoch = 3 })
    expect(await prepareSignIn('u1', undefined, d.db)).toEqual({ ok: true, firstLogin: false })
    expect(await readState(d.db)).toMatchObject({ cursor: 42, epoch: 3, userId: 'u1' })
  })

  it('a different account on a device with progress is a conflict and changes nothing until the caller decides', async () => {
    const { d } = await device()
    await progress(d)
    await prepareSignIn('u1', undefined, d.db)
    await updateState(d.db, (s) => { s.cursor = 42; s.epoch = 3 })
    const before = await snapshot(d)
    expect(await prepareSignIn('u2', undefined, d.db)).toEqual({ conflict: 'other-account' })
    expect(await snapshot(d)).toEqual(before)
    expect(await readState(d.db)).toMatchObject({ cursor: 42, epoch: 3, userId: 'u1' })
    // the app-level entry point reports it too and does not start syncing
    stopSync()
  })

  it("'merge-into-this-account' keeps the data, resets the account bookkeeping and marks all dirty", async () => {
    const { d } = await device()
    await progress(d)
    await prepareSignIn('u1', undefined, d.db)
    await updateState(d.db, (s) => { s.cursor = 42; s.epoch = 3; s.revs = { 'cards:1': 4 }; s.reviewsChunk.lastPushedReviewId = 1 })
    getTracker(d.db).clear(getTracker(d.db).snapshot())
    expect(await prepareSignIn('u2', 'merge-into-this-account', d.db)).toEqual({ ok: true, firstLogin: true })
    const st = await readState(d.db)
    expect(st).toMatchObject({ userId: 'u2', cursor: 0, revs: {} })
    expect(st.epoch).toBeUndefined()
    expect(st.reviewsChunk.lastPushedReviewId).toBe(0)
    expect(await d.db.cards.count()).toBe(1)
    expect(getTracker(d.db).size()).toBeGreaterThanOrEqual(3)
  })

  it("'start-fresh-on-this-device' clears the study tables and the old bookkeeping but keeps settings", async () => {
    const { d } = await device()
    await progress(d)
    await d.db.lessonRuns.put({ lessonId: '1-1', savedAt: 1, v: 1, sig: 1, at: 0, of: 1, snapshot: null, lastUsed: [] })
    await prepareSignIn('u1', undefined, d.db)
    updateSettings({ reminderTime: '07:30' })
    expect(await prepareSignIn('u2', 'start-fresh-on-this-device', d.db)).toEqual({ ok: true, firstLogin: true })
    expect(await Promise.all([d.db.cards.count(), d.db.reviews.count(), d.db.days.count(), d.db.lessons.count(), d.db.mastery.count(), d.db.lessonRuns.count()])).toEqual([0, 0, 0, 0, 0, 0])
    expect(await readState(d.db)).toMatchObject({ userId: 'u2', cursor: 0 })
    expect(getTracker(d.db).size()).toBe(0)
    expect(getSettings().reminderTime).toBe('07:30')
  })

  it('a different account on an empty device just proceeds; a stale decision never deletes without a conflict', async () => {
    const { d } = await device()
    await prepareSignIn('u1', undefined, d.db)
    expect(await prepareSignIn('u2', undefined, d.db)).toEqual({ ok: true, firstLogin: true })
    await progress(d)
    expect(await prepareSignIn('u2', 'start-fresh-on-this-device', d.db)).toEqual({ ok: true, firstLogin: false })
    expect(await d.db.cards.count()).toBe(1)
  })

  it('startSyncForSession reports the conflict and starts nothing', async () => {
    await progress({ db })
    await updateState(db, (s) => { s.userId = 'someone-else' }, { create: true })
    const r = await startSyncForSession('me')
    expect(r).toEqual({ conflict: 'other-account' })
    await db.syncState.clear()
    await db.cards.clear(); await db.reviews.clear(); await db.days.clear(); await db.mastery.clear()
  })
})

describe('backups and restore', () => {
  it('syncState is not in a backup; restoring keeps it, marks everything dirty and does not thrash the hooks', async () => {
    await db.open()
    await updateState(db, (s) => { s.userId = 'u1'; s.cursor = 7; s.epoch = 2; s.revs = { 'cards:3': 2 }; s.reviewsChunk = { deviceId: 'dev', nextN: 5, lastPushedReviewId: 9 } }, { create: true })
    await progress({ db })
    const backup = await createBackup()
    expect(JSON.stringify(backup)).not.toContain('syncState')
    expect(Object.keys(backup).sort()).toEqual(['app', 'cards', 'days', 'exportedAt', 'format', 'lessons', 'mastery', 'reviews', 'settings', 'voice'].filter((k) => k in backup).sort())
    expect(backup.reviews[0]).not.toHaveProperty('fromSync')

    const tr = getTracker(db)
    tr.clear(tr.snapshot())
    await restoreBackup(parseBackup(JSON.parse(JSON.stringify(backup))).backup)
    expect(await readStateRow(db)).toMatchObject({ userId: 'u1', cursor: 7, epoch: 2, revs: { 'cards:3': 2 } })
    expect((await readState(db)).reviewsChunk).toMatchObject({ deviceId: 'dev', nextN: 5, lastPushedReviewId: 0 })
    expect(tr.snapshot().map(([k]) => k).sort()).toEqual([`cards:${pageIdForCard('b1-1-1')}`, 'days:2026-10', `mastery:${pageIdForMastery('w:b1-1-1')}`].sort())
    await db.syncState.clear()
  })
})

describe('status text', () => {
  const now = T0 + 10 * 60_000
  it('describes every state', () => {
    expect(describeStatus({ state: 'off', pending: 0 }, now)).toBe('')
    expect(describeStatus({ state: 'idle', pending: 0, lastSyncedAt: now - 120_000 }, now)).toBe('Synced 2 min ago')
    expect(describeStatus({ state: 'idle', pending: 0, lastSyncedAt: now - 5_000 }, now)).toBe('Synced just now')
    expect(describeStatus({ state: 'idle', pending: 0, lastSyncedAt: now - 3 * 3600_000 }, now)).toBe('Synced 3 h ago')
    expect(describeStatus({ state: 'syncing', pending: 1 }, now)).toBe('Syncing...')
    expect(describeStatus({ state: 'offline', pending: 1 }, now)).toBe('Offline, will sync later')
    expect(describeStatus({ state: 'paused', pending: 1 }, now)).toBe('Sync paused, your progress is safe on this device')
    expect(describeStatus({ state: 'signed-out-needed', pending: 1 }, now)).toBe('Sign in again to keep syncing')
    expect(describeStatus({ state: 'update-needed', pending: 1 }, now)).toBe('Update the app to keep syncing')
    expect(describeStatus({ state: 'error', pending: 1 }, now)).toMatch(/safe on this device/)
  })

  it('the store notifies subscribers once per real change', () => {
    const s = createStatusStore()
    let n = 0
    const off = s.subscribe(() => n++)
    s.set({ state: 'syncing' }); s.set({ state: 'syncing' })
    expect(n).toBe(1)
    s.set({ epochChanged: true }); s.set({ epochChanged: undefined })
    expect(s.get()).toEqual({ state: 'syncing', pending: 0 })
    off(); s.set({ pending: 3 })
    expect(n).toBe(3)
  })
})
