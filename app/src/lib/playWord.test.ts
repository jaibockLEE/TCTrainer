import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// playWord: a listed recording plays; a clip that fails, errors or never moves falls back to the device voice;
// a manifest that could not be loaded does not disable recordings; a call replaced by a newer one stays quiet.
const spoken: string[] = []
const played: string[] = []
let created = 0
let clip: 'ok' | 'reject' | 'error' | 'stall' = 'ok'

class FakeAudio extends EventTarget {
  currentTime = 0
  duration = 1.8
  preload = ''
  error = null
  private url = ''
  // The app creates the element first and sets its source after (it keeps loaded elements for replays).
  constructor(src?: string) { super(); created++; if (src) this.src = src }
  get src() { return this.url }
  set src(v: string) { this.url = v; played.push(v) }
  removeAttribute() {}
  load() {}
  pause() {}
  play(): Promise<void> {
    if (clip === 'reject') return Promise.reject(new Error('NotSupportedError'))
    if (clip === 'error') queueMicrotask(() => this.dispatchEvent(new Event('error')))
    if (clip === 'ok') setTimeout(() => { this.currentTime = 0.1; this.dispatchEvent(new Event('timeupdate')) }, 0)
    return Promise.resolve()
  }
}

async function load(manifest: string[] | 'fail') {
  vi.resetModules()
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (manifest === 'fail') throw new Error('offline')
    return { ok: true, json: async () => manifest }
  }))
  vi.stubGlobal('window', { speechSynthesis: { cancel() {}, speak: (u: { text: string }) => spoken.push(u.text), getVoices: () => [] } })
  vi.stubGlobal('speechSynthesis', (globalThis as unknown as { window: { speechSynthesis: unknown } }).window.speechSynthesis)
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  vi.stubGlobal('Audio', FakeAudio)
  return import('./audio')
}

beforeEach(() => { spoken.length = 0; played.length = 0; created = 0; clip = 'ok' })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('playWord', () => {
  it('plays the recording when the manifest lists it', async () => {
    const { playWord } = await load(['b2-2-3'])
    await playWord('b2-2-3')
    expect(played.map((p) => p.split('/').pop())).toEqual(['b2-2-3.mp3'])
    expect(spoken).toEqual([])
  })

  it('uses the device voice when the word is not listed', async () => {
    const { playWord } = await load([])
    await playWord('b2-2-3')
    expect(played).toEqual([])
    expect(spoken).toEqual(['帽子'])
  })

  it('falls back to the device voice when the clip is rejected or errors', async () => {
    for (const c of ['reject', 'error'] as const) {
      clip = c; spoken.length = 0
      const { playWord } = await load(['b2-2-3'])
      await playWord('b2-2-3')
      expect(spoken, c).toEqual(['帽子'])
    }
  })

  it('still tries the recording when the manifest could not be loaded', async () => {
    const { playWord } = await load('fail')
    await playWord('b2-2-3')
    expect(played.map((p) => p.split('/').pop())).toEqual(['b2-2-3.mp3'])
    expect(spoken).toEqual([])
  })

  it('does not speak for a call that a newer call replaced', async () => {
    clip = 'reject'
    const { playWord } = await load(['b2-2-3'])
    await Promise.all([playWord('b2-2-3'), playWord('b2-2-3')])
    expect(spoken).toEqual(['帽子'])
  })

  it('a word heard again reuses its loaded element (starts at once, no new download)', async () => {
    const { playWord } = await load(['b2-2-3'])
    await playWord('b2-2-3')
    await playWord('b2-2-3')
    expect(created).toBe(1)
    expect(played.map((p) => p.split('/').pop())).toEqual(['b2-2-3.mp3'])
    expect(spoken).toEqual([])
  })

  it('preloadWord loads the element before the verdict; playing it then reuses it', async () => {
    const { playWord, preloadWord } = await load(['b2-2-3'])
    await preloadWord('b2-2-3')
    expect(created).toBe(1)
    await playWord('b2-2-3')
    expect(created).toBe(1)
    expect(spoken).toEqual([])
  })

  it('preloadWord does nothing for a word without a recording', async () => {
    const { preloadWord } = await load([])
    await preloadWord('b2-2-3')
    expect(created).toBe(0)
  })

  it('a clip that failed gets a fresh element next time', async () => {
    clip = 'reject'
    const { playWord } = await load(['b2-2-3'])
    await playWord('b2-2-3')
    clip = 'ok'
    await playWord('b2-2-3')
    expect(created).toBe(2)
  })

  it('falls back when the clip starts but never advances', async () => {
    vi.useFakeTimers()
    clip = 'stall'
    const { playWord } = await load(['b2-2-3'])
    const done = playWord('b2-2-3')
    await vi.advanceTimersByTimeAsync(3500)
    await done
    expect(spoken).toEqual(['帽子'])
  })
})
