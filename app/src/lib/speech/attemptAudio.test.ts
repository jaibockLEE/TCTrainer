import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../audio', () => ({ playWord: vi.fn(async () => {}), stopAudio: vi.fn() }))
vi.mock('../settings', () => ({ getSettings: () => ({ speakCorrect: true }), subscribeSettings: () => () => {} }))
vi.mock('../vocab', () => ({ WORDS_BY_ID: new Map() }))

import { SPEAK_AFTER_SFX_MS, speaksAfter } from '../lesson/answerAudio'
import { ATTEMPT_BEAT_MS, attemptAudioDelay, createAttemptAudio } from './attemptAudio'

describe('attempt audio: the target after every speaking attempt', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('waits for the right/wrong sound when there is one, a short beat otherwise', () => {
    expect(attemptAudioDelay(true)).toBe(SPEAK_AFTER_SFX_MS)
    expect(attemptAudioDelay(false)).toBe(ATTEMPT_BEAT_MS)
    expect(ATTEMPT_BEAT_MS).toBeLessThan(SPEAK_AFTER_SFX_MS)
    const a = createAttemptAudio(() => {})
    const play = vi.fn()
    expect(a.after(play, { sfx: true, enabled: true })).toBe(true)
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS - 1)
    expect(play).not.toHaveBeenCalled()
    expect(a.pending()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(play).toHaveBeenCalledTimes(1)
    expect(a.pending()).toBe(false)
    const beat = vi.fn()
    a.after(beat, { enabled: true })
    vi.advanceTimersByTime(ATTEMPT_BEAT_MS)
    expect(beat).toHaveBeenCalledTimes(1)
  })

  it('plays after EVERY attempt: each one schedules its own playback', () => {
    const a = createAttemptAudio(() => {})
    const play = vi.fn()
    for (let k = 0; k < 3; k++) {
      a.after(play, { sfx: k % 2 === 0, enabled: true })
      vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS)
    }
    expect(play).toHaveBeenCalledTimes(3)
  })

  it('a newer attempt replaces a pending one (never two at once)', () => {
    const a = createAttemptAudio(() => {})
    const first = vi.fn()
    const second = vi.fn()
    a.after(first, { sfx: true, enabled: true })
    vi.advanceTimersByTime(100)
    a.after(second, { enabled: true })
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('stop() before the microphone opens: cancels a pending playback, and silences one that started', () => {
    const silence = vi.fn()
    const a = createAttemptAudio(silence)
    const play = vi.fn()
    a.after(play, { sfx: true, enabled: true })
    a.stop()
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS * 2)
    expect(play).not.toHaveBeenCalled()
    expect(silence).not.toHaveBeenCalled() // nothing was playing
    a.after(play, { enabled: true })
    vi.advanceTimersByTime(ATTEMPT_BEAT_MS)
    expect(play).toHaveBeenCalledTimes(1)
    a.stop()
    expect(silence).toHaveBeenCalledTimes(1)
    a.stop()
    expect(silence).toHaveBeenCalledTimes(1) // only once per playback
  })

  it('honours "Say the word or sentence after you answer": off, nothing is played', () => {
    const a = createAttemptAudio(() => {})
    const play = vi.fn()
    expect(a.after(play, { sfx: true, enabled: false })).toBe(false)
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS * 2)
    expect(play).not.toHaveBeenCalled()
    expect(a.pending()).toBe(false)
  })

  it('a RIGHT attempt plays nothing (only the right sound), and cancels a pending playback; a miss after it plays', () => {
    const a = createAttemptAudio(() => {})
    const play = vi.fn()
    a.after(play, { enabled: true })
    expect(a.after(play, { sfx: true, enabled: true, correct: true })).toBe(false)
    expect(a.pending()).toBe(false)
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS * 2)
    expect(play).not.toHaveBeenCalled()
    expect(a.after(play, { sfx: true, enabled: true, correct: false })).toBe(true)
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('the lesson sheet: a passed speaking question stays quiet, every other question type speaks right or wrong', () => {
    for (const type of ['speak-line', 'speak-words'] as const) {
      expect(speaksAfter({ type }, true)).toBe(false)
      expect(speaksAfter({ type }, false)).toBe(true)
    }
    for (const type of ['vocab-choice', 'cloze', 'word-order', 'listen-pick', 'translate-choice', 'comprehension'] as const) {
      expect(speaksAfter({ type }, true)).toBe(true)
      expect(speaksAfter({ type }, false)).toBe(true)
    }
  })

  it('a player that throws does not break the screen', () => {
    const a = createAttemptAudio(() => { throw new Error('x') })
    a.after(() => { throw new Error('no audio') }, { enabled: true })
    expect(() => vi.advanceTimersByTime(ATTEMPT_BEAT_MS)).not.toThrow()
    expect(() => a.stop()).not.toThrow()
  })
})
