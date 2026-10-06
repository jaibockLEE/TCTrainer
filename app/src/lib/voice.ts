// Microphone recording and (where the browser offers it) speech recognition.

export class Recorder {
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []

  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    this.chunks = []
    this.recorder = new MediaRecorder(stream)
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data) }
    this.recorder.start()
  }

  /** Stops recording and returns the clip and a playable URL for it. */
  stop(): Promise<{ blob: Blob; url: string }> {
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
export const canRecognise = !!Recognition

/** Listens once in Taiwan Mandarin and returns what the browser heard (several guesses). */
export function recogniseOnce(): { result: Promise<string[]>; cancel: () => void } {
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

const normalise = (s: string) => s.replace(/[\s，,。.？?！!、]/g, '').replace(/台/g, '臺')

/** Whether any recognised guess contains the target characters. */
export function heardMatches(heard: string[], target: string): boolean {
  const t = normalise(target)
  return heard.some((h) => normalise(h).includes(t))
}
