// Reset progress while signed in: decision table, the cloud call and the local clear.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { clearProgress, resetCloud, resetPlan, RESET_NOTE_LOCAL_ONLY } from './cloud'
import { readState, updateState } from './state'
import { card, review, T0 } from './syncTestKit'

describe('resetPlan', () => {
  it('signed out: no question, no cloud', () => {
    expect(resetPlan(false)).toEqual({ askCloud: false, eraseCloud: false, note: '' })
    expect(resetPlan(false, 'cloud-too').eraseCloud).toBe(false)
  })
  it('signed in: asks first, then erases the cloud only when told to', () => {
    expect(resetPlan(true).askCloud).toBe(true)
    expect(resetPlan(true, 'cloud-too')).toMatchObject({ askCloud: false, eraseCloud: true })
    expect(resetPlan(true, 'this-device-only')).toEqual({ askCloud: false, eraseCloud: false, note: RESET_NOTE_LOCAL_ONLY })
  })
})

describe('resetCloud', () => {
  it('posts confirm:true with the CSRF header and returns the new epoch', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ ok: true, epoch: 4, seq: 0 }), { status: 200 }))
    expect(await resetCloud(f as never)).toEqual({ ok: true, epoch: 4 })
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe('/api/sync/reset')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ confirm: true })
    expect((init.headers as Record<string, string>)['X-TCT']).toBe('1')
  })
  it('maps failures', async () => {
    expect(await resetCloud((async () => new Response('{}', { status: 401 })) as never)).toEqual({ ok: false, kind: 'auth' })
    expect(await resetCloud((async () => new Response('{}', { status: 500 })) as never)).toEqual({ ok: false, kind: 'other' })
    expect(await resetCloud((async () => { throw new Error('offline') }) as never)).toEqual({ ok: false, kind: 'network' })
  })
})

describe('clearProgress', () => {
  it('clears cards and answers; after a cloud erase it follows the new epoch', async () => {
    await db.cards.put(card('b1-1-1', 'recall') as never)
    await db.reviews.add(review('b1-1-1:recall', T0 - 1) as never)
    await updateState(db, (s) => { s.userId = 'u1'; s.epoch = 1; s.cursor = 9; s.revs = { 'cards:1': 3 }; s.dirty = ['cards:1'] }, { create: true })
    await clearProgress({ cloudEpoch: 2 }, db)
    expect(await db.cards.count()).toBe(0)
    expect(await db.reviews.count()).toBe(0)
    expect(await readState(db)).toMatchObject({ userId: 'u1', epoch: 2, cursor: 0, revs: {} })
  })
  it('local-only reset leaves the sync bookkeeping alone', async () => {
    await db.cards.put(card('b1-1-2', 'recall') as never)
    await updateState(db, (s) => { s.epoch = 5 }, { create: true })
    await clearProgress({}, db)
    expect(await db.cards.count()).toBe(0)
    expect((await readState(db)).epoch).toBe(5)
  })
})
