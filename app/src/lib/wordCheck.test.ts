import { afterEach, describe, expect, it } from 'vitest'
import { getSettings, updateSettings } from './settings'
import { Capture, type RecognitionOptions, type RecognitionSession, type RecorderLike } from './voice'
import {
  clearSpeechDenied, deniedHint, enableNote, enableWordCheck, noteSpeechError, shouldRecognize, speechDenied, wordCheckView,
  type WordCheckInput,
} from './wordCheck'

const base: WordCheckInput = { supported: true, setting: false, error: null, ios: true, justEnabled: false }

describe('wordCheckView', () => {
  it('offers a one-tap switch when it is off but the browser can do it (iPhone home-screen case)', () => {
    const v = wordCheckView(base)
    expect(v.kind).toBe('off')
    expect(v.text).toContain('Word checking is off')
    expect('offer' in v && v.offer).toBe(true)
  })
  it('offers nothing when the browser has no recogniser', () => {
    const v = wordCheckView({ ...base, supported: false })
    expect(v.kind).toBe('unsupported')
    expect(v.text).toContain("can't be checked in this browser")
    expect(wordCheckView({ ...base, supported: false, setting: true }).kind).toBe('unsupported')
  })
  it('is quiet when on, and shows the single honest note right after turning it on', () => {
    expect(wordCheckView({ ...base, setting: true })).toEqual({ kind: 'on', text: null })
    const v = wordCheckView({ ...base, setting: true, justEnabled: true })
    expect(v.text).toBe(enableNote(true))
    expect(enableNote(true)).toMatch(/ask for speech-recognition permission once/)
    expect(enableNote(true)).toMatch(/short sound/)
    expect(enableNote(false)).not.toMatch(/iPhone/)
  })
  it.each(['not-allowed', 'service-not-allowed', 'audio-capture'])('shows a hint after %s and no switch', (error) => {
    const v = wordCheckView({ ...base, setting: true, error })
    expect(v.kind).toBe('denied')
    expect(v.text).toContain('only your tones were checked')
    expect('offer' in v && v.offer).toBe(false)
  })
  it('keeps the wording generic and iPhone-specific only on iOS', () => {
    expect(deniedHint('not-allowed', true)).toMatch(/iPhone/)
    expect(deniedHint('not-allowed', false)).not.toMatch(/iPhone/)
    expect(deniedHint('not-allowed', true)).not.toMatch(/>/) // no invented menu paths
  })
  it('ignores unrelated errors', () => {
    expect(wordCheckView({ ...base, setting: true, error: 'no-speech' }).kind).toBe('on')
    expect(wordCheckView({ ...base, setting: true, error: 'network' }).kind).toBe('on')
  })
  it('does not offer the switch while a refusal is showing for a disabled setting', () => {
    // Off wins: turning it on is the way forward.
    expect(wordCheckView({ ...base, setting: false, error: 'not-allowed' }).kind).toBe('off')
  })
})

describe('shouldRecognize', () => {
  it('needs support and the setting, and skips after a permission refusal', () => {
    expect(shouldRecognize(true, true, null)).toBe(true)
    expect(shouldRecognize(false, true, null)).toBe(false)
    expect(shouldRecognize(true, false, null)).toBe(false)
    expect(shouldRecognize(true, true, 'not-allowed')).toBe(false)
    expect(shouldRecognize(true, true, 'service-not-allowed')).toBe(false)
    expect(shouldRecognize(true, true, 'audio-capture')).toBe(true) // may be a one-off clash with the recording
  })
})

describe('enabling and falling back', () => {
  afterEach(() => { clearSpeechDenied(); updateSettings({ voiceWordCheck: true }) })

  it('enableWordCheck turns the setting on and forgets a refusal', () => {
    updateSettings({ voiceWordCheck: false })
    noteSpeechError('not-allowed')
    expect(speechDenied()).toBe('not-allowed')
    enableWordCheck()
    expect(getSettings().voiceWordCheck).toBe(true)
    expect(speechDenied()).toBeNull()
  })

  it('records only refusal errors', () => {
    noteSpeechError('no-speech')
    expect(speechDenied()).toBeNull()
    noteSpeechError('service-not-allowed')
    expect(speechDenied()).toBe('service-not-allowed')
  })

  it('a refused recogniser falls back to tones-only: the recording is kept and the next attempt skips recognition', async () => {
    const recorder: RecorderLike = {
      start: async () => {},
      stop: async () => ({ blob: new Blob(['x']), url: 'blob:x' }),
      cancel: () => {},
      recording: true,
    }
    let started = 0
    const make = (_o: RecognitionOptions): RecognitionSession => {
      started++
      return { segments: () => [], error: 'not-allowed', finished: true, stop: async () => [], abort: () => {} }
    }
    const cap = new Capture(recorder, make)
    await cap.start({}, { recognize: true })
    const first = await cap.stop()
    expect(first.blob.size).toBe(1) // the recording survived
    expect(first.recognition).toBe('failed')
    expect(first.error).toBe('not-allowed')
    expect(speechDenied()).toBe('not-allowed')
    await cap.start({}, { recognize: true })
    const second = await cap.stop()
    expect(started).toBe(1) // no second recogniser
    expect(second.recognition).toBe('unsupported')
    // Tapping "Turn on word checking" (or "Try again") allows it again.
    enableWordCheck()
    await cap.start({}, { recognize: true })
    await cap.stop()
    expect(started).toBe(2)
  })
})
