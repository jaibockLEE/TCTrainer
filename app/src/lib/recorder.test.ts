import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeAnalysisContext, getAnalysisContext } from './audioContext'
import { resetAudioSessionState } from './audioSession'
import { MIC_IDLE_MS, micAcquisitions, micStreamAlive, releaseMic, resetMicState } from './mic'
import { Recorder } from './voice'

class FakeTrack { readyState = 'live'; enabled = true; onended = null; stop() { this.readyState = 'ended' } }
class FakeStream { t = new FakeTrack(); getAudioTracks() { return [this.t] } getTracks() { return [this.t] } }

class FakeRecorder {
  static all: FakeRecorder[] = []
  state: 'inactive' | 'recording' = 'inactive'
  mimeType = 'audio/mp4'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  stream: FakeStream
  constructor(stream: FakeStream) { this.stream = stream; FakeRecorder.all.push(this) }
  start() { this.state = 'recording' }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['x']) })
    setTimeout(() => this.onstop?.(), 5)
  }
}

class FakeContext {
  static created = 0
  static closed = 0
  state = 'running'
  constructor() { FakeContext.created++ }
  createAnalyser() { return { fftSize: 0, connect() {}, disconnect() {}, getFloatTimeDomainData(a: Float32Array) { a.fill(0.2) } } }
  createMediaStreamSource() { return { connect() {}, disconnect() {} } }
  async resume() { this.state = 'running' }
  async suspend() { this.state = 'suspended' }
  async close() { this.state = 'closed'; FakeContext.closed++ }
}

let gum: ReturnType<typeof vi.fn>
let sessionLog: string[]

beforeEach(() => {
  vi.useFakeTimers()
  FakeRecorder.all = []
  FakeContext.created = 0
  FakeContext.closed = 0
  resetMicState()
  resetAudioSessionState()
  closeAnalysisContext()
  gum = vi.fn(async () => new FakeStream())
  sessionLog = []
  let type = 'auto'
  vi.stubGlobal('navigator', {
    userAgent: 'Chrome', platform: '', maxTouchPoints: 0, mediaDevices: { getUserMedia: gum },
    audioSession: { get type() { return type }, set type(v: string) { type = v; sessionLog.push(v) } },
  })
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  vi.stubGlobal('AudioContext', FakeContext)
})
afterEach(() => { closeAnalysisContext(); resetMicState(); vi.useRealTimers(); vi.unstubAllGlobals() })

/** One attempt: start, let the voice detector hear speech then silence (it ends the recording by itself), stop. */
async function attempt(rec: Recorder, cb: Parameters<Recorder['start']>[0] = {}) {
  await rec.start(cb)
  await vi.advanceTimersByTimeAsync(100)
  const stopped = rec.stop()
  await vi.advanceTimersByTimeAsync(20)
  return stopped
}

describe('Recorder lifecycle', () => {
  it('ten attempts: one getUserMedia, one AudioContext, one live track', async () => {
    const rec = new Recorder()
    for (let i = 0; i < 10; i++) {
      const { url } = await attempt(rec)
      expect(url).toMatch(/^blob:/)
      expect(micStreamAlive()).toBe(true)
    }
    expect(gum).toHaveBeenCalledTimes(1)
    expect(micAcquisitions()).toBe(1)
    expect(FakeContext.created).toBe(1)
    expect(FakeRecorder.all).toHaveLength(10) // a new MediaRecorder per attempt is fine
    expect(FakeRecorder.all.every((r) => r.state === 'inactive')).toBe(true)
  })

  it('releases the microphone after the idle time and the analysis context on pagehide', async () => {
    const rec = new Recorder()
    await attempt(rec)
    const stream = FakeRecorder.all[0].stream
    await vi.advanceTimersByTimeAsync(MIC_IDLE_MS + 100)
    expect(stream.t.readyState).toBe('ended')
    expect(micStreamAlive()).toBe(false)
    expect(FakeContext.closed).toBe(0)
    closeAnalysisContext() // what the pagehide listener calls
    expect(FakeContext.closed).toBe(1)
    // a later attempt recreates what it needs
    await attempt(rec)
    expect(gum).toHaveBeenCalledTimes(2)
    expect(FakeContext.created).toBe(2)
  })

  it('page hidden mid-recording: stream released, stop() still resolves, no hang', async () => {
    const rec = new Recorder()
    await rec.start()
    releaseMic()
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(20)
    await expect(stopped).resolves.toBeTruthy()
  })

  it('switches the audio session to play-and-record only while recording', async () => {
    const rec = new Recorder()
    await rec.start()
    expect(sessionLog).toEqual(['play-and-record'])
    const p = rec.stop()
    await vi.advanceTimersByTimeAsync(20)
    await p
    expect(sessionLog).toEqual(['play-and-record', 'ambient'])
  })

  it('a double tap joins one start: one MediaRecorder, one session lease', async () => {
    const rec = new Recorder()
    const a = rec.start()
    const b = rec.start()
    await Promise.all([a, b])
    expect(FakeRecorder.all).toHaveLength(1)
    const p = rec.stop()
    await vi.advanceTimersByTimeAsync(20)
    await p
    expect(sessionLog.at(-1)).toBe('ambient')
  })

  it('starting while recording drops the old recording first', async () => {
    const rec = new Recorder()
    await rec.start()
    await rec.start()
    expect(FakeRecorder.all).toHaveLength(2)
    expect(FakeRecorder.all[0].state).toBe('inactive')
    expect(FakeRecorder.all[1].state).toBe('recording')
    expect(gum).toHaveBeenCalledTimes(1)
  })

  it('cancel during the microphone request ignores the stale start', async () => {
    let release: (s: FakeStream) => void = () => {}
    gum.mockImplementationOnce(() => new Promise((r) => { release = r }))
    const rec = new Recorder()
    const starting = rec.start()
    await vi.advanceTimersByTimeAsync(5)
    rec.cancel()
    release(new FakeStream())
    await starting
    expect(FakeRecorder.all).toHaveLength(0)
    expect(rec.recording).toBe(false)
    expect(sessionLog.at(-1)).toBe('ambient')
  })

  it('late events from a dropped recording are ignored', async () => {
    const rec = new Recorder()
    const onSpeechEnd = vi.fn()
    await rec.start({ onSpeechEnd })
    const old = FakeRecorder.all[0]
    const handler = old.ondataavailable
    await rec.start({ onSpeechEnd })
    handler?.({ data: new Blob(['late']) }) // would have landed in the new recording's chunks
    const p = rec.stop()
    await vi.advanceTimersByTimeAsync(20)
    const { blob } = await p
    expect(blob.size).toBe(1) // only the new recorder's own chunk
  })

  it('a recorder error mid-recording frees everything and calls back so the UI can recover', async () => {
    const rec = new Recorder()
    const onNoSpeech = vi.fn()
    await rec.start({ onNoSpeech })
    FakeRecorder.all[0].onerror?.()
    expect(onNoSpeech).toHaveBeenCalledTimes(1)
    expect(rec.recording).toBe(false)
    expect(sessionLog.at(-1)).toBe('ambient')
    await attempt(rec) // and the next attempt works
  })

  it('two microphone failures in a row rebuild the stream on the next try', async () => {
    gum.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }))
    gum.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }))
    const rec = new Recorder()
    await expect(rec.start()).rejects.toThrow()
    await expect(rec.start()).rejects.toThrow()
    expect(sessionLog.at(-1)).toBe('ambient') // never stuck in play-and-record
    await attempt(rec)
    expect(micStreamAlive()).toBe(true)
  })
})

describe('shared analysis context', () => {
  it('is a singleton, recreated after it is closed', () => {
    const a = getAnalysisContext()
    expect(getAnalysisContext()).toBe(a)
    closeAnalysisContext()
    expect(FakeContext.closed).toBe(1)
    const b = getAnalysisContext()
    expect(b).not.toBe(a)
    expect(FakeContext.created).toBe(2)
  })
})
