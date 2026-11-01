import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acquireMic, idleMic, MIC_IDLE_MS, micAcquisitions, micErrorMessage, MicAborted, micStreamAlive, onMicNotice, releaseMic, resetMicState,
  shouldShowFirstNote, DENIED_NOTICE, type MicNotice,
} from './mic'

class FakeTrack {
  readyState: 'live' | 'ended' = 'live'
  enabled = true
  onended: (() => void) | null = null
  stopped = false
  stop() { this.stopped = true; this.readyState = 'ended' }
}
class FakeStream {
  tracks = [new FakeTrack()]
  getAudioTracks() { return this.tracks }
  getTracks() { return this.tracks }
}

let streams: FakeStream[]
let gum: ReturnType<typeof vi.fn>
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'

function setup(opts: { ua?: string; permission?: string; reject?: unknown; delay?: number } = {}) {
  streams = []
  gum = vi.fn(async () => {
    if (opts.delay) await new Promise((r) => setTimeout(r, opts.delay))
    if (opts.reject) throw opts.reject
    const s = new FakeStream()
    streams.push(s)
    return s
  })
  vi.stubGlobal('navigator', {
    userAgent: opts.ua ?? 'Chrome', platform: '', maxTouchPoints: 0,
    mediaDevices: { getUserMedia: gum },
    permissions: opts.permission ? { query: async () => ({ state: opts.permission }) } : undefined,
  })
}

beforeEach(() => { vi.useFakeTimers(); resetMicState() })
afterEach(() => { resetMicState(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('shared microphone stream', () => {
  it('reuses one stream across attempts: getUserMedia is called once', async () => {
    setup()
    const a = await acquireMic()
    idleMic()
    const b = await acquireMic()
    idleMic()
    const c = await acquireMic()
    expect(a).toBe(b)
    expect(b).toBe(c)
    expect(gum).toHaveBeenCalledTimes(1)
    expect(micAcquisitions()).toBe(1)
  })

  it('concurrent callers share one request', async () => {
    setup({ delay: 20 })
    const p = [acquireMic(), acquireMic(), acquireMic()]
    await vi.advanceTimersByTimeAsync(30)
    const [a, b, c] = await Promise.all(p)
    expect(a).toBe(b)
    expect(b).toBe(c)
    expect(gum).toHaveBeenCalledTimes(1)
  })

  it('mutes the tracks between attempts and releases them after the idle time', async () => {
    setup()
    const s = (await acquireMic()) as unknown as FakeStream
    idleMic()
    expect(s.tracks[0].enabled).toBe(false)
    expect(micStreamAlive()).toBe(true)
    await vi.advanceTimersByTimeAsync(MIC_IDLE_MS - 1000)
    expect(s.tracks[0].stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(1100)
    expect(s.tracks[0].stopped).toBe(true)
    expect(micStreamAlive()).toBe(false)
    // enabling again later asks again
    await acquireMic()
    expect(gum).toHaveBeenCalledTimes(2)
  })

  it('acquiring again cancels the pending idle release and re-enables the tracks', async () => {
    setup()
    const s = (await acquireMic()) as unknown as FakeStream
    idleMic()
    await vi.advanceTimersByTimeAsync(MIC_IDLE_MS - 1000)
    await acquireMic()
    expect(s.tracks[0].enabled).toBe(true)
    await vi.advanceTimersByTimeAsync(MIC_IDLE_MS * 2)
    expect(s.tracks[0].stopped).toBe(false)
  })

  it('a shorter idle (leaving a speaking screen) releases sooner', async () => {
    setup()
    const s = (await acquireMic()) as unknown as FakeStream
    idleMic(5000)
    await vi.advanceTimersByTimeAsync(5100)
    expect(s.tracks[0].stopped).toBe(true)
  })

  it('releaseMic stops every track (page hidden / pagehide)', async () => {
    setup()
    const s = (await acquireMic()) as unknown as FakeStream
    releaseMic()
    expect(s.tracks.every((t) => t.stopped)).toBe(true)
    expect(micStreamAlive()).toBe(false)
  })

  it('a request still in flight when released is stopped and reported as aborted', async () => {
    setup({ delay: 50 })
    const p = acquireMic()
    const settled = p.then(() => 'ok', (e) => e)
    await vi.advanceTimersByTimeAsync(10)
    releaseMic()
    await vi.advanceTimersByTimeAsync(100)
    expect(await settled).toBeInstanceOf(MicAborted)
    expect(streams[0].tracks[0].stopped).toBe(true)
    expect(micStreamAlive()).toBe(false)
  })

  it('a stream the system ended (call, another app) is replaced on the next attempt', async () => {
    setup()
    const first = (await acquireMic()) as unknown as FakeStream
    first.tracks[0].readyState = 'ended'
    first.tracks[0].onended?.()
    const second = await acquireMic()
    expect(second).not.toBe(first)
    expect(gum).toHaveBeenCalledTimes(2)
  })

  it('denied permission: emits a Settings hint and rethrows; message helper maps it', async () => {
    const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    setup({ reject: denied })
    const seen: MicNotice[] = []
    const off = onMicNotice((n) => seen.push(n))
    await expect(acquireMic()).rejects.toBe(denied)
    off()
    expect(seen.map((n) => n.kind)).toContain('denied')
    expect(micErrorMessage(denied, 'x')).toBe(DENIED_NOTICE)
    expect(micErrorMessage(new Error('boom'), 'fallback')).toBe('fallback')
  })

  it('shows the once-per-launch iPhone note exactly once', async () => {
    setup({ ua: IPHONE })
    const seen: MicNotice[] = []
    const off = onMicNotice((n) => seen.push(n))
    await acquireMic()
    releaseMic()
    await acquireMic()
    off()
    expect(seen.filter((n) => n.kind === 'first')).toHaveLength(1)
  })

  it('shows no note off iPhone, or when the Permissions API says granted', async () => {
    const seen: MicNotice[] = []
    const off = onMicNotice((n) => seen.push(n))
    setup()
    await acquireMic()
    releaseMic(); resetMicState()
    setup({ ua: IPHONE, permission: 'granted' })
    await acquireMic()
    off()
    expect(seen).toEqual([])
  })
})

describe('shouldShowFirstNote', () => {
  const base = { ios: true, alreadyShown: false, permission: 'unknown' as const, haveStream: false }
  it('matrix', () => {
    expect(shouldShowFirstNote(base)).toBe(true)
    expect(shouldShowFirstNote({ ...base, permission: 'prompt' })).toBe(true)
    expect(shouldShowFirstNote({ ...base, permission: 'granted' })).toBe(false)
    expect(shouldShowFirstNote({ ...base, permission: 'denied' })).toBe(false)
    expect(shouldShowFirstNote({ ...base, ios: false })).toBe(false)
    expect(shouldShowFirstNote({ ...base, alreadyShown: true })).toBe(false)
    expect(shouldShowFirstNote({ ...base, haveStream: true })).toBe(false)
  })
})
