import { describe, expect, it } from 'vitest'
import { LEVEL_STALL_MS, LevelWatchdog, type LevelSample } from './micHealth'

/** Feeds samples every 30 ms from `from` to `to` (exclusive) and returns the actions that were not 'none', with their times. */
function run(w: LevelWatchdog, from: number, to: number, sample: Omit<LevelSample, 'elapsedMs'>) {
  const out: [number, string][] = []
  for (let t = from; t < to; t += 30) {
    const a = w.update({ ...sample, elapsedMs: t })
    if (a !== 'none') out.push([t, a])
  }
  return out
}

describe('LevelWatchdog', () => {
  it('a working microphone (never exactly 0, context running) needs nothing and is verified', () => {
    const w = new LevelWatchdog()
    expect(run(w, 0, 6000, { rms: 0.004, running: true, trackLive: true })).toEqual([])
    expect(w.verified).toBe(true)
    expect(w.sawSignal).toBe(true)
  })

  it('exact zeros on a running context (a stale source after an app switch): rebuild the nodes, then a new context, then give up', () => {
    const w = new LevelWatchdog()
    const acts = run(w, 0, 6000, { rms: 0, running: true, trackLive: true })
    expect(acts.map((a) => a[1])).toEqual(['rebuild-nodes', 'new-context'])
    expect(acts[0][0]).toBeGreaterThanOrEqual(LEVEL_STALL_MS)
    expect(acts[1][0] - acts[0][0]).toBeGreaterThanOrEqual(LEVEL_STALL_MS)
    // Still silent after every rebuild: the level can be trusted to mean "nothing" (another app has the microphone).
    expect(w.verified).toBe(true)
    expect(w.sawSignal).toBe(false)
  })

  it('a context that is not running (iOS interrupted) goes straight to a new context, once', () => {
    const w = new LevelWatchdog()
    const acts = run(w, 0, 3500, { rms: 0, running: false, trackLive: true })
    expect(acts.map((a) => a[1])).toEqual(['new-context'])
  })

  it('the rebuilt meter works: no more actions, verified', () => {
    const w = new LevelWatchdog()
    expect(run(w, 0, 1600, { rms: 0, running: true, trackLive: true }).map((a) => a[1])).toEqual(['rebuild-nodes'])
    expect(w.verified).toBe(false) // not yet: a "no speech" now would prove nothing
    expect(run(w, 1600, 5000, { rms: 0.01, running: true, trackLive: true })).toEqual([])
    expect(w.verified).toBe(true)
  })

  it('after a real signal, silence is just silence; a context that stops running is still replaced', () => {
    const w = new LevelWatchdog()
    run(w, 0, 300, { rms: 0.02, running: true, trackLive: true })
    expect(run(w, 300, 4000, { rms: 0, running: true, trackLive: true })).toEqual([])
    expect(run(w, 4000, 6000, { rms: 0, running: false, trackLive: true }).map((a) => a[1])).toEqual(['new-context'])
  })

  it('a short gap of zeros (under the stall time) does nothing; a muted or ended track is not the meter\'s fault', () => {
    const w = new LevelWatchdog()
    expect(run(w, 0, LEVEL_STALL_MS - 30, { rms: 0, running: true, trackLive: true })).toEqual([])
    const v = new LevelWatchdog()
    expect(run(v, 0, 6000, { rms: 0, running: true, trackLive: false })).toEqual([])
    expect(v.verified).toBe(false)
  })
})
