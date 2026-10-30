import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({ stop: [] as (() => void)[], speak: null as unknown }))
vi.mock('../audio', () => ({
  registerStopHook: (fn: () => void) => { hooks.stop.push(fn); return () => {} },
  speakTextAsync: vi.fn(),
}))

import { speakTextAsync } from '../audio'
import { clearClipCache, getClipPlayer } from './clips'
import type { ClipRef, LessonFile } from './types'

class FakeAudio {
  static all: FakeAudio[] = []
  static failPlay = false
  preload = ''
  src = ''
  readyState = 4
  currentTime = 0
  playbackRate = 1
  preservesPitch = false
  playing = false
  private l = new Map<string, Set<() => void>>()
  constructor() { FakeAudio.all.push(this) }
  addEventListener(t: string, f: () => void) {
    if (!this.l.has(t)) this.l.set(t, new Set())
    this.l.get(t)!.add(f)
  }
  removeEventListener(t: string, f: () => void) { this.l.get(t)?.delete(f) }
  emit(t: string) { for (const f of [...(this.l.get(t) ?? [])]) f() }
  removeAttribute() { this.src = '' }
  async play() {
    if (FakeAudio.failPlay) throw new Error('NotAllowed')
    this.playing = true
  }
  pause() {
    if (!this.playing) return
    this.playing = false
    this.emit('pause')
  }
}

const lesson = {
  audio: { tracks: {
    text: { src: 'lessons/audio/4-5-text.mp3', duration: 100, bytes: 1 },
    vocab: { src: 'lessons/audio/4-5-vocab.mp3', duration: 50, bytes: 1 },
  } },
} as unknown as LessonFile
const A: ClipRef = { track: 'text', start: 2, end: 4 }
const B: ClipRef = { track: 'text', start: 5, end: 6 }
const V: ClipRef = { track: 'vocab', start: 1, end: 2 }

const speak = vi.mocked(speakTextAsync)
const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  FakeAudio.all = []
  FakeAudio.failPlay = false
  vi.stubGlobal('Audio', FakeAudio)
  speak.mockReset()
  speak.mockResolvedValue(undefined)
})
afterEach(() => {
  clearClipCache()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('clip timing', () => {
  it('seeks to start and stops at end', async () => {
    const p = getClipPlayer(lesson)
    const done = vi.fn()
    const r = p.play(A, 'x').then(done)
    await flush()
    const el = FakeAudio.all[0]
    expect(el.src).toContain('lessons/audio/4-5-text.mp3')
    expect(el.currentTime).toBe(2)
    expect(el.playing).toBe(true)
    el.currentTime = 3.9
    await vi.advanceTimersByTimeAsync(50)
    expect(done).not.toHaveBeenCalled()
    el.currentTime = 4.01
    await vi.advanceTimersByTimeAsync(25)
    await r
    expect(el.playing).toBe(false)
    expect(speak).not.toHaveBeenCalled()
  })

  it('resolves clip, and applies rate with pitch preserved', async () => {
    const p = getClipPlayer(lesson)
    const r = p.play(A, 'x', { rate: 0.75 })
    await flush()
    const el = FakeAudio.all[0]
    expect(el.playbackRate).toBe(0.75)
    expect(el.preservesPitch).toBe(true)
    el.currentTime = 4
    await vi.advanceTimersByTimeAsync(25)
    await expect(r).resolves.toBe('clip')
  })

  it('resolves clip on ended', async () => {
    const r = getClipPlayer(lesson).play(A, 'x')
    await flush()
    FakeAudio.all[0].emit('ended')
    await expect(r).resolves.toBe('clip')
  })

  it('shares one element per track and keeps tracks separate', async () => {
    const p = getClipPlayer(lesson)
    const r1 = p.play(A, 'x'); await flush()
    FakeAudio.all[0].currentTime = 4; await vi.advanceTimersByTimeAsync(25); await r1
    const r2 = p.play(B, 'x'); await flush()
    expect(FakeAudio.all).toHaveLength(1)
    expect(FakeAudio.all[0].currentTime).toBe(5)
    FakeAudio.all[0].currentTime = 6; await vi.advanceTimersByTimeAsync(25); await r2
    const r3 = p.play(V, 'x'); await flush()
    expect(FakeAudio.all).toHaveLength(2)
    expect(FakeAudio.all[1].src).toContain('4-5-vocab.mp3')
    p.stop()
    await r3
  })

  it('waits for metadata before seeking', async () => {
    const p = getClipPlayer(lesson)
    p.preload(lesson)
    const el = FakeAudio.all[0]
    el.readyState = 0
    const r = p.play(A, 'x')
    await flush()
    expect(el.playing).toBe(false)
    el.readyState = 1
    el.emit('loadedmetadata')
    await flush()
    expect(el.currentTime).toBe(2)
    expect(el.playing).toBe(true)
    p.stop()
    await r
  })
})

describe('preload', () => {
  it('creates an auto-preload element per track', () => {
    getClipPlayer(lesson).preload(lesson)
    expect(FakeAudio.all.map((a) => a.preload)).toEqual(['auto', 'auto'])
    getClipPlayer(lesson).preload(lesson)
    expect(FakeAudio.all).toHaveLength(2)
  })
})

describe('fallback to TTS', () => {
  it('uses TTS when there is no ref', async () => {
    await expect(getClipPlayer(lesson).play(undefined, '你好')).resolves.toBe('tts')
    expect(speak).toHaveBeenCalledWith('你好', 0.85)
    expect(FakeAudio.all).toHaveLength(0)
  })

  it('uses TTS when the track is unknown or the range is invalid', async () => {
    const p = getClipPlayer(lesson)
    await expect(p.play({ track: 'nope', start: 0, end: 1 }, 'a')).resolves.toBe('tts')
    await expect(p.play({ track: 'text', start: 3, end: 3 }, 'b')).resolves.toBe('tts')
    expect(speak).toHaveBeenCalledTimes(2)
  })

  it('uses TTS for a lesson without audio, scaling the slow rate', async () => {
    const bare = {} as LessonFile
    await expect(getClipPlayer(bare).play(A, '慢', { rate: 0.5 })).resolves.toBe('tts')
    expect(speak).toHaveBeenCalledWith('慢', 0.425)
  })

  it('falls back when play() rejects, and retries the track later', async () => {
    FakeAudio.failPlay = true
    const p = getClipPlayer(lesson)
    await expect(p.play(A, 'x')).resolves.toBe('tts')
    expect(speak).toHaveBeenCalledWith('x', 0.85)
    FakeAudio.failPlay = false
    const r = p.play(A, 'x'); await flush()
    expect(FakeAudio.all).toHaveLength(2)
    expect(FakeAudio.all[1].playing).toBe(true)
    p.stop(); await r
  })

  it('falls back when the load errors', async () => {
    const p = getClipPlayer(lesson)
    p.preload(lesson)
    FakeAudio.all[0].readyState = 0
    const r = p.play(A, 'x'); await flush()
    FakeAudio.all[0].emit('error')
    await expect(r).resolves.toBe('tts')
  })

  it('falls back when metadata never arrives', async () => {
    const p = getClipPlayer(lesson)
    p.preload(lesson)
    FakeAudio.all[0].readyState = 0
    const r = p.play(A, 'x')
    await vi.advanceTimersByTimeAsync(9000)
    await expect(r).resolves.toBe('tts')
  })

  it('falls back when an error fires mid-playback', async () => {
    const r = getClipPlayer(lesson).play(A, 'x'); await flush()
    FakeAudio.all[0].emit('error')
    await expect(r).resolves.toBe('tts')
    expect(speak).toHaveBeenCalledTimes(1)
  })
})

describe('cancellation', () => {
  it('stop() resolves stopped and pauses', async () => {
    const p = getClipPlayer(lesson)
    const r = p.play(A, 'x'); await flush()
    p.stop()
    await expect(r).resolves.toBe('stopped')
    expect(FakeAudio.all[0].playing).toBe(false)
  })

  it('a new play stops the previous one (single active playback)', async () => {
    const p = getClipPlayer(lesson)
    const r1 = p.play(A, 'x'); await flush()
    const r2 = p.play(B, 'x'); await flush()
    await expect(r1).resolves.toBe('stopped')
    expect(FakeAudio.all[0].currentTime).toBe(5)
    expect(FakeAudio.all[0].playing).toBe(true)
    p.stop(); await r2
  })

  it('a play on another player also stops the first', async () => {
    const p1 = getClipPlayer(lesson), p2 = getClipPlayer(lesson)
    const r1 = p1.play(A, 'x'); await flush()
    const r2 = p2.play(V, 'x'); await flush()
    await expect(r1).resolves.toBe('stopped')
    p2.stop(); await r2
  })

  it('stop() on a different player leaves playback alone', async () => {
    const p1 = getClipPlayer(lesson), p2 = getClipPlayer(lesson)
    const r = p1.play(A, 'x'); await flush()
    p2.stop()
    expect(FakeAudio.all[0].playing).toBe(true)
    p1.stop(); await r
  })

  it('cancels while loading', async () => {
    const p = getClipPlayer(lesson)
    p.preload(lesson)
    FakeAudio.all[0].readyState = 0
    const r = p.play(A, 'x'); await flush()
    p.stop()
    await expect(r).resolves.toBe('stopped')
    FakeAudio.all[0].readyState = 1
    FakeAudio.all[0].emit('loadedmetadata')
    await flush()
    expect(FakeAudio.all[0].playing).toBe(false)
  })

  it('stops a TTS fallback', async () => {
    speak.mockReturnValue(new Promise(() => {}))
    const p = getClipPlayer(lesson)
    const r = p.play(undefined, 'x')
    p.stop()
    await expect(r).resolves.toBe('stopped')
  })

  it('the registered stop hook (stopAudio) interrupts playback', async () => {
    const r = getClipPlayer(lesson).play(A, 'x'); await flush()
    hooks.stop.forEach((f) => f())
    await expect(r).resolves.toBe('stopped')
  })

  it('dispose stops and blocks later plays', async () => {
    const p = getClipPlayer(lesson)
    const r = p.play(A, 'x'); await flush()
    p.dispose()
    await expect(r).resolves.toBe('stopped')
    await expect(p.play(A, 'x')).resolves.toBe('stopped')
    expect(speak).not.toHaveBeenCalled()
  })

  it('an external pause counts as stopped', async () => {
    const r = getClipPlayer(lesson).play(A, 'x'); await flush()
    FakeAudio.all[0].pause()
    await expect(r).resolves.toBe('stopped')
  })
})

describe('playSequence', () => {
  it('plays in order, reporting indexes, mixing clips and TTS', async () => {
    const p = getClipPlayer(lesson)
    const seen: number[] = []
    const done = p.playSequence([{ ref: A, text: 'a' }, { text: 'b' }, { ref: B, text: 'c' }], (i) => seen.push(i))
    await flush()
    FakeAudio.all[0].currentTime = 4; await vi.advanceTimersByTimeAsync(25)
    await flush()
    expect(seen).toEqual([0, 1, 2])
    expect(speak).toHaveBeenCalledWith('b', 0.85)
    FakeAudio.all[0].currentTime = 6; await vi.advanceTimersByTimeAsync(25)
    await done
  })

  it('stops the whole sequence when interrupted', async () => {
    const p = getClipPlayer(lesson)
    const seen: number[] = []
    const done = p.playSequence([{ ref: A, text: 'a' }, { ref: B, text: 'b' }], (i) => seen.push(i))
    await flush()
    p.stop()
    await done
    expect(seen).toEqual([0])
  })
})
