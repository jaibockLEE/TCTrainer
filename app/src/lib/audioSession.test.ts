import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  audioSessionSupported, beginRecordingSession, currentAudioSession, preparePlayback, resetAudioSessionState, setAudioSession,
} from './audioSession'
import { updateSettings } from './settings'

/** A stub of navigator.audioSession that records every assignment. */
function stubSession() {
  const log: string[] = []
  let type = 'auto'
  const audioSession = {
    get type() { return type },
    set type(v: string) { type = v; log.push(v) },
  }
  vi.stubGlobal('navigator', { audioSession })
  return { log, audioSession }
}

beforeEach(() => { resetAudioSessionState(); updateSettings({ mixAudio: true }) })
afterEach(() => { vi.unstubAllGlobals() })

describe('audio session', () => {
  it('is a harmless no-op where navigator.audioSession does not exist', () => {
    vi.stubGlobal('navigator', {})
    expect(audioSessionSupported()).toBe(false)
    expect(setAudioSession('ambient')).toBe(false)
    expect(() => { preparePlayback(); beginRecordingSession()() }).not.toThrow()
  })

  it('survives a browser that throws on assignment', () => {
    vi.stubGlobal('navigator', { audioSession: { set type(_v: string) { throw new Error('nope') } } })
    expect(setAudioSession('ambient')).toBe(false)
    expect(() => { preparePlayback(); beginRecordingSession()() }).not.toThrow()
  })

  it('plays as ambient (mixing with other apps) when mixAudio is on', () => {
    const { log } = stubSession()
    preparePlayback()
    preparePlayback()
    expect(log).toEqual(['ambient']) // set once, not on every sound
  })

  it('keeps the browser default (auto) when mixAudio is off', () => {
    const { log } = stubSession()
    updateSettings({ mixAudio: false })
    preparePlayback()
    expect(log).toEqual(['auto'])
  })

  it('switches to play-and-record only while recording, then back to the previous type', () => {
    const { log, audioSession } = stubSession()
    preparePlayback()
    const end = beginRecordingSession()
    expect(audioSession.type).toBe('play-and-record')
    end()
    expect(audioSession.type).toBe('ambient')
    expect(log).toEqual(['ambient', 'play-and-record', 'ambient'])
  })

  it('does not downgrade a recording when playback is requested during it, and restores afterwards', () => {
    const { log, audioSession } = stubSession()
    const end = beginRecordingSession()
    preparePlayback() // e.g. a sound effect or the model voice while the mic is open
    expect(audioSession.type).toBe('play-and-record')
    end()
    expect(audioSession.type).toBe('ambient')
    expect(log).toEqual(['play-and-record', 'ambient'])
  })

  it('nested recordings: stays play-and-record until the last one ends; release is idempotent', () => {
    const { audioSession } = stubSession()
    const a = beginRecordingSession()
    const b = beginRecordingSession()
    a()
    a() // double release must not end b's session
    expect(audioSession.type).toBe('play-and-record')
    b()
    expect(audioSession.type).toBe('ambient')
  })

  it('restores the "auto" playback type with mixAudio off', () => {
    const { audioSession } = stubSession()
    updateSettings({ mixAudio: false })
    preparePlayback()
    const end = beginRecordingSession()
    expect(audioSession.type).toBe('play-and-record')
    end()
    expect(audioSession.type).toBe('auto')
  })

  it('re-applies the playback type when the setting is flipped', () => {
    const { audioSession } = stubSession()
    preparePlayback()
    expect(audioSession.type).toBe('ambient')
    updateSettings({ mixAudio: false })
    expect(audioSession.type).toBe('auto')
    expect(currentAudioSession()).toBe('auto')
  })

  it('does not touch the session when the setting flips during a recording', () => {
    const { audioSession } = stubSession()
    preparePlayback()
    const end = beginRecordingSession()
    updateSettings({ mixAudio: false })
    expect(audioSession.type).toBe('play-and-record')
    end()
    expect(audioSession.type).toBe('auto')
  })
})
