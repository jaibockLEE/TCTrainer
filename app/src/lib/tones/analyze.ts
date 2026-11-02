// Ties the tone pipeline together: decode audio → pitch → syllables → tones.
import { getAnalysisContext } from '../audioContext'
import { classifyTones, expectedSyllables, shapeOf, syllableContour, type ExpectedSyllable, type Strictness, type ToneResult } from './classify'
import { cleanPitch, medianSemitones, normalizeGain, SAMPLE_RATE, trackPitch } from './pitch'
import { segmentSyllables } from './segment'

export interface ToneAnalysis extends ToneResult {
  /** Per syllable: pitch points (x 0–1 within the syllable, y semitones re the speaker's mid pitch). */
  contours: { x: number; y: number }[][]
  /** The speaker's mid pitch that fitted best, in semitones re 100 Hz. */
  ref: number
  /** Median pitch of this recording, in semitones re 100 Hz. */
  median: number
}

export interface AnalyzeOptions {
  /** The speaker's mid pitch if known (semitones re 100 Hz). */
  ref?: number
  /** How far (semitones) the fit may move away from `ref`. */
  shiftRange?: number
  strictness?: Strictness
  /** Use these syllables instead of reading them from `pinyin` (for testing). */
  expectedOverride?: ExpectedSyllable[]
}

/** Analyzes a 16 kHz mono clip of someone saying `pinyin`. Returns null if no voice was found. */
export function analyzeSamples(samples: Float32Array, pinyin: string, opts: AnalyzeOptions = {}): ToneAnalysis | null {
  const expected = opts.expectedOverride ?? expectedSyllables(pinyin)
  if (!expected.length) return null
  const frames = cleanPitch(trackPitch(normalizeGain(samples)))
  // Neutral-tone syllables are short; weight the expected durations accordingly.
  const segments = segmentSyllables(frames, expected.map((e) => (e.tone === 5 ? 0.6 : 1)))
  const own = medianSemitones(frames)
  if (!segments || own === null) return null

  // Without a known voice, start from this recording's own middle and allow a wide fit.
  const ref = opts.ref ?? own
  const shiftRange = opts.ref === undefined ? 7 : (opts.shiftRange ?? 3)
  const raw = segments.map((s) => syllableContour(frames, s, ref))
  const result = classifyTones(raw.map(shapeOf), expected, { strictness: opts.strictness, shiftRange })

  // Re-center everything on the fitted mid pitch so contours line up with the templates.
  const contours = raw.map((pts) => pts.map((p) => ({ x: p.x, y: p.y - result.shift })))
  const syllables = result.syllables.map((s) => ({
    ...s,
    shape: s.shape && s.shape.map((v) => v - result.shift),
  }))
  return { syllables, shift: result.shift, contours, ref: ref + result.shift, median: own }
}

/** Decodes any audio the browser can play (MP3, or a MediaRecorder WebM/MP4 clip) to 16 kHz mono. */
export async function decodeTo16k(source: Blob | string): Promise<Float32Array> {
  const data = typeof source === 'string' ? await (await fetch(source)).arrayBuffer() : await source.arrayBuffer()
  // The shared, long-lived context decodes (a new one per clip would pile up on iPhone).
  const ctx = getAnalysisContext()
  if (!ctx) throw new Error('Web Audio is not available')
  const decoded = await ctx.decodeAudioData(data)
  const length = Math.ceil(decoded.duration * SAMPLE_RATE)
  const offline = new OfflineAudioContext(1, length, SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = decoded
  src.connect(offline.destination)
  src.start()
  return (await offline.startRendering()).getChannelData(0)
}

// ---- The learner's voice, remembered on this device ----

const PROFILE_KEY = 'tctrainer.voice'
/** Recordings needed before the voice counts as calibrated. */
export const CALIBRATION_RECORDINGS = 5

export interface VoiceProfile { ref: number; recordings: number }

export function loadVoiceProfile(): VoiceProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

export function resetVoiceProfile() {
  try { localStorage.removeItem(PROFILE_KEY) } catch { /* ignore */ }
}

/**
 * The learner's mid pitch is the average of their recordings' median pitch
 * (the same measure the tone templates use), over roughly the last 20.
 */
export function updateVoiceProfile(recordingMedian: number): VoiceProfile {
  const old = loadVoiceProfile()
  const recordings = (old?.recordings ?? 0) + 1
  const weight = 1 / Math.min(recordings, 20)
  const profile = { ref: old ? old.ref + (recordingMedian - old.ref) * weight : recordingMedian, recordings }
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)) } catch { /* ignore */ }
  return profile
}

/** Analyzes a learner's recording using (and then updating) their voice profile. */
export async function analyzeLearner(clip: Blob, pinyin: string, strictness: Strictness): Promise<ToneAnalysis | null> {
  const profile = loadVoiceProfile()
  const calibrated = (profile?.recordings ?? 0) >= CALIBRATION_RECORDINGS
  const result = analyzeSamples(await decodeTo16k(clip), pinyin, {
    ref: profile?.ref,
    shiftRange: calibrated ? 2 : 4,
    strictness,
  })
  if (result) updateVoiceProfile(result.median)
  return result
}

// ---- The model voice ----

let modelRef: Promise<number | undefined> | null = null
const modelCache = new Map<string, Promise<ToneAnalysis | null>>()

/** Mid pitch of the bundled voice, measured over all its clips (public/audio/voice.json). */
function loadModelRef(): Promise<number | undefined> {
  modelRef ??= fetch(`${import.meta.env.BASE_URL}audio/voice.json`)
    .then((r) => (r.ok ? r.json() : {}))
    .then((v: { ref?: number }) => v.ref)
    .catch(() => undefined)
  return modelRef
}

export function analyzeModel(url: string, pinyin: string): Promise<ToneAnalysis | null> {
  const key = `${url}|${pinyin}`
  if (!modelCache.has(key)) {
    modelCache.set(key, (async () => {
      const ref = await loadModelRef()
      return analyzeSamples(await decodeTo16k(url), pinyin, { ref, shiftRange: 2, strictness: 'relaxed' })
    })().catch(() => null))
  }
  return modelCache.get(key)!
}
