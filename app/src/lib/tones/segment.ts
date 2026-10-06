// Splits a cleaned pitch track into a known number of syllables.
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
export function segmentSyllables(frames: Frame[], weights: number[]): Segment[] | null {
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
