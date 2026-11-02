// Pitch tracking for speech: per-frame F0 (YIN) with a voicing gate,
// octave-jump repair and median smoothing. Pure functions, no browser APIs.

export const SAMPLE_RATE = 16000
/** 10 ms between frames. */
export const HOP = 160
const MIN_HZ = 65
const MAX_HZ = 550
/** Longest period we look for, in samples. */
const MAX_LAG = Math.ceil(SAMPLE_RATE / MIN_HZ)
const MIN_LAG = Math.floor(SAMPLE_RATE / MAX_HZ)
/** Analysis window: two of the longest periods (about 30 ms). */
const WINDOW = 2 * MAX_LAG
/** YIN threshold: lower = stricter about what counts as a clear pitch. */
const YIN_THRESHOLD = 0.2
const MIN_CLARITY = 0.75
/** Frames quieter than this fraction of the loudest frame count as silence. */
const RELATIVE_FLOOR = 0.08

export interface Frame {
  /** Seconds from the start of the clip. */
  t: number
  /** Fundamental frequency, or null when unvoiced. */
  hz: number | null
  rms: number
}

/** Semitones relative to 100 Hz. */
export const toSemitones = (hz: number) => 12 * Math.log2(hz / 100)

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Index ranges [start, end) of consecutive voiced frames. */
export function voicedRuns(frames: Frame[]): [number, number][] {
  const runs: [number, number][] = []
  let start = -1
  frames.forEach((f, i) => {
    if (f.hz !== null && start < 0) start = i
    if (f.hz === null && start >= 0) { runs.push([start, i]); start = -1 }
  })
  if (start >= 0) runs.push([start, frames.length])
  return runs
}

/**
 * YIN pitch estimate for one frame (de Cheveigné & Kawahara, 2002), searching
 * only the range of human speaking voices. Returns [hz, clarity 0–1].
 */
export function yin(frame: Float32Array, sampleRate = SAMPLE_RATE): [number, number] {
  const w = frame.length - MAX_LAG
  const d = new Float32Array(MAX_LAG + 1)
  for (let lag = 1; lag <= MAX_LAG; lag++) {
    let sum = 0
    for (let i = 0; i < w; i++) {
      const diff = frame[i] - frame[i + lag]
      sum += diff * diff
    }
    d[lag] = sum
  }
  // Cumulative mean normalized difference.
  let running = 0
  const cmnd = new Float32Array(MAX_LAG + 1)
  cmnd[0] = 1
  for (let lag = 1; lag <= MAX_LAG; lag++) {
    running += d[lag]
    cmnd[lag] = running ? (d[lag] * lag) / running : 1
  }
  // First dip below the threshold (then its local minimum), else the global minimum.
  let best = -1
  for (let lag = MIN_LAG; lag <= MAX_LAG; lag++) {
    if (cmnd[lag] < YIN_THRESHOLD) {
      while (lag + 1 <= MAX_LAG && cmnd[lag + 1] < cmnd[lag]) lag++
      best = lag
      break
    }
  }
  if (best < 0) {
    best = MIN_LAG
    for (let lag = MIN_LAG; lag <= MAX_LAG; lag++) if (cmnd[lag] < cmnd[best]) best = lag
  }
  // Parabolic interpolation for sub-sample precision.
  let period = best
  if (best > MIN_LAG && best < MAX_LAG) {
    const [a, b, c] = [cmnd[best - 1], cmnd[best], cmnd[best + 1]]
    const denom = a - 2 * b + c
    if (denom > 0) period = best + (a - c) / (2 * denom)
  }
  return [sampleRate / period, Math.max(0, 1 - cmnd[best])]
}

/** Raw pitch and loudness for each 10 ms frame of a 16 kHz mono clip. */
export function trackPitch(samples: Float32Array, sampleRate = SAMPLE_RATE): Frame[] {
  const raw: { t: number; hz: number; clarity: number; rms: number }[] = []
  for (let start = 0; start + WINDOW <= samples.length; start += HOP) {
    const frame = samples.subarray(start, start + WINDOW)
    let sum = 0
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
    const rms = Math.sqrt(sum / frame.length)
    const [hz, clarity] = rms > 0.002 ? yin(frame, sampleRate) : [0, 0]
    raw.push({ t: (start + WINDOW / 2) / sampleRate, hz, clarity, rms })
  }
  const loudest = Math.max(0, ...raw.map((r) => r.rms))
  return raw.map((r) => ({
    t: r.t,
    rms: r.rms,
    hz: r.clarity >= MIN_CLARITY && r.hz >= MIN_HZ && r.hz <= MAX_HZ && r.rms >= loudest * RELATIVE_FLOOR ? r.hz : null,
  }))
}

/** Repairs octave errors, drops tiny voiced blips and smooths the contour. */
export function cleanPitch(frames: Frame[]): Frame[] {
  const out = frames.map((f) => ({ ...f }))
  const voiced = out.filter((f) => f.hz !== null).map((f) => f.hz!)
  if (voiced.length < 3) return out.map((f) => ({ ...f, hz: null }))

  // Octave jumps: a frame near double or half the typical pitch is almost always a tracking error.
  const typical = median(voiced)
  for (const f of out) {
    if (f.hz === null) continue
    if (f.hz > typical * 1.75) f.hz /= 2
    else if (f.hz < typical / 1.75) f.hz *= 2
  }

  // Voiced blips shorter than 40 ms are noise, not syllables.
  for (const [a, b] of voicedRuns(out)) {
    if (b - a < 4) for (let i = a; i < b; i++) out[i].hz = null
  }

  // 5-point median filter within each voiced run.
  for (const [a, b] of voicedRuns(out)) {
    const hz = out.slice(a, b).map((f) => f.hz!)
    for (let i = a; i < b; i++) {
      const lo = Math.max(a, i - 2) - a
      const hi = Math.min(b, i + 3) - a
      out[i].hz = median(hz.slice(lo, hi))
    }
  }
  return out
}

/** Median pitch of the voiced frames, in semitones relative to 100 Hz. */
export function medianSemitones(frames: Frame[]): number | null {
  const v = frames.filter((f) => f.hz !== null).map((f) => toSemitones(f.hz!))
  return v.length ? median(v) : null
}

/**
 * Brings a quiet recording (a phone microphone far from the mouth) up to a normal level so the
 * fixed thresholds in the pitch tracker apply. Louder clips are left alone; the gain is capped so
 * pure background noise is not blown up into "speech".
 */
export function normalizeGain(samples: Float32Array): Float32Array {
  if (!samples.length) return samples
  const step = Math.max(1, Math.floor(samples.length / 20000))
  const mags: number[] = []
  for (let i = 0; i < samples.length; i += step) mags.push(Math.abs(samples[i]))
  mags.sort((a, b) => a - b)
  const peak = mags[Math.floor(0.995 * (mags.length - 1))]
  if (peak <= 1e-4 || peak >= 0.25) return samples
  const gain = Math.min(40, 0.5 / peak)
  return samples.map((v) => v * gain)
}
