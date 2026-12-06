import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { matchSegments } from './speechMatch'
import { clearSpeechDenied, noteSpeechError, speechDenied } from './wordCheck'
import { resetPageLifecycle, simulatePageHide, simulatePageShow } from './pageLifecycle'
import {
  Capture, concurrentCaptureUnreliable, INTERRUPTED, liveRecognitionSessions, LISTEN_IDLE_MS, MAX_RECOGNITION_RESTARTS, RECOGNITION_GRACE_MS, TranscriptCollector, listenOnce, probeOnDeviceRecognition,
  resetOnDeviceProbe, setConcurrentCaptureUnreliable, startRecognition, type RecognitionLike, type RecognitionSession, type RecorderLike,
} from './voice'

type Alt = string
const res = (isFinal: boolean, ...alts: Alt[]) => ({ isFinal, length: alts.length, ...Object.fromEntries(alts.map((t, i) => [i, { transcript: t, confidence: 0.9 }])) }) as never

/** A fake browser SpeechRecognition that tests drive by hand. */
class FakeRec implements RecognitionLike {
  static instances: FakeRec[] = []
  static throwOnStart = false
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 1
  processLocally?: boolean
  phrases?: unknown
  onresult: RecognitionLike['onresult'] = null
  onerror: RecognitionLike['onerror'] = null
  onend: RecognitionLike['onend'] = null
  starts = 0
  stopped = false
  aborted = false
  /** When set, stop() ends the session after this many ms; null leaves it hanging. */
  endAfterStop: number | null = 20
  constructor() { FakeRec.instances.push(this) }
  start() {
    if (FakeRec.throwOnStart) throw new Error('InvalidStateError')
    this.starts++
  }
  stop() {
    this.stopped = true
    if (this.endAfterStop !== null) setTimeout(() => this.onend?.(), this.endAfterStop)
  }
  abort() {
    this.aborted = true
    this.onend?.()
  }
  say(...results: never[]) { this.onresult?.({ results }) }
  fail(error: string) { this.onerror?.({ error }) }
  end() { this.onend?.() }
}
const last = () => FakeRec.instances.at(-1)!
const start = (opts = {}) => startRecognition(opts, FakeRec)!

beforeEach(() => {
  vi.useFakeTimers()
  FakeRec.instances = []
  FakeRec.throwOnStart = false
  setConcurrentCaptureUnreliable(false)
  clearSpeechDenied()
  resetOnDeviceProbe()
  resetPageLifecycle()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TranscriptCollector', () => {
  it('replaces its session list on each report and keeps alternatives', () => {
    const c = new TranscriptCollector()
    c.ingest([res(false, '我')])
    c.ingest([res(true, '我今天', '我金天'), res(false, '去')])
    expect(c.segments()).toEqual([
      { alternatives: ['我今天', '我金天'], final: true },
      { alternatives: ['去'], final: false },
    ])
  })
  it('keeps earlier sessions after a restart', () => {
    const c = new TranscriptCollector()
    c.ingest([res(false, '你好')])
    c.restart()
    c.ingest([res(true, '嗎')])
    expect(c.segments().map((s) => s.alternatives[0])).toEqual(['你好', '嗎'])
    expect(c.hasText).toBe(true)
  })
  it('skips empty results and duplicate alternatives', () => {
    const c = new TranscriptCollector()
    c.ingest([res(true, ' '), res(true, '好', '好')])
    expect(c.segments()).toEqual([{ alternatives: ['好'], final: true }])
  })
})

describe('startRecognition', () => {
  it('asks for continuous, interim, several guesses in Taiwan Mandarin', () => {
    start()
    const r = last()
    expect([r.lang, r.continuous, r.interimResults, r.maxAlternatives, r.starts]).toEqual(['zh-TW', true, true, 5, 1])
  })

  it('returns null without a recogniser', () => {
    expect(startRecognition({}, undefined)).toBeNull()
  })

  it('does not throw when starting fails, and reports an error instead', () => {
    FakeRec.throwOnStart = true
    const onError = vi.fn()
    const s = start({ onError })
    expect(s.error).toBe('start-failed')
    expect(s.finished).toBe(true)
    expect(onError).toHaveBeenCalledWith('start-failed')
  })

  it('accumulates several final segments across the results list', async () => {
    const onUpdate = vi.fn()
    const s = start({ onUpdate })
    const r = last()
    r.say(res(true, '我今天下午'))
    r.say(res(true, '我今天下午'), res(true, '去學校', '去血校'))
    r.say(res(true, '我今天下午'), res(true, '去學校', '去血校'), res(true, '你呢'))
    expect(s.segments().map((x) => x.alternatives[0])).toEqual(['我今天下午', '去學校', '你呢'])
    expect(onUpdate).toHaveBeenCalledTimes(3)
    const done = s.stop()
    await vi.advanceTimersByTimeAsync(30)
    expect((await done).length).toBe(3)
    expect(matchSegments('我今天下午去學校，你呢', await done).pass).toBe(true)
  })

  it('shows interim text, then replaces it with the final text', () => {
    const s = start()
    const r = last()
    r.say(res(false, '你'))
    r.say(res(false, '你好'))
    expect(s.segments()).toEqual([{ alternatives: ['你好'], final: false }])
    r.say(res(true, '你好嗎', '你好馬'))
    expect(s.segments()).toEqual([{ alternatives: ['你好嗎', '你好馬'], final: true }])
  })

  it('keeps unfinished interim text when the learner stops', async () => {
    const s = start()
    last().say(res(true, '我喜歡'), res(false, '喝茶'))
    const p = s.stop()
    await vi.advanceTimersByTimeAsync(30)
    const segs = await p
    expect(segs.map((x) => x.alternatives[0])).toEqual(['我喜歡', '喝茶'])
    expect(matchSegments('我喜歡喝茶', segs).pass).toBe(true)
  })

  it('keeps what it heard when an error arrives mid-way, and stops restarting', () => {
    const onError = vi.fn()
    const s = start({ onError })
    const r = last()
    r.say(res(true, '我今天'))
    r.fail('network')
    r.end()
    expect(s.error).toBe('network')
    expect(onError).toHaveBeenCalledWith('network')
    expect(s.finished).toBe(true)
    expect(r.starts).toBe(1)
    expect(s.segments().map((x) => x.alternatives[0])).toEqual(['我今天'])
  })

  it('treats no-speech and aborted as normal', () => {
    const s = start()
    last().fail('no-speech')
    last().fail('aborted')
    expect(s.error).toBeNull()
  })

  it('reports a microphone that recognition cannot use', () => {
    const s = start()
    last().fail('audio-capture')
    expect(s.error).toBe('audio-capture')
  })

  it('restarts when Chrome ends the session before we asked it to, keeping earlier text', () => {
    const s = start()
    const r = last()
    r.say(res(true, '我今天'))
    r.end() // onend before we stopped
    expect(r.starts).toBe(2)
    expect(s.finished).toBe(false)
    r.say(res(true, '去學校')) // a fresh results list after the restart
    expect(s.segments().map((x) => x.alternatives[0])).toEqual(['我今天', '去學校'])
  })

  it('gives up restarting after a few quiet restarts', () => {
    const s = start()
    const r = last()
    for (let i = 0; i < MAX_RECOGNITION_RESTARTS + 1; i++) r.end()
    expect(r.starts).toBe(MAX_RECOGNITION_RESTARTS + 1)
    expect(s.finished).toBe(true)
  })

  it('stop() resolves when the engine ends, without waiting for the whole grace period', async () => {
    const s = start()
    last().say(res(true, '好'))
    let done = false
    void s.stop().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(25)
    expect(done).toBe(true)
    expect(last().stopped).toBe(true)
  })

  it('stop() aborts a hanging engine after the grace period', async () => {
    const s = start()
    const r = last()
    r.endAfterStop = null
    r.say(res(false, '你好'))
    let segs: unknown = null
    void s.stop().then((x) => { segs = x })
    await vi.advanceTimersByTimeAsync(RECOGNITION_GRACE_MS - 10)
    expect(segs).toBeNull()
    await vi.advanceTimersByTimeAsync(20)
    expect(r.aborted).toBe(true)
    expect(segs).toEqual([{ alternatives: ['你好'], final: false }])
  })

  it('abort() ends it at once', () => {
    const s = start()
    s.abort()
    expect(last().aborted).toBe(true)
    expect(s.finished).toBe(true)
  })
})

describe('contextual biasing (optional newer Chrome API)', () => {
  class Phrase {
    phrase: string
    boost?: number
    constructor(phrase: string, boost?: number) { this.phrase = phrase; this.boost = boost }
  }

  it('sets phrases only when the API exists and on-device recognition is ready', async () => {
    vi.stubGlobal('window', { SpeechRecognitionPhrase: Phrase })
    class WithPhrases extends FakeRec { phrases: unknown = [] }
    startRecognition({ phrases: ['你好'] }, WithPhrases)
    expect(FakeRec.instances.at(-1)!.processLocally).toBeUndefined() // not probed yet: online, unbiased

    resetOnDeviceProbe('available')
    startRecognition({ phrases: ['你好', '再見'] }, WithPhrases)
    const r = FakeRec.instances.at(-1)!
    expect(r.processLocally).toBe(true)
    expect((r.phrases as Phrase[]).map((p) => p.phrase)).toEqual(['你好', '再見'])
  })

  it('does nothing in browsers without it', () => {
    resetOnDeviceProbe('available')
    startRecognition({ phrases: ['你好'] }, FakeRec) // no window.SpeechRecognitionPhrase
    expect(last().processLocally).toBeUndefined()
    expect(last().phrases).toBeUndefined()
  })

  it('falls back to online recognition if the on-device model is missing', () => {
    vi.stubGlobal('window', { SpeechRecognitionPhrase: Phrase })
    class WithPhrases extends FakeRec { phrases: unknown = [] }
    resetOnDeviceProbe('available')
    const s = startRecognition({ phrases: ['你好'] }, WithPhrases)!
    const r = FakeRec.instances.at(-1)!
    r.fail('language-not-supported')
    expect(s.error).toBeNull()
    expect(r.processLocally).toBe(false)
    r.end()
    expect(r.starts).toBe(2)
  })

  it('probes availability once and tolerates a missing API', async () => {
    expect(await probeOnDeviceRecognition()).toBe(false)
    const available = vi.fn().mockResolvedValue('available')
    vi.stubGlobal('window', { webkitSpeechRecognition: Object.assign(class {}, { available }) })
    resetOnDeviceProbe()
    expect(await probeOnDeviceRecognition()).toBe(true)
    expect(await probeOnDeviceRecognition()).toBe(true)
    expect(available).toHaveBeenCalledTimes(1)
  })
})

describe('listenOnce', () => {
  it('ends after the speaker pauses and returns all segments', async () => {
    const job = listenOnce({}, FakeRec)
    const r = last()
    r.say(res(true, '我今天'))
    await vi.advanceTimersByTimeAsync(1000)
    r.say(res(true, '我今天'), res(true, '去學校'))
    await vi.advanceTimersByTimeAsync(LISTEN_IDLE_MS + 50)
    const { segments, error } = await job.result
    expect(error).toBeNull()
    expect(segments.map((s) => s.alternatives[0])).toEqual(['我今天', '去學校'])
  })

  it('reports an unusable recogniser', async () => {
    const job = listenOnce({}, FakeRec)
    last().fail('not-allowed')
    await vi.advanceTimersByTimeAsync(100)
    expect((await job.result).error).toBe('not-allowed')
  })

  it('reports no recogniser when the constructor throws on start', async () => {
    FakeRec.throwOnStart = true
    const job = listenOnce({}, FakeRec)
    await vi.advanceTimersByTimeAsync(10)
    expect((await job.result).error).toBe('start-failed')
  })
})

// ---------------------------------------------------------------------------------------------

class FakeRecorder implements RecorderLike {
  recording = false
  levelVerified = true
  callbacks: { onError?: () => void; onNoSpeech?: () => void } = {}
  started = 0
  cancelled = 0
  failStart: Error | null = null
  async start(cb: { onError?: () => void; onNoSpeech?: () => void } = {}) {
    if (this.failStart) throw this.failStart
    this.callbacks = cb
    this.started++
    this.recording = true
  }
  async stop() {
    this.recording = false
    return { blob: new Blob(['x']), url: 'blob:fake' }
  }
  cancel() { this.recording = false; this.cancelled++ }
}
const session = (rec = FakeRec): ((o: object) => RecognitionSession | null) => (o) => startRecognition(o, rec)

describe('Capture (one utterance, two checks)', () => {
  it('starts recording and recognition together and returns both', async () => {
    const recorder = new FakeRecorder()
    const cap = new Capture(recorder, session())
    await cap.start({}, { recognize: true })
    expect(recorder.started).toBe(1)
    expect(FakeRec.instances).toHaveLength(1)
    last().say(res(true, '你好嗎'))
    const done = cap.stop()
    await vi.advanceTimersByTimeAsync(30)
    const r = await done
    expect(r.url).toBe('blob:fake')
    expect(r.recognition).toBe('ok')
    expect(r.heard[0].alternatives[0]).toBe('你好嗎')
  })

  it('starts recognition before awaiting the recorder (same user gesture)', async () => {
    const order: string[] = []
    const recorder = new FakeRecorder()
    const origStart = recorder.start.bind(recorder)
    recorder.start = async () => { order.push('recorder'); await origStart() }
    const cap = new Capture(recorder, (o) => { order.push('recognition'); return startRecognition(o, FakeRec) })
    await cap.start({}, { recognize: true })
    expect(order).toEqual(['recognition', 'recorder'])
  })

  it('keeps the recording when recognition cannot use the microphone', async () => {
    const recorder = new FakeRecorder()
    const cap = new Capture(recorder, session())
    await cap.start({}, { recognize: true })
    last().fail('audio-capture')
    last().end()
    const r = await cap.stop()
    expect(r.recognition).toBe('failed')
    expect(r.error).toBe('audio-capture')
    expect(r.blob.size).toBeGreaterThan(0)
    expect(r.heard).toEqual([])
  })

  it('keeps the recording when recognition fails to start at all', async () => {
    FakeRec.throwOnStart = true
    const cap = new Capture(new FakeRecorder(), session())
    await cap.start({}, { recognize: true })
    const r = await cap.stop()
    expect(r.recognition).toBe('failed')
    expect(r.url).toBe('blob:fake')
  })

  it('records only when the browser has no recogniser', async () => {
    const cap = new Capture(new FakeRecorder(), () => null)
    await cap.start({}, { recognize: true })
    expect((await cap.stop()).recognition).toBe('unsupported')
    const cap2 = new Capture(new FakeRecorder(), session())
    await cap2.start({}, { recognize: false })
    expect(FakeRec.instances).toHaveLength(0)
    expect((await cap2.stop()).recognition).toBe('unsupported')
  })

  it('reports an engine that heard nothing as empty', async () => {
    const cap = new Capture(new FakeRecorder(), session())
    await cap.start({}, { recognize: true })
    const p = cap.stop()
    await vi.advanceTimersByTimeAsync(30)
    expect((await p).recognition).toBe('empty')
  })

  it('stops recognition and rethrows when the recording cannot start', async () => {
    const recorder = new FakeRecorder()
    recorder.failStart = new Error('NotAllowedError')
    const cap = new Capture(recorder, session())
    await expect(cap.start({}, { recognize: true })).rejects.toThrow('NotAllowedError')
    expect(last().aborted).toBe(true)
  })

  it('waits for the last words after the recording stops (grace period), not forever', async () => {
    const cap = new Capture(new FakeRecorder(), session())
    await cap.start({}, { recognize: true })
    last().endAfterStop = null
    last().say(res(false, '你好'))
    let r: unknown = null
    void cap.stop().then((x) => { r = x })
    await vi.advanceTimersByTimeAsync(RECOGNITION_GRACE_MS + 10)
    expect(r).not.toBeNull()
  })

  it('switches to record-then-check after recognition heard words while the recorder heard none', async () => {
    const recorder = new FakeRecorder()
    const cap = new Capture(recorder, session())
    await cap.start({}, { recognize: true })
    last().say(res(false, '你好')) // recognition has the microphone, the recording is silent
    cap.noSpeech()
    expect(recorder.cancelled).toBe(1)

    FakeRec.instances = []
    await cap.start({}, { recognize: true })
    expect(FakeRec.instances).toHaveLength(0) // not started: recording only
    const r = await cap.stop()
    expect(r.recognition).toBe('sequential')
  })

  it('does not switch when nobody spoke at all', async () => {
    const cap = new Capture(new FakeRecorder(), session())
    await cap.start({}, { recognize: true })
    cap.noSpeech()
    FakeRec.instances = []
    await cap.start({}, { recognize: true })
    expect(FakeRec.instances).toHaveLength(1)
  })

  it('cancel() stops everything', async () => {
    const recorder = new FakeRecorder()
    const cap = new Capture(recorder, session())
    await cap.start({}, { recognize: true })
    cap.cancel()
    expect(last().aborted).toBe(true)
    expect(recorder.cancelled).toBe(1)
  })
})

describe('after an app switch (owner, 2026-12, iPhone home-screen app)', () => {
  it('the page going to the background ends every recognition session (INTERRUPTED, then onEnd): none is left dangling', () => {
    const onError = vi.fn()
    const onEnd = vi.fn()
    const running = liveRecognitionSessions() // earlier tests may leave sessions open; the hide ends those too
    const s = start({ onError, onEnd, maxRestarts: 30 })
    expect(liveRecognitionSessions()).toBe(running + 1)
    simulatePageHide()
    expect(s.finished).toBe(true)
    expect(s.error).toBe(INTERRUPTED)
    expect(onError).toHaveBeenCalledWith(INTERRUPTED)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(last().aborted).toBe(true)
    expect(liveRecognitionSessions()).toBe(0)
    // Back in the app: the next session is a NEW recogniser object.
    simulatePageShow()
    const before = FakeRec.instances.length
    const s2 = start()
    expect(FakeRec.instances.length).toBe(before + 1)
    expect(s2.finished).toBe(false)
  })

  it('a "not allowed" error around the switch is an interruption, not a refusal: word checking is not switched off', () => {
    const s = start()
    simulatePageHide()
    simulatePageShow()
    const s2 = start()
    last().fail('not-allowed')
    expect(s2.error).toBe(INTERRUPTED)
    expect(s.error).toBe(INTERRUPTED)
    noteSpeechError('not-allowed') // what a screen would pass on
    expect(speechDenied()).toBeNull()
  })

  it('the same error long after any switch is still a refusal', () => {
    const s = start()
    last().fail('not-allowed')
    expect(s.error).toBe('not-allowed')
    noteSpeechError('not-allowed')
    expect(speechDenied()).toBe('not-allowed')
  })

  it('a recording that breaks (page hidden) ends recognition with it and the screen gets its callback', async () => {
    const recorder = new FakeRecorder()
    const cap = new Capture(recorder, session())
    const onNoSpeech = vi.fn()
    await cap.start({ onNoSpeech }, { recognize: true })
    last().say(res(true, '你好'))
    recorder.callbacks.onError?.()
    expect(onNoSpeech).toHaveBeenCalledTimes(1)
    expect(last().aborted).toBe(true)
    // The screen's no-speech handling then cannot blame the device for recording and listening at once.
    cap.noSpeech()
    expect(concurrentCaptureUnreliable()).toBe(false)
  })

  it('"no speech" from a meter that never measured anything (stale audio) does not switch word checking to the separate check', async () => {
    const recorder = new FakeRecorder()
    recorder.levelVerified = false
    const cap = new Capture(recorder, session())
    await cap.start({}, { recognize: true })
    last().say(res(true, '你好'))
    cap.noSpeech()
    expect(concurrentCaptureUnreliable()).toBe(false)
    // With a working meter the old rule stands: recognition heard words the recording did not, so they fought.
    const r2 = new FakeRecorder()
    const cap2 = new Capture(r2, session())
    await cap2.start({}, { recognize: true })
    last().say(res(true, '你好'))
    cap2.noSpeech()
    expect(concurrentCaptureUnreliable()).toBe(true)
  })
})
