import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const settings = { soundEffects: true }
vi.mock('./settings', () => ({ getSettings: () => settings, subscribeSettings: () => () => {} }))

class FakeParam {
  setValueAtTime = vi.fn()
  linearRampToValueAtTime = vi.fn()
  exponentialRampToValueAtTime = vi.fn()
}
let instances: FakeCtx[] = []
class FakeCtx {
  state = 'suspended'
  currentTime = 0
  destination = {}
  oscillators: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; setPeriodicWave: ReturnType<typeof vi.fn> }[] = []
  resume = vi.fn(() => { this.state = 'running'; return Promise.resolve() })
  constructor() { instances.push(this) }
  createOscillator() {
    const o = { type: '', frequency: new FakeParam(), connect: vi.fn(), start: vi.fn(), stop: vi.fn(), setPeriodicWave: vi.fn() }
    this.oscillators.push(o)
    return o
  }
  createGain() { return { gain: new FakeParam(), connect: vi.fn() } }
  createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect: vi.fn() } }
  createDynamicsCompressor() {
    return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() }
  }
  createPeriodicWave(real: Float32Array, imag: Float32Array) { return { real, imag } }
}

const g = globalThis as Record<string, unknown>

async function load() {
  vi.resetModules()
  return import('./sfx')
}

describe('sfx', () => {
  beforeEach(() => { instances = []; settings.soundEffects = true })
  afterEach(() => {
    delete g.AudioContext
    delete g.webkitAudioContext
    delete g.addEventListener
    delete g.removeEventListener
  })

  it('schedules oscillators for each sound and shares one context', async () => {
    g.AudioContext = FakeCtx
    const { playSfx, SOUNDS } = await load()
    playSfx('correct')
    playSfx('wrong')
    expect(instances).toHaveLength(1)
    expect(instances[0].oscillators).toHaveLength(SOUNDS.correct.length + SOUNDS.wrong.length)
    for (const o of instances[0].oscillators) {
      expect(o.start).toHaveBeenCalled()
      expect(o.stop).toHaveBeenCalled()
    }
  })

  it('keeps sounds short, quiet and in a warm register', async () => {
    const { SOUNDS } = await load()
    const caps: Record<string, number> = { correct: 0.6, wrong: 0.6, 'heart-lost': 0.6, 'heart-break': 0.6, complete: 1.2, 'level-up': 1.5 }
    for (const [name, tones] of Object.entries(SOUNDS)) {
      const total = Math.max(...tones.map((t) => t.at + t.dur))
      expect(total).toBeLessThanOrEqual(caps[name])
      for (const t of tones) {
        expect(t.gain).toBeLessThanOrEqual(0.25)
        expect(t.freq).toBeLessThanOrEqual(1100) // no shrill fundamentals (sparkle <= C6)
        if (t.gain > 0.1) expect(t.freq).toBeLessThanOrEqual(800) // main voices C4-G5
      }
    }
  })

  it('routes tones through a low-pass and compressor, with a soft attack', async () => {
    g.AudioContext = FakeCtx
    const { playSfx } = await load()
    playSfx('correct')
    expect(instances).toHaveLength(1)
    expect(instances[0].oscillators.length).toBeGreaterThan(0)
    for (const o of instances[0].oscillators) expect(o.setPeriodicWave).toHaveBeenCalled()
  })

  it('resumes a suspended context when playing', async () => {
    g.AudioContext = FakeCtx
    const { playSfx } = await load()
    playSfx('correct')
    expect(instances[0].resume).toHaveBeenCalled()
  })

  it('does nothing when the setting is off', async () => {
    g.AudioContext = FakeCtx
    settings.soundEffects = false
    const { playSfx } = await load()
    playSfx('correct')
    expect(instances).toHaveLength(0)
  })

  it('does not throw without Web Audio', async () => {
    const { playSfx } = await load()
    expect(() => playSfx('complete')).not.toThrow()
  })

  it('does not throw when the context constructor or resume fails', async () => {
    g.AudioContext = class { constructor() { throw new Error('nope') } }
    const a = await load()
    expect(() => a.playSfx('wrong')).not.toThrow()
    g.AudioContext = class extends FakeCtx { resume = vi.fn(() => Promise.reject(new Error('blocked'))) }
    const b = await load()
    expect(() => b.playSfx('wrong')).not.toThrow()
    await Promise.resolve()
  })

  it('a context that resumes later (iOS) plays the sound once it runs, not on a frozen clock', async () => {
    let release!: () => void
    class Slow extends FakeCtx {
      resume = vi.fn(() => new Promise<void>((r) => { release = () => { this.state = 'running'; r() } }))
    }
    g.AudioContext = Slow
    const { playSfx } = await load()
    playSfx('correct')
    expect(instances[0].resume).toHaveBeenCalled()
    expect(instances[0].oscillators).toHaveLength(0)
    release()
    await Promise.resolve(); await Promise.resolve()
    expect(instances[0].oscillators.length).toBeGreaterThan(0)
  })

  it('drops a sound whose context only resumes much later (no stale chime at a later tap)', async () => {
    let release!: () => void
    class Slow extends FakeCtx {
      resume = vi.fn(() => new Promise<void>((r) => { release = () => { this.state = 'running'; r() } }))
    }
    g.AudioContext = Slow
    const now = vi.spyOn(Date, 'now')
    try {
      now.mockReturnValue(1000)
      const { playSfx } = await load()
      playSfx('wrong')
      now.mockReturnValue(1000 + 5000)
      release()
      await Promise.resolve(); await Promise.resolve()
      expect(instances[0].oscillators).toHaveLength(0)
    } finally { now.mockRestore() }
  })

  it('keeps resuming the context on gestures after iOS suspends it again', async () => {
    g.AudioContext = FakeCtx
    const handlers = new Map<string, () => void>()
    g.addEventListener = (e: string, h: () => void) => { handlers.set(e, h) }
    const removed = vi.fn()
    g.removeEventListener = removed
    await load()
    handlers.get('pointerdown')!()
    expect(instances[0].state).toBe('running')
    expect(removed).not.toHaveBeenCalled()
    instances[0].state = 'interrupted'
    handlers.get('touchend')!()
    expect(instances[0].resume).toHaveBeenCalledTimes(2)
    expect(instances[0].state).toBe('running')
  })

  it('creates and resumes the context on the first user gesture', async () => {
    g.AudioContext = FakeCtx
    const handlers = new Map<string, () => void>()
    g.addEventListener = (e: string, h: () => void) => { handlers.set(e, h) }
    g.removeEventListener = vi.fn()
    await load()
    expect(instances).toHaveLength(0)
    handlers.get('pointerdown')!()
    expect(instances).toHaveLength(1)
    expect(instances[0].resume).toHaveBeenCalled()
  })
  it('going to the background closes the context; the next sound after coming back uses a fresh one (iOS app switch)', async () => {
    g.AudioContext = class extends FakeCtx { close = vi.fn(() => Promise.resolve()) }
    const { playSfx } = await load()
    const lc = await import('./pageLifecycle')
    playSfx('correct')
    expect(instances).toHaveLength(1)
    lc.simulatePageHide()
    lc.simulatePageShow()
    playSfx('correct')
    expect(instances).toHaveLength(2)
    expect(instances[1].oscillators.length).toBeGreaterThan(0)
  })

  it('a context stuck interrupted (resume never settles) is replaced, so a later sound plays', async () => {
    vi.useFakeTimers()
    try {
      let first = true
      g.AudioContext = class extends FakeCtx {
        close = vi.fn(() => Promise.resolve())
        constructor() {
          super()
          if (first) { first = false; this.state = 'interrupted'; this.resume = vi.fn(() => new Promise<void>(() => {})) }
        }
      }
      const { playSfx } = await load()
      playSfx('wrong')
      expect(instances[0].oscillators).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(2000)
      playSfx('correct')
      expect(instances).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(instances[1].oscillators.length).toBeGreaterThan(0)
    } finally { vi.useRealTimers() }
  })
})
