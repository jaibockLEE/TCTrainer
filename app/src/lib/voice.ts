// Microphone recording and (where the browser offers it) speech recognition.
// One utterance feeds both: Capture records (for the tone analysis) and listens (for the characters) at once.
import { renewAnalysisContext, resumeAnalysisContext, suspendAnalysisContext, tryResume } from './audioContext'
import { beginRecordingSession } from './audioSession'
import { acquireMic, idleMic, MIC_LEAVE_MS, micFailures, MicAborted, resetMic } from './mic'
import { LevelWatchdog } from './micHealth'
import { noteForeground, onPageHide, recentlyInterrupted } from './pageLifecycle'
import { getSettings, subscribeSettings } from './settings'
import type { HeardSegment } from './speechMatch'
import { noteSpeechError, shouldRecognize, speechDenied } from './wordCheck'

/** How long (ms) of quiet after speaking ends the recording. Long enough for the gap in 什麼 or 謝謝 and for the pause between clauses of a sentence. */
export const END_SILENCE_MS = 1000
/** Give up if no voice is heard for this long. */
export const NO_SPEECH_MS = 5000
/** Never record longer than this. */
export const MAX_RECORDING_MS = 15000

export type VoiceEvent = 'waiting' | 'speaking' | 'done' | 'no-speech'

/**
 * Decides when someone has started and finished speaking, from the
 * microphone's loudness (RMS) sampled every few tens of milliseconds.
 * Speech is anything clearly louder than the quietest level heard so far.
 */
export class VoiceActivity {
  private floor = Infinity
  private loudFrames = 0
  private speaking = false
  private quietSince: number | null = null

  private threshold() {
    return Math.max(0.012, this.floor * 3)
  }

  update(rms: number, elapsedMs: number): VoiceEvent {
    // Background level. Start by assuming a quiet room (so someone who speaks
    // the moment recording starts is still heard), drop quickly to quieter
    // levels, and rise slowly only during non-speech (for noisy rooms).
    if (this.floor === Infinity) this.floor = Math.min(rms, 0.01)
    else if (rms < this.floor) this.floor = rms
    else if (rms < this.threshold()) this.floor += (rms - this.floor) * 0.05
    const threshold = this.threshold()
    if (rms > threshold) {
      this.loudFrames++
      this.quietSince = null
      if (this.loudFrames >= 3) this.speaking = true // ~0.1 s of voice, so a click doesn't count
    } else {
      this.loudFrames = 0
      if (this.speaking) {
        this.quietSince ??= elapsedMs
        if (elapsedMs - this.quietSince >= END_SILENCE_MS) return 'done'
      }
    }
    if (elapsedMs >= MAX_RECORDING_MS) return this.speaking ? 'done' : 'no-speech'
    if (!this.speaking && elapsedMs >= NO_SPEECH_MS) return 'no-speech'
    return this.speaking ? 'speaking' : 'waiting'
  }
}

export interface RecordingCallbacks {
  /** Microphone level, 0–1, for a meter. */
  onLevel?: (level: number) => void
  /** The speaker finished (or the time limit was reached). */
  onSpeechEnd?: () => void
  /** Nothing was heard. */
  onNoSpeech?: () => void
  /** The recorder failed after it started (the microphone was taken away, the encoder died). Falls back to onNoSpeech. */
  onError?: () => void
}

/** How long stop() waits for MediaRecorder's final 'stop' event before using what it has. */
export const RECORDER_STOP_TIMEOUT_MS = 3000

/** How long a muted microphone track (iOS: another app took the microphone) may stay muted mid-recording. */
export const TRACK_MUTE_MS = 1500

/** Every Recorder that is recording now, so going to the background can stop them all (lib/pageLifecycle.ts). */
const activeRecorders = new Set<Recorder>()
onPageHide(() => { for (const r of [...activeRecorders]) r.interrupt() })

/**
 * Records one clip at a time from the shared microphone stream (lib/mic.ts) and watches its loudness
 * on the shared analysis AudioContext (lib/audioContext.ts). Safe to start twice (the second call
 * joins the first), to start while recording (the old recording is dropped first), and to cancel at
 * any moment: every callback is tied to a token, so late events from a dropped recording are ignored.
 *
 * Recovery (owner, 2026-12, iPhone after an app switch): the page going to the background ends a recording (onError);
 * the analysis context is renewed when stale or stuck (lib/audioContext.ts); a level that reads exactly 0 on a live track
 * rebuilds the meter (lib/micHealth.ts); a microphone track that ends or stays muted before any speech is re-acquired
 * once, otherwise the recording ends with onError so the screen can recover.
 */
export class Recorder {
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private timer: ReturnType<typeof setInterval> | undefined
  private nodes: AudioNode[] = []
  private token = 0
  private starting: Promise<void> | null = null
  private endSession: (() => void) | null = null
  private lastUrl: string | null = null
  private callbacks: RecordingCallbacks = {}
  private cleanups: (() => void)[] = []
  /** The current recording already re-acquired the microphone once. */
  private recovered = false
  /** The voice detector heard speech in the current recording. */
  private spoke = false
  /** Counts cancel() calls (a recovery in flight must not call back after one). */
  private cancels = 0
  /** Whether a "no speech" from the current/last recording can be trusted (the level meter was working). */
  private verified = true

  start(callbacks: RecordingCallbacks = {}): Promise<void> {
    if (this.starting) return this.starting
    const p = this.doStart(callbacks, false).finally(() => { if (this.starting === p) this.starting = null })
    this.starting = p
    return p
  }

  private async doStart(callbacks: RecordingCallbacks, recovering: boolean): Promise<void> {
    noteForeground()
    this.drop()
    if (this.lastUrl) { URL.revokeObjectURL(this.lastUrl); this.lastUrl = null }
    const my = ++this.token
    this.recovered = recovering
    this.callbacks = callbacks
    this.verified = true
    this.spoke = false
    const endSession = beginRecordingSession()
    this.endSession = endSession
    const giveUp = () => {
      if (this.endSession === endSession) this.endSession = null
      endSession()
      idleMic()
    }
    let stream: MediaStream
    try {
      stream = await acquireMic()
    } catch (e) {
      giveUp()
      if (e instanceof MicAborted || my !== this.token) return
      // Twice in a row: rebuild everything on the next try.
      if (micFailures() >= 2) resetMic()
      throw e
    }
    if (my !== this.token) { giveUp(); return }
    let rec: MediaRecorder
    try {
      this.chunks = []
      rec = new MediaRecorder(stream)
      rec.ondataavailable = (e) => { if (my === this.token && e.data.size) this.chunks.push(e.data) }
      rec.onerror = () => { if (my === this.token) this.failed() }
      rec.start()
    } catch (e) {
      giveUp()
      throw e
    }
    this.recorder = rec
    activeRecorders.add(this)
    this.watchTrack(stream, my)
    void this.listen(stream, my, callbacks)
  }

  /** The recorder broke mid-recording: free everything and let the screen recover. */
  private failed() {
    const { onError, onNoSpeech } = this.callbacks
    this.drop()
    idleMic()
    if (onError) onError(); else onNoSpeech?.()
  }

  /** The page went to the background: end the recording now (the microphone is released anyway); the screen recovers. */
  interrupt(): void {
    if (this.recorder) this.failed()
  }

  /**
   * The microphone track ended (or stayed muted) under us. Before any speech: get a fresh microphone once and carry on.
   * Otherwise, or a second time: end with onError.
   */
  private lostTrack(my: number) {
    if (my !== this.token || !this.recorder) return
    if (this.recovered || this.spoke) { this.failed(); return }
    const callbacks = this.callbacks
    const gen = this.cancels
    resetMic()
    const p = this.doStart(callbacks, true).catch(() => {}).finally(() => {
      if (this.starting === p) this.starting = null
      // Could not get the microphone back (and nobody cancelled meanwhile): end so the screen can recover.
      if (!this.recorder && gen === this.cancels) { idleMic(); if (callbacks.onError) callbacks.onError(); else callbacks.onNoSpeech?.() }
    })
    this.starting = p
  }

  /** Listens for the track ending or being muted by the system while this recording runs. */
  private watchTrack(stream: MediaStream, my: number) {
    const track = stream.getAudioTracks()[0] as MediaStreamTrack | undefined
    if (!track || typeof track.addEventListener !== 'function') return
    let muteTimer: ReturnType<typeof setTimeout> | undefined
    const onEnded = () => this.lostTrack(my)
    const onMute = () => { clearTimeout(muteTimer); muteTimer = setTimeout(() => { if (track.muted) this.lostTrack(my) }, TRACK_MUTE_MS) }
    const onUnmute = () => clearTimeout(muteTimer)
    track.addEventListener('ended', onEnded)
    track.addEventListener('mute', onMute)
    track.addEventListener('unmute', onUnmute)
    this.cleanups.push(() => {
      clearTimeout(muteTimer)
      track.removeEventListener('ended', onEnded)
      track.removeEventListener('mute', onMute)
      track.removeEventListener('unmute', onUnmute)
    })
  }

  /** Watches the microphone level to stop automatically when the speaker finishes. */
  private async listen(stream: MediaStream, my: number, { onLevel, onSpeechEnd, onNoSpeech }: RecordingCallbacks) {
    try {
      let ctx = await resumeAnalysisContext()
      if (!ctx || my !== this.token) return
      let analyser: AnalyserNode | null = null
      const attach = (c: AudioContext) => {
        for (const n of this.nodes) { try { n.disconnect() } catch { /* ignore */ } }
        const a = c.createAnalyser()
        a.fftSize = 1024
        const source = c.createMediaStreamSource(stream)
        source.connect(a)
        this.nodes = [source, a]
        analyser = a
      }
      // iOS interrupts a running context (a call, Siri): ask it to run again at once; the watchdog replaces it if it won't.
      const watchState = (c: AudioContext) => {
        if (typeof c.addEventListener !== 'function') return
        const onState = () => {
          const s = c.state as string
          if (my === this.token && ctx === c && (s === 'suspended' || s === 'interrupted')) void tryResume(c)
        }
        c.addEventListener('statechange', onState)
        this.cleanups.push(() => { try { c.removeEventListener('statechange', onState) } catch { /* ignore */ } })
      }
      attach(ctx)
      watchState(ctx)
      const samples = new Float32Array(1024)
      const vad = new VoiceActivity()
      const watchdog = new LevelWatchdog()
      const track = stream.getAudioTracks()[0] as MediaStreamTrack | undefined
      const started = performance.now()
      this.timer = setInterval(() => {
        if (my !== this.token || !analyser || !ctx) return
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
        const rms = Math.sqrt(sum / samples.length)
        const elapsed = performance.now() - started
        const action = watchdog.update({
          rms, elapsedMs: elapsed, running: (ctx.state as string) === 'running',
          trackLive: !track || (track.readyState === 'live' && track.enabled !== false && track.muted !== true),
        })
        if (action === 'rebuild-nodes') attach(ctx)
        else if (action === 'new-context') {
          const fresh = renewAnalysisContext()
          if (fresh) { ctx = fresh; attach(fresh); watchState(fresh); void tryResume(fresh) }
        }
        this.verified = watchdog.verified
        onLevel?.(Math.min(1, rms / 0.15))
        const event = vad.update(rms, elapsed)
        if (event === 'speaking') this.spoke = true
        if (event === 'done') { this.stopListening(); onSpeechEnd?.() }
        else if (event === 'no-speech') { this.stopListening(); onNoSpeech?.() }
      }, 30)
    } catch {
      // No Web Audio: recording still works, it just won't stop by itself.
    }
  }

  /** Whether the last "no speech" can be trusted: the level meter measured a real signal (or every rebuild was tried). */
  get levelVerified(): boolean {
    return this.verified
  }

  private stopListening() {
    clearInterval(this.timer)
    this.timer = undefined
    for (const c of this.cleanups.splice(0)) c()
    for (const n of this.nodes) { try { n.disconnect() } catch { /* ignore */ } }
    this.nodes = []
    suspendAnalysisContext()
  }

  /** Detaches and stops the current recording without keeping anything. Keeps the microphone stream. */
  private drop() {
    this.token++
    this.stopListening()
    activeRecorders.delete(this)
    const rec = this.recorder
    this.recorder = null
    if (rec) {
      rec.ondataavailable = null
      rec.onerror = null
      rec.onstop = null
      try { if (rec.state !== 'inactive') rec.stop() } catch { /* ignore */ }
    }
    this.chunks = []
    const end = this.endSession
    this.endSession = null
    end?.()
  }

  get recording(): boolean {
    return this.recorder !== null
  }

  /** Stops recording and returns the clip and a playable URL for it (the Recorder revokes it when the next recording starts). */
  stop(): Promise<{ blob: Blob; url: string }> {
    const rec = this.recorder
    if (!rec) return Promise.reject(new Error('Not recording'))
    const my = this.token
    this.stopListening()
    activeRecorders.delete(this)
    this.recorder = null
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timeout)
        rec.ondataavailable = null
        rec.onstop = null
        rec.onerror = null
        const blob = new Blob(this.chunks, { type: rec.mimeType })
        this.chunks = []
        const url = URL.createObjectURL(blob)
        if (my === this.token) {
          this.lastUrl = url
          const end = this.endSession
          this.endSession = null
          end?.()
          idleMic()
        }
        resolve({ blob, url })
      }
      const timeout = setTimeout(finish, RECORDER_STOP_TIMEOUT_MS)
      rec.onstop = finish
      try {
        if (rec.state === 'inactive') finish(); else rec.stop()
      } catch { finish() }
    })
  }

  cancel() {
    this.cancels++
    this.drop()
    idleMic()
  }
}

/** Leaving a speaking screen: shorten the microphone's lifetime (a following speaking step still reuses it). */
export function leaveSpeaking() {
  idleMic(MIC_LEAVE_MS)
}

export const canRecord = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window


// ---------------------------------------------------------------------------------------------
// Speech recognition (Web Speech API). Online in most browsers; not in Firefox or iPhone home-screen apps.

interface AlternativeLike { transcript: string; confidence?: number }
interface ResultLike { readonly isFinal: boolean; readonly length: number; readonly [i: number]: AlternativeLike }
interface RecognitionEventLike { results: ArrayLike<ResultLike> }

export interface RecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  /** Newer Chrome: on-device recognition. Needed for `phrases`. */
  processLocally?: boolean
  /** Newer Chrome: contextual biasing. */
  phrases?: unknown
  onresult: ((e: RecognitionEventLike) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

export type RecognitionCtor = new () => RecognitionLike
type PhraseCtor = new (phrase: string, boost?: number) => unknown
type SpeechWindow = { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor; SpeechRecognitionPhrase?: PhraseCtor }

const speechWindow = (): SpeechWindow | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as SpeechWindow))
function recognitionCtor(): RecognitionCtor | undefined {
  const w = speechWindow()
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition
}

/** Whether the browser has a speech recogniser at all (not Firefox; often not an iPhone home-screen app). */
export const recognitionSupported = (): boolean => !!recognitionCtor()

/**
 * Whether spoken words should be checked: the browser can AND the learner allows it. Off means
 * "tones only" (the recording is still analysed). iPhone plays a system dictation sound whenever
 * recognition starts, so the setting defaults to off in a home-screen app (see lib/platform.ts).
 */
export function recognitionEnabled(supported: boolean = recognitionSupported(), setting: boolean = getSettings().voiceWordCheck): boolean {
  return supported && setting
}

/**
 * `recognitionEnabled()` as a constant-looking export for existing consumers (SpeakLine, Speak). It is
 * an ES live binding kept current when the setting changes, so every render reads the latest value.
 */
export let canRecognize = recognitionEnabled()
subscribeSettings(() => { canRecognize = recognitionEnabled() })

/** Errors after which trying again in this session cannot work. */
const FATAL_ERRORS = new Set(['audio-capture', 'not-allowed', 'service-not-allowed', 'network', 'language-not-supported', 'bad-grammar'])
/** Errors that mean "the microphone was not available to recognition" (another user of it, or permission). */
const MIC_ERRORS = new Set(['audio-capture', 'not-allowed', 'service-not-allowed'])

/** Extra time (ms) after the recording stops for the engine to finalise the last words. */
export const RECOGNITION_GRACE_MS = 1500
/** Restarts of a recogniser that Chrome ended on its own (quiet spells, network hiccups) while we are still listening. */
export const MAX_RECOGNITION_RESTARTS = 4

/** Collects results across a recognition session, and across restarts of it. */
export class TranscriptCollector {
  private earlier: HeardSegment[] = []
  private current: HeardSegment[] = []

  /** `results` is the engine's full list so far for this session (it replaces the previous list). */
  ingest(results: ArrayLike<ResultLike>): void {
    const next: HeardSegment[] = []
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      const alternatives: string[] = []
      for (let k = 0; k < r.length; k++) {
        const t = r[k]?.transcript?.trim()
        if (t && !alternatives.includes(t)) alternatives.push(t)
      }
      if (alternatives.length) next.push({ alternatives, final: r.isFinal })
    }
    this.current = next
  }

  /** The engine ended and was started again: keep what it had (unfinished text counts as heard). */
  restart(): void {
    this.earlier.push(...this.current.map((s) => ({ ...s, final: true })))
    this.current = []
  }

  segments(): HeardSegment[] {
    return [...this.earlier, ...this.current]
  }

  get hasText(): boolean {
    return this.earlier.length + this.current.length > 0
  }
}

export interface RecognitionOptions {
  lang?: string
  /** Words to favour, where the browser supports biasing (a newer Chrome feature). Never required. */
  phrases?: readonly string[]
  /** Called with everything heard so far each time the engine reports. */
  onUpdate?: (segments: HeardSegment[]) => void
  /** Called once for an error after which recognition cannot continue. */
  onError?: (code: string) => void
  /**
   * How often an engine that ended by itself is started again (default MAX_RECOGNITION_RESTARTS). The "Say it in Chinese"
   * round keeps ONE session for all its cards (on iPhone every start plays the system dictation sound), so it allows more.
   */
  maxRestarts?: number
  /** Called once when the session is over (stopped, aborted, failed, or the engine ended for good). */
  onEnd?: () => void
}

export interface RecognitionSession {
  segments(): HeardSegment[]
  /** Set when recognition failed for good ('audio-capture', 'not-allowed', 'network', ...). */
  readonly error: string | null
  readonly finished: boolean
  /** Asks the engine to finish what it has heard, waits up to `graceMs` for the last words, and returns everything. */
  stop(graceMs?: number): Promise<HeardSegment[]>
  abort(): void
}

/** Whether the browser has the zh-TW model on this device (so it can run offline and take phrase hints), once probed. */
let onDevice: 'unknown' | 'available' | 'no' = 'unknown'

/**
 * Asks (once) whether on-device recognition is installed. Call it early, e.g. when the
 * exercise appears; later sessions then bias toward the line using the browser's phrase list.
 */
export async function probeOnDeviceRecognition(lang = 'zh-TW'): Promise<boolean> {
  if (onDevice !== 'unknown') return onDevice === 'available'
  try {
    const Ctor = recognitionCtor() as unknown as { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> } | undefined
    const status = await Ctor?.available?.({ langs: [lang], processLocally: true })
    onDevice = status === 'available' ? 'available' : 'no'
  } catch {
    onDevice = 'no'
  }
  return onDevice === 'available'
}

/** Test hook. */
export function resetOnDeviceProbe(value: 'unknown' | 'available' | 'no' = 'unknown') { onDevice = value }

/** Gives the engine the target words, only where the browser has the (newer, optional) API for it. */
function applyBias(rec: RecognitionLike, phrases: readonly string[] | undefined, Phrase: PhraseCtor | undefined): boolean {
  if (!phrases?.length || !Phrase || !('phrases' in rec) || onDevice !== 'available') return false
  try {
    rec.processLocally = true
    rec.phrases = phrases.map((p) => new Phrase(p, 5))
    return true
  } catch {
    return false
  }
}

/** The error a session ends with when the page went to the background (not a refusal: never remembered as one). */
export const INTERRUPTED = 'interrupted'

/** Every recognition session still running, so going to the background can end them all (lib/pageLifecycle.ts). */
const liveSessions = new Set<{ interrupt(): void }>()
onPageHide(() => { for (const s of [...liveSessions]) s.interrupt() })
/** How many recognition sessions are running (tests and e2e). */
export const liveRecognitionSessions = (): number => liveSessions.size

/**
 * Starts listening (continuous, interim results, several guesses per stretch of speech). Returns
 * null where the browser has no recogniser. Never throws: a failure shows up as `error`.
 * An engine that ends by itself (Chrome does after a quiet spell) is restarted while we are
 * still listening, and what it had heard before is kept. Every session makes a NEW recogniser object (one used before
 * an app switch can stay silent for good on iPhone, so none outlives the page going to the background).
 * The page going to the background ends the session (error INTERRUPTED, then onEnd); an error that
 * arrives around an app switch is reported as INTERRUPTED too, never as "not allowed".
 */
export function startRecognition(opts: RecognitionOptions = {}, Ctor: RecognitionCtor | undefined = recognitionCtor()): RecognitionSession | null {
  if (!Ctor) return null
  noteForeground()
  const collector = new TranscriptCollector()
  let error: string | null = null
  let stopping = false
  let finished = false
  let restarts = 0
  let local = false
  let waiter: (() => void) | null = null
  let rec: RecognitionLike | null = null
  const handle = { interrupt: () => { if (finished) return; fail(INTERRUPTED); abort() } }

  const fail = (code: string) => {
    if (error) return
    error = code
    opts.onError?.(code)
  }
  const finish = () => {
    if (finished) return
    finished = true
    liveSessions.delete(handle)
    waiter?.()
    opts.onEnd?.()
  }
  const detach = (r: RecognitionLike | null) => {
    if (!r) return
    r.onresult = null
    r.onerror = null
    r.onend = null
  }
  const abort = () => {
    stopping = true
    const r = rec
    try { r?.abort() } catch { /* ignore */ }
    detach(r)
    finish()
  }

  /** The recogniser object with our handlers, started. Throws if the browser refuses to make or start one. */
  const spawn = () => {
    const r = new Ctor()
    r.lang = opts.lang ?? 'zh-TW'
    r.continuous = true
    r.interimResults = true
    // Several guesses per stretch: one may have the Chinese where another has Latin letters ("Zero" for 雞肉).
    r.maxAlternatives = 5
    local = applyBias(r, opts.phrases, speechWindow()?.SpeechRecognitionPhrase)
    r.onresult = (e) => {
      if (finished || rec !== r) return // a late result from a session that was already stopped or aborted
      collector.ingest(e.results)
      opts.onUpdate?.(collector.segments())
    }
    r.onerror = (e) => {
      if (finished || rec !== r) return
      if (e.error === 'language-not-supported' && local && !stopping) {
        // No on-device model after all: carry on online without biasing (onend restarts it).
        onDevice = 'no'
        local = false
        r.processLocally = false
        return
      }
      // iOS reports 'audio-capture' / 'not-allowed' when an app switch takes the microphone away: not a refusal.
      if (FATAL_ERRORS.has(e.error) && recentlyInterrupted()) { fail(INTERRUPTED); return }
      if (FATAL_ERRORS.has(e.error)) fail(e.error)
      // 'no-speech' and 'aborted' are normal; onend follows.
    }
    r.onend = () => {
      if (finished || rec !== r) return
      if (stopping || error || restarts >= (opts.maxRestarts ?? MAX_RECOGNITION_RESTARTS)) { finish(); return }
      restarts++
      collector.restart()
      try { r.start() } catch { finish() }
    }
    rec = r
    r.start()
  }

  try {
    spawn()
    if (!finished) liveSessions.add(handle)
  } catch {
    fail('start-failed')
    finished = true
  }

  return {
    segments: () => collector.segments(),
    get error() { return error },
    get finished() { return finished },
    stop(graceMs = RECOGNITION_GRACE_MS) {
      if (finished) return Promise.resolve(collector.segments())
      stopping = true
      return new Promise<HeardSegment[]>((resolve) => {
        const timer = setTimeout(() => { try { rec?.abort() } catch { /* ignore */ } finish() }, graceMs)
        waiter = () => { clearTimeout(timer); resolve(collector.segments()) }
        try { rec?.stop() } catch { try { rec?.abort() } catch { /* ignore */ } finish() }
      })
    },
    abort,
  }
}

export interface ListenResult {
  segments: HeardSegment[]
  /** Set when recognition could not run at all. */
  error: string | null
}

/** Quiet time after the last words, or without any words, that ends a stand-alone listen. */
export const LISTEN_IDLE_MS = 1800
export const LISTEN_NO_SPEECH_MS = 6000
export const LISTEN_MAX_MS = 20000

/**
 * Stand-alone listening (for when recording and listening at once is not possible): listens
 * until the speaker pauses for a moment, then returns everything heard.
 */
export function listenOnce(opts: RecognitionOptions = {}, Ctor?: RecognitionCtor): { result: Promise<ListenResult>; cancel: () => void; stop: () => void } {
  let idle: ReturnType<typeof setTimeout> | undefined
  let cap: ReturnType<typeof setTimeout> | undefined
  let session: RecognitionSession | null = null
  let failure: string | null = null
  let ended = false
  let end: () => void = () => {}
  const endSession = beginRecordingSession()
  const result = new Promise<ListenResult>((resolve) => {
    end = () => {
      if (ended) return
      ended = true
      clearTimeout(idle)
      clearTimeout(cap)
      const s = session
      void (s ? s.stop() : Promise.resolve([] as HeardSegment[])).then((segments) => {
        endSession()
        noteSpeechError(s?.error ?? failure)
        resolve({ segments, error: s?.error ?? failure ?? (s ? null : 'unsupported') })
      })
    }
    const arm = (ms: number) => { clearTimeout(idle); idle = setTimeout(end, ms) }
    session = startRecognition({
      ...opts,
      onUpdate: (segs) => { opts.onUpdate?.(segs); arm(LISTEN_IDLE_MS) },
      onError: (code) => { failure = code; opts.onError?.(code); end() },
    }, Ctor ?? recognitionCtor())
    cap = setTimeout(end, LISTEN_MAX_MS)
    if (!session || session.finished) end()
    else arm(LISTEN_NO_SPEECH_MS)
  })
  return { result, cancel: () => { ended = true; clearTimeout(idle); clearTimeout(cap); session?.abort(); endSession() }, stop: () => end() }
}

// ---------------------------------------------------------------------------------------------
// One utterance, two analyses

export interface RecorderLike {
  start(callbacks?: RecordingCallbacks): Promise<void>
  stop(): Promise<{ blob: Blob; url: string }>
  cancel(): void
  readonly recording: boolean
  /** False when the level meter never measured a real signal (a stale audio context): its "no speech" proves nothing. */
  readonly levelVerified?: boolean
}

/**
 * 'ok': words were heard. 'empty': recognition ran but heard nothing. 'failed': it hit an error
 * (usually the microphone was not shared with it). 'unsupported': no recogniser in this browser.
 * 'sequential': recording and listening together did not work earlier on this device, so the
 * learner is offered the separate check instead.
 */
export type RecognitionOutcome = 'ok' | 'empty' | 'failed' | 'unsupported' | 'sequential'

export interface CaptureResult {
  blob: Blob
  url: string
  heard: HeardSegment[]
  recognition: RecognitionOutcome
  error: string | null
}

/**
 * Some phones (Android Chrome, older iOS Safari) give the microphone to recognition and leave
 * the recording silent. After seeing that once, later attempts record only.
 */
let concurrentUnreliable = false
export const concurrentCaptureUnreliable = () => concurrentUnreliable
export function setConcurrentCaptureUnreliable(v: boolean) { concurrentUnreliable = v }

/** Records and recognises the same utterance. A recognition failure never breaks the recording. */
export class Capture {
  private session: RecognitionSession | null = null
  private skipped: RecognitionOutcome = 'unsupported'

  private readonly recorder: RecorderLike
  private readonly makeSession: (o: RecognitionOptions) => RecognitionSession | null

  constructor(
    recorder: RecorderLike = new Recorder(),
    makeSession: (o: RecognitionOptions) => RecognitionSession | null = (o) => startRecognition(o),
  ) {
    this.recorder = recorder
    this.makeSession = makeSession
  }

  get recording(): boolean {
    return this.recorder.recording
  }

  /** Words heard so far. */
  get live(): HeardSegment[] {
    return this.session?.segments() ?? []
  }

  /**
   * Starts both together. Recognition starts first and synchronously, in the same tap as the
   * recorder (some browsers only allow microphone use inside the tap). Rejects only when the
   * recording itself cannot start.
   */
  async start(callbacks: RecordingCallbacks, opts: { recognize: boolean; phrases?: readonly string[]; onUpdate?: (s: HeardSegment[]) => void }): Promise<void> {
    // Never leave an earlier recognizer running (a double tap, or a start while still recording).
    this.session?.abort()
    this.session = null
    this.skipped = 'unsupported'
    if (opts.recognize && !shouldRecognize(true, true, speechDenied())) this.skipped = 'unsupported' // refused earlier: tones only
    else if (opts.recognize && concurrentUnreliable) this.skipped = 'sequential'
    else if (opts.recognize) {
      try { this.session = this.makeSession({ phrases: opts.phrases, onUpdate: opts.onUpdate }) } catch { this.session = null }
    }
    const mine = this.session
    // The recording broke (the page went to the background, the microphone was taken): end recognition with it, so
    // the screen's "no speech" handling can never blame the device for recording and listening at once.
    const onError = () => {
      if (this.session === mine) this.session = null
      mine?.abort()
      if (callbacks.onError) callbacks.onError(); else callbacks.onNoSpeech?.()
    }
    try {
      await this.recorder.start({ ...callbacks, onError })
    } catch (e) {
      mine?.abort()
      if (this.session === mine) this.session = null
      throw e
    }
  }

  /** The recorder heard no speech. If recognition did hear words, the two fought over the microphone. */
  noSpeech(): void {
    const s = this.session
    this.session = null
    // Only when the level meter really worked: a stale audio context after an app switch also "hears nothing".
    if (s?.segments().length && this.recorder.levelVerified !== false) concurrentUnreliable = true
    s?.abort()
    this.recorder.cancel()
  }

  /** Stops both; waits briefly for the last words to be finalised. */
  async stop(): Promise<CaptureResult> {
    const session = this.session
    this.session = null
    let rec: { blob: Blob; url: string }
    let heard: HeardSegment[]
    try {
      ;[rec, heard] = await Promise.all([this.recorder.stop(), session ? session.stop() : Promise.resolve([] as HeardSegment[])])
    } catch (e) {
      session?.abort()
      throw e
    }
    let recognition: RecognitionOutcome = this.skipped
    if (session) {
      if (session.error && MIC_ERRORS.has(session.error)) recognition = 'failed'
      else if (heard.length) recognition = 'ok'
      else recognition = session.error ? 'failed' : 'empty'
    }
    noteSpeechError(session?.error ?? null)
    return { ...rec, heard, recognition, error: session?.error ?? null }
  }

  cancel(): void {
    this.session?.abort()
    this.session = null
    this.recorder.cancel()
  }
}
