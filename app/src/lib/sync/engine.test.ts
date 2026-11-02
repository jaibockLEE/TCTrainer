// The sync engine against a fake server (real shared merge and validation) and simulated devices.
import 'fake-indexeddb/auto'
import { MAX_PUSH_BYTES, MAX_PUSH_PAGES } from '@shared/constants'
import { pageIdForCard, pageIdForMastery } from '@shared/pages'
import { describe, expect, it, vi } from 'vitest'
import { getTracker, markAllDirty, withTrackingSuspended } from './dirty'
import { backoffDelay, BACKOFF_MAX_MS } from './engine'
import { prepareSignIn } from './switching'
import { readState, updateState } from './state'
import { card, day, FakeClock, FakeServer, lesson, makeDevice, mastery, review, snapshot, T0, type Device } from './syncTestKit'

async function setup(n = 1) {
  const clock = new FakeClock()
  const server = new FakeServer(clock)
  const devices: Device[] = []
  for (let i = 0; i < n; i++) {
    const d = await makeDevice(server, clock)
    devices.push(d)
  }
  return { clock, server, devices }
}

const signIn = async (d: Device, user = 'u1') => { expect(await prepareSignIn(user, undefined, d.db)).toMatchObject({ ok: true }) }

async function seedA(d: Device) {
  await d.db.cards.bulkPut([card('b1-1-1', 'recall'), card('b1-1-1', 'pinyin', { reps: 5 }), card('b1-1-2', 'recall')] as never)
  await d.db.reviews.bulkAdd([review('b1-1-1:recall', T0 - 5000), review('b1-1-2:recall', T0 - 4000, 4)] as never)
  await d.db.days.put(day('2026-10-05', { flashcards: 7 }) as never)
  await d.db.mastery.put(mastery('w:b1-1-1', 3) as never)
  await d.db.lessons.put(lesson('1-1') as never)
}

async function seedB(d: Device) {
  await d.db.cards.bulkPut([card('b1-1-2', 'recall', { reps: 9, last_review: new Date(T0 - 100) }), card('b1-1-3', 'recall')] as never)
  await d.db.reviews.bulkAdd([review('b1-1-2:recall', T0 - 3000), review('b1-1-3:recall', T0 - 2000)] as never)
  await d.db.days.put(day('2026-10-05', { flashcards: 3, recall: 4 }) as never)
  await d.db.days.put(day('2026-11-01', { flashcards: 2 }) as never)
  await d.db.mastery.put(mastery('w:b1-1-1', 2) as never)
  await d.db.mastery.put(mastery('w:b1-1-3', 1) as never)
  await d.db.lessons.put(lesson('1-1', { runs: 3, bestAccuracy: 1 }) as never)
  await d.db.lessons.put(lesson('1-2') as never)
}

describe('dirty tracking', () => {
  it('a card review marks exactly its page; reviews are not tracked; suspension and exemption work', async () => {
    const { devices: [d] } = await setup()
    const tr = getTracker(d.db)
    await d.db.cards.put(card('b1-1-1', 'recall') as never)
    expect(tr.snapshot().map(([k]) => k)).toEqual([`cards:${pageIdForCard('b1-1-1')}`])
    await d.db.reviews.add(review('b1-1-1:recall', T0) as never)
    expect(tr.size()).toBe(1)
    await d.db.cards.update('b1-1-1:recall', { reps: 9 })
    await d.db.mastery.put(mastery('w:b1-1-1', 1) as never)
    await d.db.days.put(day('2026-10-05') as never)
    await d.db.lessons.put(lesson('1-1') as never)
    expect(tr.snapshot().map(([k]) => k).sort()).toEqual([`cards:${pageIdForCard('b1-1-1')}`, 'days:2026-10', 'lessons:all', `mastery:${pageIdForMastery('w:b1-1-1')}`].sort())
    await d.db.cards.delete('b1-1-1:recall')
    expect(tr.size()).toBe(4)

    tr.clear(tr.snapshot())
    await withTrackingSuspended(d.db, async () => { await d.db.cards.bulkPut([card('b1-1-7', 'recall'), card('b1-1-8', 'recall')] as never) })
    expect(tr.size()).toBe(0)
    await d.db.cards.put(card('b1-1-7', 'pinyin') as never)
    expect(tr.size()).toBe(1)
  })

  it('persists the set with a debounce once a sync record exists, and markAllDirty covers every page', async () => {
    const { devices: [d] } = await setup()
    await signIn(d)
    await d.db.cards.put(card('b1-1-1', 'recall') as never)
    await getTracker(d.db).flush()
    expect((await readState(d.db)).dirty).toEqual([`cards:${pageIdForCard('b1-1-1')}`])
    getTracker(d.db).clear(getTracker(d.db).snapshot())
    await seedA(d)
    getTracker(d.db).clear(getTracker(d.db).snapshot())
    await updateState(d.db, (s) => { s.reviewsChunk.lastPushedReviewId = 2 })
    await markAllDirty(d.db)
    const keys = getTracker(d.db).snapshot().map(([k]) => k)
    expect(keys).toContain('days:2026-10')
    expect(keys).toContain('lessons:all')
    expect(keys.filter((k) => k.startsWith('cards:')).length).toBe(2)
    expect((await readState(d.db)).reviewsChunk.lastPushedReviewId).toBe(0)
  })

  it('study writes made while a pull is applying are tracked, the apply itself is not', async () => {
    const { server, clock, devices: [a, b] } = await setup(2)
    await signIn(a); await signIn(b)
    await seedA(a)
    await a.engine.syncNow()
    clock.advance(31_000)
    const tr = getTracker(b.db)
    await b.engine.syncNow() // pulls A's pages
    expect(tr.size()).toBe(0)
    expect(server.pushLog.length).toBe(1)
    // a write racing with an apply (transaction on the same tables) is still tracked
    const apply = b.engine.syncNow({ force: true })
    await b.db.cards.put(card('b1-9-9', 'recall') as never)
    await apply
    await b.engine.syncNow({ force: true })
    expect(Object.keys((await snapshot(a)).cards)).not.toContain('b1-9-9:recall')
    clock.advance(31_000)
    await b.engine.syncNow()
    await a.engine.syncNow({ force: true })
    expect(Object.keys((await snapshot(a)).cards)).toContain('b1-9-9:recall')
  })
})

describe('convergence', () => {
  for (const order of ['AB', 'BA'] as const) {
    it(`two devices with different progress converge (${order} first)`, async () => {
      const { clock, server, devices: [a, b] } = await setup(2)
      await seedA(a); await seedB(b)
      await signIn(a); await signIn(b)
      const first = order === 'AB' ? [a, b] : [b, a]
      await first[0]!.engine.syncNow()
      clock.advance(31_000)
      await first[1]!.engine.syncNow()
      clock.advance(31_000)
      await first[0]!.engine.syncNow()
      clock.advance(31_000)
      await first[1]!.engine.syncNow()
      const sa = await snapshot(a), sb = await snapshot(b)
      expect(sa).toEqual(sb)
      expect(sa.reviews).toHaveLength(4)
      expect(Object.keys(sa.cards).sort()).toEqual(['b1-1-1:pinyin', 'b1-1-1:recall', 'b1-1-2:recall', 'b1-1-3:recall'])
      expect(JSON.parse(sa.mastery['w:b1-1-1']!).level).toBe(3)
      expect(JSON.parse(sa.lessons['1-1']!).runs).toBe(3)
      expect(JSON.parse(sa.days['2026-10-05']!).answers).toEqual({ flashcards: 7, recall: 4 })
      // every dirty flag is gone and a further round changes nothing on the server
      expect(getTracker(a.db).size()).toBe(0)
      expect(getTracker(b.db).size()).toBe(0)
      const seq = server.seq
      clock.advance(31_000)
      await a.engine.syncNow(); await b.engine.syncNow()
      expect(server.seq).toBe(seq)
    })
  }

  it('per-lesson day XP (Focus leaderboard) converges by max and never double counts when a device syncs again', async () => {
    const { clock, server, devices: [a, b] } = await setup(2)
    await a.db.days.put({ ...day('2026-10-05'), xp: 50, xpBy: { lesson: 50 }, xpByLesson: { '2-3': 30, '1-1': 20 } } as never)
    await b.db.days.put({ ...day('2026-10-05'), xp: 45, xpBy: { lesson: 45 }, xpByLesson: { '2-3': 25, '4-5': 20 } } as never)
    await signIn(a); await signIn(b)
    for (const d of [a, b, a, b, a, b]) { await d.engine.syncNow({ force: true }); clock.advance(31_000) }
    const want = { '1-1': 20, '2-3': 30, '4-5': 20 }
    expect(JSON.parse((await snapshot(a)).days['2026-10-05']!).xpByLesson).toEqual(want)
    expect(JSON.parse((await snapshot(b)).days['2026-10-05']!).xpByLesson).toEqual(want)
    const seq = server.seq
    await a.engine.syncNow({ force: true }); await b.engine.syncNow({ force: true })
    expect(server.seq).toBe(seq)
    expect(JSON.parse((await snapshot(a)).days['2026-10-05']!).xpByLesson).toEqual(want)
  })

  it('first login merges local progress into an account that already has data, with a summary', async () => {
    const { clock, devices: [a, b] } = await setup(2)
    await seedA(a); await signIn(a)
    await a.engine.syncNow()
    clock.advance(31_000)
    for (let i = 0; i < 600; i++) await b.db.reviews.add(review('b1-1-3:recall', T0 - 10_000 - i * 1000) as never)
    await b.db.cards.put(card('b1-1-3', 'recall') as never)
    await signIn(b)
    await b.engine.syncNow()
    expect(b.status.get().summary).toBe('Combined 600 reviews from this device with your account')
    expect(b.status.get().state).toBe('idle')
    expect((await snapshot(b)).reviews).toHaveLength(602)
    clock.advance(31_000)
    await a.engine.syncNow()
    expect((await snapshot(a)).reviews).toHaveLength(602)
  })

  it('a fresh device pulls everything and does not upload it again', async () => {
    const { clock, server, devices: [a, c] } = await setup(2)
    await seedA(a); await signIn(a)
    await a.engine.syncNow()
    clock.advance(31_000)
    await signIn(c)
    const pushes = server.pushLog.length
    await c.engine.syncNow()
    expect(await snapshot(c)).toEqual(await snapshot(a))
    expect(server.pushLog.length).toBe(pushes)
    expect((await readState(c.db)).cursor).toBe(server.seq)
    expect(c.status.get().pending).toBe(0)
    // new local review goes up as one new chunk, not the pulled ones
    await c.db.reviews.add(review('b1-1-1:recall', T0 - 10) as never)
    clock.advance(31_000)
    await c.engine.syncNow()
    expect(server.pushLog.at(-1)).toMatchObject({ pages: 1, kinds: ['reviews'] })
  })

  it('a replayed push is idempotent', async () => {
    const { clock, server, devices: [a] } = await setup()
    await seedA(a); await signIn(a)
    await a.engine.syncNow()
    const before = JSON.stringify([...server.pages.entries()])
    const seq = server.seq
    await markAllDirty(a.db)
    clock.advance(31_000)
    await a.engine.syncNow()
    expect(JSON.stringify([...server.pages.entries()]).length).toBeGreaterThan(0)
    // markAllDirty re-sent the pages and the reviews as new chunks (a set union: same rows), revs of the old pages stayed
    for (const [k, p] of JSON.parse(before) as [string, { rev: number; data: unknown }][]) {
      if (!k.startsWith('reviews/')) expect(server.pages.get(k)!.rev).toBe(p.rev)
    }
    expect(server.seq).toBeGreaterThanOrEqual(seq)
    clock.advance(31_000)
    const seq2 = server.seq
    await a.engine.syncNow()
    expect(server.seq).toBe(seq2)
  })
})

describe('triggers, throttle and errors', () => {
  it('at most one push per 30 s; the activity trigger waits for the limit', async () => {
    const { clock, server, devices: [a] } = await setup()
    await signIn(a)
    await a.db.cards.put(card('b1-1-1', 'recall') as never)
    await a.engine.syncNow()
    expect(server.pushLog.length).toBe(1)
    await a.db.cards.put(card('b1-1-2', 'recall') as never)
    await a.engine.syncNow()
    expect(server.pushLog.length).toBe(1)
    expect(a.status.get().pending).toBe(1)
    clock.advance(30_000)
    await a.engine.syncNow()
    expect(server.pushLog.length).toBe(2)

    // notifyActivity: a sync 2 s later (after the 30 s limit)
    await a.engine.start()
    await a.db.cards.put(card('b1-1-3', 'recall') as never)
    a.engine.notifyActivity()
    clock.advance(2_000)
    await a.engine.syncNow()
    expect(server.pushLog.length).toBe(2)
    clock.advance(30_000)
    await a.engine.syncNow()
    expect(server.pushLog.length).toBe(3)
    a.engine.stop()
    expect(a.status.get().state).toBe('off')
  })

  it('start syncs, then syncs on visibility, every 5 minutes, and stop detaches', async () => {
    const { clock, server, devices: [a] } = await setup()
    await signIn(a)
    await a.engine.start()
    expect(a.status.get().state).toBe('idle')
    expect(a.env.count('online')).toBe(1)
    const pulls = server.pullCount
    clock.advance(5 * 60_000 + 1)
    await a.engine.syncNow() // joins the periodic pass
    expect(server.pullCount).toBeGreaterThan(pulls)
    a.env.visible = false
    const p2 = server.pullCount
    clock.advance(5 * 60_000)
    expect(server.pullCount).toBe(p2)
    a.env.visible = true
    a.env.fire('visibilitychange')
    await a.engine.syncNow()
    expect(server.pullCount).toBeGreaterThan(p2)
    a.engine.stop()
    expect(a.env.count('online')).toBe(0)
  })

  it('offline then reconnect: study continues, the online event syncs', async () => {
    const { server, devices: [a, b] } = await setup(2)
    await signIn(a); await signIn(b)
    server.faults.pull.push('network')
    await a.engine.start()
    expect(a.status.get().state).toBe('offline')
    await a.db.cards.put(card('b1-1-1', 'recall') as never)
    await a.db.reviews.add(review('b1-1-1:recall', T0 - 1) as never)
    await vi.waitFor(() => expect(a.status.get().pending).toBeGreaterThan(0))
    a.env.fire('online')
    await a.engine.syncNow()
    expect(a.status.get().state).toBe('idle')
    expect(a.status.get().pending).toBe(0)
    await b.engine.syncNow()
    expect(Object.keys((await snapshot(b)).cards)).toEqual(['b1-1-1:recall'])
  })

  it('backs off 30 s, 60 s ... up to 1 h on network and 503 errors, and resets after a success', async () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(backoffDelay)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000, BACKOFF_MAX_MS, BACKOFF_MAX_MS])
    const { clock, server, devices: [a] } = await setup()
    await signIn(a)
    server.faults.pull.push(503, 'network', 503)
    await a.engine.start()
    expect(a.status.get().state).toBe('paused')
    expect(clock.pending).toEqual([30_000, 300_000].sort((x, y) => x - y))
    clock.advance(29_999)
    expect(server.pullCount).toBe(1)
    clock.advance(1)
    await a.engine.syncNow()
    expect(server.pullCount).toBe(2)
    expect(a.status.get().state).toBe('offline')
    expect(clock.pending).toContain(60_000)
    clock.advance(60_000)
    await a.engine.syncNow()
    expect(server.pullCount).toBe(3)
    expect(a.status.get().state).toBe('paused')
    expect(clock.pending).toContain(120_000)
    // an early plain syncNow is ignored while backing off
    await a.engine.syncNow()
    expect(server.pullCount).toBe(3)
    clock.advance(120_000)
    await a.engine.syncNow()
    expect(a.status.get().state).toBe('idle')
    a.engine.stop()
  })

  it('401 stops syncing and touches no local data; start resumes', async () => {
    const { clock, server, devices: [a] } = await setup()
    await seedA(a); await signIn(a)
    server.faults.pull.push(401)
    await a.engine.start()
    expect(a.status.get().state).toBe('signed-out-needed')
    expect(await a.db.cards.count()).toBe(3)
    expect(clock.pending).toEqual([])
    const pulls = server.pullCount
    clock.advance(10 * 60_000)
    await a.engine.syncNow()
    expect(server.pullCount).toBe(pulls)
    await a.engine.start()
    expect(a.status.get().state).toBe('idle')
    a.engine.stop()
  })

  it('a forced syncNow that arrives mid-pass reruns right after it, not after the push limit', async () => {
    const { server, devices: [a] } = await setup()
    await seedA(a); await signIn(a)
    await a.engine.start()
    const before = server.pullCount
    const first = a.engine.syncNow({ force: true })
    const second = a.engine.syncNow({ force: true }) // joins the running pass
    await Promise.all([first, second])
    // the rerun starts without the clock advancing (a plain rerun would wait out the 30 s push limit)
    await vi.waitFor(() => expect(server.pullCount).toBe(before + 2))
    a.engine.stop()
  })

  it('426 means update needed', async () => {
    const { server, devices: [a] } = await setup()
    await signIn(a)
    await a.db.cards.put(card('b1-1-1', 'recall') as never)
    server.faults.push.push(426)
    await a.engine.syncNow()
    expect(a.status.get().state).toBe('update-needed')
    expect(await a.db.cards.count()).toBe(1)
    expect(getTracker(a.db).size()).toBe(1)
  })

  it('413 splits the batch and retries; a single oversized page is reported, not lost', async () => {
    const { server, devices: [a] } = await setup()
    await signIn(a)
    for (let i = 0; i < 6; i++) await a.db.mastery.put(mastery(`w:b1-${i}-1`, 1) as never)
    await a.db.cards.bulkPut(Array.from({ length: 40 }, (_, i) => card(`b1-1-${i}`, 'recall')) as never)
    server.maxPagesBefore413 = 2
    await a.engine.syncNow()
    expect(a.status.get().state).toBe('idle')
    expect(getTracker(a.db).size()).toBe(0)
    expect(server.pushLog.some((p) => p.pages > 2)).toBe(true)
    expect(Math.max(...server.pushLog.filter((_p, i) => i > 0 && server.pushLog[i - 1]!.pages > 2).map((p) => p.pages))).toBeLessThanOrEqual(server.pushLog[0]!.pages)
    expect(server.stored('cards').length).toBeGreaterThan(0)

    server.maxPagesBefore413 = 0
    await a.db.days.put(day('2026-10-05') as never)
    await a.engine.syncNow({ force: true })
    expect(a.status.get().rejected).toBe(1)
    expect(getTracker(a.db).snapshot().map(([k]) => k)).toEqual(['days:2026-10'])
  })

  it('a rejected page stays dirty and is counted', async () => {
    const { devices: [a] } = await setup()
    await signIn(a)
    await a.db.cards.put(card('b1-1-1', 'recall', { state: 9 }) as never) // invalid state
    await a.db.days.put(day('2026-10-05') as never)
    await a.engine.syncNow()
    expect(a.status.get().rejected).toBe(1)
    expect(getTracker(a.db).snapshot().map(([k]) => k)).toEqual([`cards:${pageIdForCard('b1-1-1')}`])
    expect(a.status.get().message).toMatch(/could not be synced/)
  })

  it('409 epoch_changed keeps local data and re-uploads it', async () => {
    const { clock, server, devices: [a, b] } = await setup(2)
    await seedA(a); await signIn(a); await signIn(b)
    await a.engine.syncNow()
    await seedB(b)
    clock.advance(31_000)
    await b.engine.syncNow()
    expect(server.stored('cards').length).toBeGreaterThan(0)
    server.reset() // "delete my synced data" from another device
    const before = await snapshot(a)
    clock.advance(31_000)
    await a.engine.syncNow()
    expect(a.status.get().epochChanged).toBe(true)
    expect(await snapshot(a)).toEqual(before)
    expect((await readState(a.db)).epoch).toBe(server.epoch)
    expect(server.stored('cards').length).toBeGreaterThan(0)
    expect(server.stored('reviews').length).toBeGreaterThan(0)
    a.engine.acknowledge()
    expect(a.status.get().epochChanged).toBeUndefined()
    // B notices too and the account converges again
    clock.advance(31_000)
    await b.engine.syncNow()
    clock.advance(31_000)
    await a.engine.syncNow()
    expect(await snapshot(a)).toEqual(await snapshot(b))
  })
})

describe('large history', () => {
  it('20,000 reviews and 3,000 cards upload in batches within the limits and a fresh device downloads them', async () => {
    const { clock, server, devices: [a, c] } = await setup(2)
    await signIn(a); await signIn(c)
    await withTrackingSuspended(a.db, async () => {
      await a.db.cards.bulkPut(Array.from({ length: 3000 }, (_, i) => card(`b${1 + (i % 4)}-${i}-1`, 'recall')) as never)
      const rows = []
      for (let i = 0; i < 20_000; i++) rows.push(review(`b${1 + (i % 4)}-${i % 3000}-1:recall`, T0 - 100_000_000 + i * 1000))
      await a.db.reviews.bulkAdd(rows as never)
    })
    await markAllDirty(a.db)
    await a.engine.syncNow()
    expect(a.status.get().state).toBe('idle')
    for (const p of server.pushLog) {
      expect(p.pages).toBeLessThanOrEqual(MAX_PUSH_PAGES)
      expect(p.bytes).toBeLessThanOrEqual(MAX_PUSH_BYTES)
    }
    expect(server.stored('reviews')).toHaveLength(40)
    expect(Object.keys((await snapshot(a)).cards)).toHaveLength(3000)
    expect(a.status.get().pending).toBe(0)
    expect((await readState(a.db)).reviewsChunk).toMatchObject({ nextN: 40 })
    clock.advance(31_000)
    await c.engine.syncNow()
    const sc = await snapshot(c)
    expect(sc.reviews).toHaveLength(20_000)
    expect(Object.keys(sc.cards)).toHaveLength(3000)
  })
})
