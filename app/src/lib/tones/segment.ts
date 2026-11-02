// Splits a cleaned pitch track into a known number of syllables: a constrained search (segmentSyllables)
// with the earlier free-form detector (segmentSyllablesLegacy) as the fallback.
import { voicedRuns, type Frame } from './pitch'

export type Segment = [start: number, end: number]

/** Gaps this short (in frames) inside a syllable are tracking dropouts. */
const MAX_DROPOUT = 3
/** Shortest stretch (frames) worth treating as its own syllable. */
const MIN_SYLLABLE = 6
/** How far (fraction of the voiced time) a boundary may move from where durations predict it. */
const SNAP = 0.18

function smoothedRms(frames: Frame[], a: number, b: number): number[] {
  const out: number[] = []
  for (let i = a; i < b; i++) {
    let sum = 0, n = 0
    for (let j = Math.max(a, i - 2); j < Math.min(b, i + 3); j++) { sum += frames[j].rms; n++ }
    out.push(sum / n)
  }
  return out
}

/** Deepest loudness dip strictly inside [lo, hi) of a run, or null. */
function deepestDip(frames: Frame[], [a, b]: Segment, lo: number, hi: number): number | null {
  const rms = smoothedRms(frames, a, b)
  let best: number | null = null, bestDepth = 0
  for (let i = Math.max(lo, a + 1); i < Math.min(hi, b - 1); i++) {
    const k = i - a
    if (rms[k] > rms[k - 1] || rms[k] > rms[k + 1]) continue
    const depth = Math.min(Math.max(...rms.slice(0, k)), Math.max(...rms.slice(k + 1))) - rms[k]
    if (depth > bestDepth) { bestDepth = depth; best = i }
  }
  return best
}

/**
 * Returns one [start, end) frame range per syllable, or null if the recording
 * has no usable voice. `weights` are the syllables' expected relative lengths
 * (a neutral-tone syllable is shorter than a full one).
 */
export function segmentSyllablesLegacy(frames: Frame[], weights: number[]): Segment[] | null {
  const count = weights.length
  // Voiced runs, with tiny dropouts bridged and noise-sized runs dropped.
  let runs: Segment[] = []
  for (const run of voicedRuns(frames)) {
    const last = runs[runs.length - 1]
    if (last && run[0] - last[1] <= MAX_DROPOUT) last[1] = run[1]
    else runs.push([run[0], run[1]])
  }
  runs = runs.filter(([a, b]) => b - a >= MIN_SYLLABLE / 2)
  // Blips at the very start or end (a breath, a click, the tail of something else) aren't syllables.
  while (runs.length > 1 && runs[0][1] - runs[0][0] < MIN_SYLLABLE) runs.shift()
  while (runs.length > 1 && runs[runs.length - 1][1] - runs[runs.length - 1][0] < MIN_SYLLABLE) runs.pop()
  const voiced = runs.reduce((n, [a, b]) => n + b - a, 0)
  if (!runs.length || voiced < MIN_SYLLABLE) return null

  // Too many runs: merge across the smallest gaps.
  while (runs.length > count) {
    let at = 0
    for (let i = 1; i < runs.length - 1; i++) {
      if (runs[i + 1][0] - runs[i][1] < runs[at + 1][0] - runs[at][1]) at = i
    }
    runs.splice(at, 2, [runs[at][0], runs[at + 1][1]])
  }
  if (count === 1) return [[runs[0][0], runs[runs.length - 1][1]]]

  // Position along the voiced material (in voiced frames) ↔ frame index.
  const toFrame = (pos: number): number => {
    let left = pos
    for (const [a, b] of runs) {
      if (left <= b - a) return a + Math.round(left)
      left -= b - a
    }
    return runs[runs.length - 1][1]
  }
  const total = weights.reduce((s, w) => s + w, 0)
  const predicted = weights.slice(0, -1).map((_, j) => (weights.slice(0, j + 1).reduce((s, w) => s + w, 0) / total) * voiced)

  // Real pauses between runs claim the predicted boundary nearest to them.
  const boundaries: (number | null)[] = Array(count - 1).fill(null)
  let pos = 0
  const gaps = runs.slice(0, -1).map(([a, b], i) => { pos += b - a; return { pos, start: b, end: runs[i + 1][0] } })
  for (const gap of gaps) {
    let nearest = -1
    predicted.forEach((p, j) => {
      if (boundaries[j] === null && (nearest < 0 || Math.abs(p - gap.pos) < Math.abs(predicted[nearest] - gap.pos))) nearest = j
    })
    if (nearest >= 0) boundaries[nearest] = gap.start
  }

  // Remaining boundaries: the deepest loudness dip near the predicted point, else the point itself.
  boundaries.forEach((b, j) => {
    if (b !== null) return
    const target = toFrame(predicted[j])
    const run = runs.find(([a, e]) => target >= a && target <= e) ?? runs[runs.length - 1]
    const reach = Math.round(SNAP * voiced)
    boundaries[j] = deepestDip(frames, run, target - reach, target + reach) ?? target
  })

  // Keep boundaries in order and every syllable non-empty.
  const cuts = (boundaries as number[]).map((b, j, all) => Math.max(b, j ? all[j - 1] + 1 : runs[0][0] + 1))
  const starts = [runs[0][0], ...cuts]
  const ends = [...cuts, runs[runs.length - 1][1]]
  return starts.map((s, i) => [s, Math.max(s + 1, ends[i])])
}

// ---------------------------------------------------------------------------------------------
// Constrained segmentation: exactly N syllables, found by dynamic programming.

const MIN_LEN = 5
/** Hard cap on one syllable (frames) before scaling by its weight. */
const MAX_LEN = 60
/** Soft duration window (frames) for a full-length syllable; shorter or longer costs quadratically. */
const SOFT_LO = 10
const SOFT_HI = 38
/** Longest silence (frames) allowed between two syllables (a phrase pause). */
const MAX_GAP = 90
/** Weights of the score terms. */
/** How far (frames) either side of a cut to look for the loudness peaks it separates. */
const PEAK_REACH = 20
const W_BOUNDARY = 7
const W_RATE = 9
const W_DURATION = 0.12

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]
}

/** Loudness per frame scaled so the recording's own noise floor is 0 and its normal speech level is 1. */
export function frameLevels(frames: Frame[]): number[] | null {
  const logs = frames.map((f) => Math.log(f.rms + 1e-5))
  const floor = percentile(logs, 0.1)
  const top = percentile(logs, 0.95)
  if (top - floor < 1.2) return null // no clear difference between speech and background
  const raw = logs.map((v) => (v - floor) / (top - floor))
  return raw.map((_, i) => {
    let sum = 0, n = 0
    for (let j = Math.max(0, i - 1); j <= Math.min(raw.length - 1, i + 1); j++) { sum += raw[j]; n++ }
    return clamp(sum / n, -0.2, 1.3)
  })
}

/**
 * Splits the recording into exactly `weights.length` syllables. Each frame is scored as speech
 * (voiced: +1; loud but unvoiced such as s, sh, x: a little positive; quiet: negative, so
 * leading/trailing silence and breaths stay outside), each cut is rewarded where the evidence for a
 * boundary is strong (a loudness valley, an unvoiced stretch, a loudness onset), and syllable lengths
 * follow a prior (a soft 100-380 ms window, scaled for neutral tones, and the speaker's own pace).
 * Silence between syllables is allowed; silence inside one is not worth its cost. Returns null
 * when the recording is too short or too unclear for this, so the caller can fall back.
 */
function segmentConstrained(frames: Frame[], weights: number[]): Segment[] | null {
  const N = weights.length
  const F = frames.length
  const level = frameLevels(frames)
  if (!level || F < N * MIN_LEN) return null

  const voiced = frames.map((f) => f.hz !== null)
  const voicedCount = voiced.filter(Boolean).length
  if (voicedCount < N * 3) return null

  // Per-frame speech score, with prefix sums for segment totals.
  const prefix = new Float64Array(F + 1)
  for (let i = 0; i < F; i++) {
    const c = voiced[i] ? 1 : clamp((level[i] - 0.2) * 1.5, -0.5, 0.35)
    prefix[i + 1] = prefix[i] + c
  }
  // Boundary evidence per cut position: how deep a loudness valley lies between two real speech
  // peaks (in linear loudness, so a nasal-to-vowel dip counts but silence beside silence does not),
  // a little more when the cut falls on unvoiced sound.
  const lin = frames.map((_, i) => {
    let sum = 0, n = 0
    for (let j = Math.max(0, i - 1); j <= Math.min(F - 1, i + 1); j++) { sum += frames[j].rms; n++ }
    return sum / n
  })
  const evidence = new Float64Array(F + 1)
  for (let b = 0; b <= F; b++) {
    const here = Math.min(lin[Math.max(0, b - 1)], lin[Math.min(F - 1, b)])
    let left = 0, right = 0, leftAt = 0, rightAt = 0
    for (let j = Math.max(0, b - PEAK_REACH); j < b; j++) if (lin[j] > left) { left = lin[j]; leftAt = j }
    for (let j = b; j < Math.min(F, b + PEAK_REACH); j++) if (lin[j] > right) { right = lin[j]; rightAt = j }
    const peak = Math.min(left, right)
    if (peak <= 0) continue
    const real = clamp((Math.min(level[leftAt], level[rightAt]) - 0.25) / 0.25, 0, 1)
    const unvoiced = voiced[Math.min(F - 1, b)] ? 0 : 1
    evidence[b] = clamp((peak - here) / peak, 0, 1) * real * (0.8 + 0.4 * unvoiced)
  }

  // The speaker's pace: voiced time per unit of weight. Individual syllables should stay near it.
  const totalWeight = weights.reduce((s, w) => s + w, 0)
  const pace = clamp((voicedCount * 1.15) / totalWeight, 9, 40)

  const segScore = (k: number, s: number, e: number): number => {
    const d = e - s
    const w = weights[k]
    const lo = SOFT_LO * w, hi = SOFT_HI * w
    let score = prefix[e] - prefix[s]
    if (d < lo) score -= W_DURATION * (lo - d) ** 2
    else if (d > hi) score -= W_DURATION * (d - hi) ** 2
    score -= W_RATE * Math.log(d / (pace * w)) ** 2
    if (k > 0) score += W_BOUNDARY * evidence[s]
    if (k < N - 1) score += W_BOUNDARY * evidence[e]
    return score
  }

  const NEG = -1e18
  // best[k][e]: best total with k+1 syllables placed, the last ending at e.
  const best: Float64Array[] = []
  const from: Int32Array[] = [] // start of the last syllable
  const gapFrom: Int32Array[] = [] // end of the one before it
  let carry = new Float64Array(F + 1) // carry[s] = best score with k syllables done and the next free to start at s
  let carryFrom = new Int32Array(F + 1).fill(-1)
  for (let k = 0; k < N; k++) {
    const bk = new Float64Array(F + 1).fill(NEG)
    const fk = new Int32Array(F + 1).fill(-1)
    const gk = new Int32Array(F + 1).fill(-1)
    const maxLen = Math.round(MAX_LEN * Math.max(1, weights[k]))
    for (let s = 0; s <= F - MIN_LEN; s++) {
      if (k > 0 && carry[s] <= NEG / 2) continue
      for (let e = s + MIN_LEN; e <= Math.min(F, s + maxLen); e++) {
        const v = (k > 0 ? carry[s] : 0) + segScore(k, s, e)
        if (v > bk[e]) { bk[e] = v; fk[e] = s; gk[e] = k > 0 ? carryFrom[s] : -1 }
      }
    }
    best.push(bk); from.push(fk); gapFrom.push(gk)
    // carry for the next syllable: start at s after a previous end p in [s - MAX_GAP, s].
    carry = new Float64Array(F + 1).fill(NEG)
    carryFrom = new Int32Array(F + 1).fill(-1)
    for (let s = 0; s <= F; s++) {
      for (let p = Math.max(0, s - MAX_GAP); p <= s; p++) {
        if (bk[p] > carry[s]) { carry[s] = bk[p]; carryFrom[s] = p }
      }
    }
  }

  // Trace back from the best ending of the last syllable.
  let e = -1, top = NEG
  for (let i = 0; i <= F; i++) if (best[N - 1][i] > top) { top = best[N - 1][i]; e = i }
  if (e < 0) return null
  const out: Segment[] = []
  for (let k = N - 1; k >= 0; k--) {
    const s = from[k][e]
    if (s < 0) return null
    out.unshift([s, e])
    e = k > 0 ? gapFrom[k][e] : -1
  }
  // Most of the voiced material must lie inside the chosen syllables, or the search lost the plot.
  let inside = 0
  for (const [a, b] of out) for (let i = a; i < b; i++) if (voiced[i]) inside++
  if (inside < 0.8 * voicedCount) return null
  return out
}

/**
 * Returns one [start, end) frame range per syllable, or null if the recording has no usable
 * voice. `weights` are the syllables' expected relative lengths (a neutral-tone syllable is
 * shorter than a full one). Several syllables are found by a constrained search that knows how
 * many there should be; one syllable, or audio that is too short or unclear for the search, uses
 * the free-form detector.
 */
export function segmentSyllables(frames: Frame[], weights: number[]): Segment[] | null {
  if (weights.length >= 2) {
    const found = segmentConstrained(frames, weights)
    if (found) return found
  }
  return segmentSyllablesLegacy(frames, weights)
}
