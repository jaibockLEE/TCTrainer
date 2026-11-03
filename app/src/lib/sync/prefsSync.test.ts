// Lesson ticks and a few settings follow the account: two or three simulated devices against the fake server.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { getTracker } from './dirty'
import { prepareSignIn } from './switching'
import { FakeClock, FakeServer, lesson, makeDevice, type Device } from './syncTestKit'

async function setup(n: number) {
  const clock = new FakeClock()
  const server = new FakeServer(clock)
  const devices: Device[] = []
  for (let i = 0; i < n; i++) devices.push(await makeDevice(server, clock))
  return { clock, server, devices }
}
const signIn = async (d: Device) => { expect(await prepareSignIn('u1', undefined, d.db)).toMatchObject({ ok: true }) }
const ticked = (d: Device) => [...d.prefs.s.activeLessons].sort()

async function rounds(clock: FakeClock, devs: Device[], n = 3) {
  for (let r = 0; r < n; r++) for (const d of devs) { await d.engine.syncNow({ force: true }); clock.advance(31_000) }
}

describe('lesson selection sync', () => {
  it('a device that ticked lessons shares them; a fresh device receives them without its default 1-1', async () => {
    const { clock, devices: [a, b] } = await setup(2)
    await signIn(a); await signIn(b)
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['2-1', '2-2'] })
    await rounds(clock, [a, b])
    expect(ticked(a)).toEqual(['2-1', '2-2'])
    // b started with the untouched default ['1-1'], which is not an opinion worth sharing; the 1-1 untick by a wins anyway.
    expect(ticked(b)).toEqual(['2-1', '2-2'])
  })

  it('two devices ticking different lessons both keep their ticks, in any order', async () => {
    for (const order of ['AB', 'BA'] as const) {
      const { clock, devices: [a, b, c] } = await setup(3)
      for (const d of [a, b, c]) await signIn(d)
      a.prefs.s.activeLessons = []; b.prefs.s.activeLessons = []; c.prefs.s.activeLessons = []
      clock.advance(1000)
      a.prefs.update({ activeLessons: ['1-1'] })
      clock.advance(10)
      b.prefs.update({ activeLessons: ['1-2'] })
      clock.advance(10)
      c.prefs.update({ activeLessons: ['3-4'] })
      await rounds(clock, order === 'AB' ? [a, b, c] : [c, b, a])
      for (const d of [a, b, c]) expect(ticked(d), order).toEqual(['1-1', '1-2', '3-4'])
    }
  })

  it('ticking on one device and unticking on another: the later change wins on both', async () => {
    const { clock, devices: [a, b] } = await setup(2)
    await signIn(a); await signIn(b)
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['1-1', '1-2'] })
    await rounds(clock, [a, b])
    expect(ticked(b)).toEqual(['1-1', '1-2'])
    clock.advance(1000)
    b.prefs.update({ activeLessons: ['1-1'] }) // unticks 1-2 later
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['1-1', '1-2', '1-3'] }) // ticks 1-3, keeps 1-2 (no change to it)
    await rounds(clock, [a, b])
    expect(ticked(a)).toEqual(['1-1', '1-3'])
    expect(ticked(b)).toEqual(['1-1', '1-3'])
    // and the other way: a re-ticks 1-2 after b's untick
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['1-1', '1-2', '1-3'] })
    await rounds(clock, [a, b])
    expect(ticked(b)).toEqual(['1-1', '1-2', '1-3'])
  })

  it('an existing device with unstamped (older) ticks contributes them at first sign-in; a stamped untick from the account beats them', async () => {
    const { clock, devices: [a, b] } = await setup(2)
    await signIn(a)
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['1-3', '1-2'] })
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['1-3'] }) // unticked 1-2 (and the default 1-1)
    await a.engine.syncNow({ force: true })
    // b predates stamps: it holds 1-2 and 5-1 as plain old ticks
    b.prefs.s = { ...b.prefs.s, activeLessons: ['1-2', '5-1'] }
    await signIn(b)
    clock.advance(31_000)
    await rounds(clock, [b, a])
    expect(ticked(b)).toEqual(['1-3', '5-1'])
    expect(ticked(a)).toEqual(['1-3', '5-1'])
  })

  it('synced settings follow the learner; device-specific ones are left alone (not even in the page)', async () => {
    const { clock, server, devices: [a, b] } = await setup(2)
    await signIn(a); await signIn(b)
    clock.advance(1000)
    a.prefs.update({ dailyGoal: 25, weeklyXpGoal: 500, writeInLessons: false, newPerDay: 7 })
    await rounds(clock, [a, b])
    expect(b.prefs.s).toMatchObject({ dailyGoal: 25, weeklyXpGoal: 500, writeInLessons: false, newPerDay: 7 })
    const page = JSON.stringify(server.stored('lessons')[0]!.data)
    expect(page).not.toMatch(/voice|autoplay|notif|theme|reminder/i)
  })

  it('is idempotent: further rounds change nothing on the server and nothing stays dirty', async () => {
    const { clock, server, devices: [a, b] } = await setup(2)
    await signIn(a); await signIn(b)
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['2-2', '4-1'] })
    b.prefs.update({ dailyGoal: 10 })
    await rounds(clock, [a, b], 4)
    const seq = server.seq
    await rounds(clock, [a, b], 2)
    expect(server.seq).toBe(seq)
    expect(getTracker(a.db).size()).toBe(0)
    expect(getTracker(b.db).size()).toBe(0)
  })

  it('a selection with no lesson records is uploaded (the lessons page holds only prefs), and records still merge', async () => {
    const { clock, server, devices: [a, b] } = await setup(2)
    await b.db.lessons.put(lesson('1-1') as never)
    await signIn(a); await signIn(b)
    clock.advance(1000)
    a.prefs.update({ activeLessons: ['3-3'] })
    await rounds(clock, [a, b])
    const data = server.stored('lessons')[0]!.data as { lessons: Record<string, unknown>; prefs: unknown }
    expect(Object.keys(data.lessons)).toEqual(['1-1'])
    expect(ticked(b)).toContain('3-3')
    expect(await a.db.lessons.count()).toBe(1)
  })

  it('does nothing for a device that never signs in', async () => {
    const { devices: [a] } = await setup(1)
    a.prefs.update({ activeLessons: ['2-1'] })
    expect(await a.db.syncState.count()).toBe(0)
  })
})
