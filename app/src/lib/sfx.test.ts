import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const settings = { soundEffects: true }
vi.mock('./settings', () => ({ getSettings: () => settings }))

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
  oscillators: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = []
  resume = vi.fn(() => { this.state = 'running'; return Promise.resolve() })
  constructor() { instances.push(this) }
  createOscillator() {
    const o = { type: '', frequency: new FakeParam(), connect: vi.fn(), start: vi.fn(), stop: vi.fn() }
    this.oscillators.push(o)
    return o
  }
  createGain() { return { gain: new FakeParam(), connect: vi.fn() } }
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

  it('keeps sounds short and quiet', async () => {
    const { SOUNDS } = await load()
    for (const [name, tones] of Object.entries(SOUNDS)) {
      const total = Math.max(...tones.map((t) => t.at + t.dur))
      expect(total).toBeLessThanOrEqual(name === 'complete' ? 1.2 : 0.6)
      for (const t of tones) expect(t.gain).toBeLessThanOrEqual(0.25)
    }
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
})
