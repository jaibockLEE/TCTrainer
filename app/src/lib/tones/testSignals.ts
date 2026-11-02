// Synthetic speech with known syllable boundaries, for testing segmentation. Deterministic (seeded).
// Not used by the app.
import { SAMPLE_RATE } from './pitch'

/** A small seeded random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function gauss(r: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r())
}

export type Initial = 'none' | 'nasal' | 'fric' | 'stop'

export interface SynthSyllable {
  tone: 1 | 2 | 3 | 4 | 5
  initial: Initial
  /** Length of the voiced vowel (ms). */
  ms: number
  /** Loudness 0–1. */
  amp: number
  /** Silence before this syllable (ms). 0 joins it to the one before when both ends are voiced. */
  pauseMs: number
}

/** Pitch path per tone, in semitones around the speaker's mid pitch. */
const PATH: Record<number, number[]> = {
  1: [3, 3, 3, 3], 2: [-3, -1, 2, 4], 3: [-1, -4, -5, 0], 4: [5, 3, -1, -5], 5: [-2, -2, -2, -2],
}

export interface Synth {
  samples: Float32Array
  /** Audible start and end of each syllable, seconds. */
  truth: [number, number][]
}

const ms = (v: number) => Math.round((v / 1000) * SAMPLE_RATE)

/** Renders a sequence of syllables (no noise, no leading silence). */
export function render(syls: SynthSyllable[], mid = 200, r: () => number = Math.random): Synth {
  const chunks: number[][] = []
  const truth: [number, number][] = []
  let pos = 0
  const push = (a: ArrayLike<number>) => { chunks.push(Array.from(a)); pos += a.length }
  let prev: 'voiced' | 'silent' | null = null
  syls.forEach((s, k) => {
    const joinedToPrev = k > 0 && s.pauseMs === 0 && prev === 'voiced' && (s.initial === 'none' || s.initial === 'nasal')
    if (!joinedToPrev && s.pauseMs > 0) push(new Float32Array(ms(s.pauseMs)))
    else if (!joinedToPrev && k > 0) push(new Float32Array(ms(20))) // a consonant needs a little silence before it
    const startSample = pos
    // Initial consonant.
    if (s.initial === 'fric') {
      const n = ms(90), a = new Float32Array(n)
      let last = 0
      for (let i = 0; i < n; i++) { const w = gauss(r); a[i] = (w - last) * 0.2 * s.amp * Math.min(1, i / 300, (n - i) / 300); last = w }
      push(a)
    } else if (s.initial === 'stop') {
      push(new Float32Array(ms(40)))
      const n = ms(14), a = new Float32Array(n)
      for (let i = 0; i < n; i++) a[i] = gauss(r) * 0.25 * s.amp * (1 - i / n)
      push(a)
    }
    const path = PATH[s.tone].map((st) => mid * 2 ** (st / 12))
    const hz = (u: number) => {
      const p = u * (path.length - 1), i = Math.min(path.length - 2, Math.floor(p))
      return path[i] + (path[i + 1] - path[i]) * (p - i)
    }
    const nasalN = s.initial === 'nasal' ? ms(55) : 0
    const vowelN = ms(s.ms)
    const total = nasalN + vowelN
    const joinedNext = (() => {
      const nx = syls[k + 1]
      return !!nx && nx.pauseMs === 0 && (nx.initial === 'none' || nx.initial === 'nasal')
    })()
    const a = new Float32Array(total)
    let phase = 0
    for (let i = 0; i < total; i++) {
      phase += (2 * Math.PI * hz(i / total)) / SAMPLE_RATE
      let env: number
      if (i < nasalN) env = 0.35 * Math.min(1, i / 200)
      else {
        const j = i - nasalN
        const attack = Math.min(1, j / ms(35))
        env = joinedToPrev && !nasalN ? 0.25 + 0.75 * attack : attack
        const rel = Math.min(1, (vowelN - j) / ms(40))
        env = Math.min(env, joinedNext ? 0.25 + 0.75 * rel : rel)
      }
      a[i] = s.amp * env * (0.5 * Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase) + 0.05 * Math.sin(4 * phase))
    }
    push(a)
    // Truth: from the first audible sound (consonant or voiced onset) to the end of the vowel.
    const audibleStart = s.initial === 'stop' ? startSample + ms(40) : startSample
    truth.push([audibleStart / SAMPLE_RATE, pos / SAMPLE_RATE])
    prev = 'voiced'
  })
  const out = new Float32Array(pos)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return { samples: out, truth }
}

export interface Conditions {
  /** Signal-to-noise ratio of the background noise in dB; Infinity for none. */
  snr: number
  /** Overall gain applied last (a quiet phone microphone: 0.03). */
  gain: number
  /** One-pole low-pass coefficient 0–1 (0 = none): a muffled microphone. */
  tilt: number
  /** Breath/click before the first syllable. */
  breath: boolean
  /** Seconds of silence before and after. */
  pad: number
}

export const CLEAN: Conditions = { snr: Infinity, gain: 1, tilt: 0, breath: false, pad: 0.4 }

/** Adds padding, a breath, background noise, tilt and gain. The truth times move with the padding. */
export function degrade(s: Synth, c: Conditions, r: () => number): Synth {
  const pad = ms(c.pad * 1000)
  const breathN = c.breath ? ms(260) : 0
  const x = new Float32Array(pad * 2 + s.samples.length)
  x.set(s.samples, pad)
  let energy = 0
  for (const v of s.samples) energy += v * v
  const rms = Math.sqrt(energy / Math.max(1, s.samples.length))
  if (c.breath) {
    let lp = 0
    for (let i = 0; i < breathN; i++) {
      lp = 0.7 * lp + 0.3 * gauss(r)
      const at = Math.max(0, pad - breathN - ms(60)) + i
      if (at < x.length) x[at] += lp * 0.18 * rms * Math.sin((Math.PI * i) / breathN)
    }
  }
  if (Number.isFinite(c.snr)) {
    const sigma = rms / 10 ** (c.snr / 20)
    for (let i = 0; i < x.length; i++) x[i] += gauss(r) * sigma
  } else {
    for (let i = 0; i < x.length; i++) x[i] += gauss(r) * 1e-5
  }
  if (c.tilt > 0) { let y = 0; for (let i = 0; i < x.length; i++) { y = c.tilt * y + (1 - c.tilt) * x[i]; x[i] = y * (1 + c.tilt * 3) } }
  for (let i = 0; i < x.length; i++) x[i] *= c.gain
  return { samples: x, truth: s.truth.map(([a, b]) => [a + c.pad, b + c.pad] as [number, number]) }
}
