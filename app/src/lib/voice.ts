// Microphone recording and (where the browser offers it) speech recognition.

/** How long (ms) of quiet after speaking ends the recording. Long enough for the gap in 什麼 or 謝謝. */
export const END_SILENCE_MS = 800
/** Give up if no voice is heard for this long. */
export const NO_SPEECH_MS = 5000
/** Never record longer than this. */
export const MAX_RECORDING_MS = 8000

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
}

export class Recorder {
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private context: AudioContext | null = null
  private timer: ReturnType<typeof setInterval> | undefined

  async start(callbacks: RecordingCallbacks = {}): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    this.chunks = []
    this.recorder = new MediaRecorder(stream)
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data) }
    this.recorder.start()
    this.listen(stream, callbacks)
  }

  /** Watches the microphone level to stop automatically when the speaker finishes. */
  private listen(stream: MediaStream, { onLevel, onSpeechEnd, onNoSpeech }: RecordingCallbacks) {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.context = new Ctx()
      const analyser = this.context.createAnalyser()
      analyser.fftSize = 1024
      this.context.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      const vad = new VoiceActivity()
      const started = performance.now()
      this.timer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
        const rms = Math.sqrt(sum / samples.length)
        onLevel?.(Math.min(1, rms / 0.15))
        const event = vad.update(rms, performance.now() - started)
        if (event === 'done') { this.stopListening(); onSpeechEnd?.() }
        else if (event === 'no-speech') { this.stopListening(); onNoSpeech?.() }
      }, 30)
    } catch {
      // No Web Audio: recording still works, it just won't stop by itself.
    }
  }

  private stopListening() {
    clearInterval(this.timer)
    this.timer = undefined
    this.context?.close().catch(() => {})
    this.context = null
  }

  get recording(): boolean {
    return this.recorder !== null
  }

  /** Stops recording and returns the clip and a playable URL for it. */
  stop(): Promise<{ blob: Blob; url: string }> {
    this.stopListening()
    const rec = this.recorder
    if (!rec) return Promise.reject(new Error('Not recording'))
    return new Promise((resolve) => {
      rec.onstop = () => {
        rec.stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(this.chunks, { type: rec.mimeType })
        resolve({ blob, url: URL.createObjectURL(blob) })
      }
      rec.stop()
      this.recorder = null
    })
  }

  cancel() {
    this.stopListening()
    this.recorder?.stream.getTracks().forEach((t) => t.stop())
    this.recorder = null
  }
}

export const canRecord = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window

interface RecognitionLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

type RecognitionCtor = new () => RecognitionLike
const Recognition: RecognitionCtor | undefined =
  typeof window === 'undefined' ? undefined
    : (window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition

/** Not available in Firefox, or in iPhone apps added to the home screen. */
export const canRecognize = !!Recognition

/** Listens once in Taiwan Mandarin and returns what the browser heard (several guesses). */
export function recognizeOnce(): { result: Promise<string[]>; cancel: () => void } {
  const rec = new Recognition!()
  rec.lang = 'zh-TW'
  rec.interimResults = false
  rec.maxAlternatives = 5
  const result = new Promise<string[]>((resolve, reject) => {
    let heard: string[] = []
    rec.onresult = (e) => {
      const first = e.results[0]
      heard = Array.from({ length: first.length }, (_, i) => first[i].transcript)
    }
    rec.onerror = (e) => reject(new Error(e.error))
    rec.onend = () => resolve(heard)
  })
  rec.start()
  return { result, cancel: () => rec.abort() }
}

const normalize = (s: string) => s.replace(/[\s，,。.？?！!、]/g, '').replace(/台/g, '臺')

/** Whether any recognized guess contains the target characters. */
export function heardMatches(heard: string[], target: string): boolean {
  const t = normalize(target)
  return heard.some((h) => normalize(h).includes(t))
}
