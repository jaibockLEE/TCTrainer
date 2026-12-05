// Tone recognition by comparing each syllable's pitch shape with Taiwan
// Mandarin tone templates. The design follows SpeakGoodChinese (rule-based
// templates scaled to the speaker), re-implemented with a Taiwan tone 3.
import { parsePinyin, type Tone } from '../pinyin'
import { toSemitones, type Frame } from './pitch'
import type { Segment } from './segment'

/** A syllable's pitch at five evenly spaced points, in semitones relative to the speaker's mid pitch. */
export type Shape = number[]
export type Position = 'medial' | 'final'

/**
 * Tone templates, measured from Taiwan Mandarin voices (see tools/tune.ts),
 * per position in the word: the last syllable of a word is said more fully.
 * A tone may have several accepted shapes; the closest one counts. A
 * word-final tone 3 is accepted both as the full dip-and-rise (214) the model
 * audio uses and as the low fall common in Taiwan speech. In the middle of a
 * word tone 3 stays low (the "half third tone").
 */
export const TEMPLATES: Record<1 | 2 | 3 | 4, Record<Position, Shape[]>> = {
  1: { medial: [[3.04, 2.99, 3.09, 3.26, 3.17]], final: [[2.39, 2.37, 2.56, 2.9, 3.17]] },
  2: { medial: [[-1.11, -1.32, -1.24, -0.86, -0.55]], final: [[-2.08, -2.7, -2.75, -2.01, -0.3]] },
  3: {
    medial: [[-1.5, -2.38, -3.19, -3.81, -4.1]],
    final: [[-3.78, -4.48, -5.12, -3.97, -0.91], [-1.02, -2.07, -3.27, -4.39, -5.05]],
  },
  4: { medial: [[3.75, 3.1, 1.96, 0.84, -0.2]], final: [[2.97, 2.1, 0.63, -1.07, -2.26]] },
}
export const GRADED_TONES = [1, 2, 3, 4] as const

export type Strictness = 'relaxed' | 'normal' | 'strict'
/**
 * How much worse the expected tone may fit than the best tone and still pass.
 * Measured on two Taiwan voices (tools/tune.ts): strict accepts ~87% of
 * correct tones and ~5% of wrong ones; normal ~90% / ~6%; relaxed ~92% / ~8%.
 * Expect lower numbers for learners and for low male voices.
 */
const MARGIN: Record<Strictness, number> = { relaxed: 1.6, normal: 1, strict: 0.3 }

export interface ExpectedSyllable {
  text: string
  /** Tone as spoken (after 3-3 sandhi); 5 = neutral, not graded. */
  tone: Tone
  /** Tone as written, when sandhi changed it. */
  written?: Tone
}

/** The syllables a learner should say, with Taiwan tone sandhi applied. */
export function expectedSyllables(pinyin: string): ExpectedSyllable[] {
  // First reading only ("hàn / hé" → hàn), without alternatives in brackets.
  const first = pinyin.split('/')[0].replace(/\(.*?\)|（.*?）/g, '')
  const syls = parsePinyin(first).flatMap((t) => (t.kind === 'syllable' ? [{ text: t.text, tone: t.tone }] : []))
  // Third tone before third tone is said as second tone (你好 nǐ hǎo → ní hǎo).
  return syls.map((s, i) =>
    s.tone === 3 && syls[i + 1]?.tone === 3 ? { text: s.text, tone: 2 as Tone, written: 3 as Tone } : s,
  )
}

/** The pitch points of one syllable in semitones relative to `ref` (semitones re 100 Hz). */
export function syllableContour(frames: Frame[], [a, b]: Segment, ref: number): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = []
  for (let i = a; i < b; i++) {
    const hz = frames[i].hz
    if (hz !== null) pts.push({ x: (i - a) / Math.max(1, b - a - 1), y: toSemitones(hz) - ref })
  }
  return pts
}

const BIN_START = 0.1
const BINS = 5

/**
 * Five averages across the syllable. The first 10% is skipped because the
 * consonant pulls the pitch around; empty bins borrow from their neighbors.
 */
export function shapeOf(points: { x: number; y: number }[]): Shape | null {
  const body = points.filter((p) => p.x >= BIN_START)
  if (body.length < 4) return null
  const width = (1 - BIN_START) / BINS
  const bins: (number | null)[] = Array.from({ length: BINS }, (_, i) => {
    const ys = body.filter((p) => p.x >= BIN_START + i * width && p.x <= BIN_START + (i + 1) * width + 1e-9).map((p) => p.y)
    return ys.length ? ys.reduce((a, y) => a + y, 0) / ys.length : null
  })
  if (bins.filter((v) => v !== null).length < 2) return null
  return bins.map((v, i) => {
    if (v !== null) return v
    const prev = bins.slice(0, i).reverse().find((x) => x !== null)
    const next = bins.slice(i + 1).find((x) => x !== null)
    return prev != null && next != null ? (prev + next) / 2 : (prev ?? next)!
  })
}

/** How much the direction of pitch movement counts compared with its height. */
const SLOPE_WEIGHT = 2

/**
 * Distance between a measured shape and a tone template after shifting and
 * scaling the template: RMS height difference plus RMS difference in the
 * step-to-step movement, so a late rise (tone 2) isn't mistaken for a low
 * tone 3.
 */
export function toneDistance(shape: Shape, tone: 1 | 2 | 3 | 4, position: Position = 'final', shift = 0, scale = 1, slopeWeight = SLOPE_WEIGHT): number {
  return Math.min(...TEMPLATES[tone][position].map((tpl) => {
    let level = 0, slope = 0
    for (let i = 0; i < BINS; i++) {
      level += (shape[i] - (tpl[i] * scale + shift)) ** 2
      if (i > 0) slope += ((shape[i] - shape[i - 1]) - (tpl[i] - tpl[i - 1]) * scale) ** 2
    }
    return Math.sqrt(level / BINS) + slopeWeight * Math.sqrt(slope / (BINS - 1))
  }))
}

/**
 * A low, level (or dipping) start that rises only at the end: how a tone 3 at the end of a word is very often said
 * (half-low then rising, or the full dip-and-rise). It looks a lot like a final tone 2, whose template also dips first,
 * so for an expected tone 3 that the closest-template rule calls "rising" this shape is accepted (owner, 2026-12: a
 * learner's 好 hǎo that followed the model's dip-then-rise was marked "sounded rising"). `shape` is normalised to the
 * speaker (template units: 0 = their mid pitch). A true tone 2 rises from early on and does not pass.
 */
export function lateLowRise(shape: Shape): boolean {
  if (shape.length < BINS) return false
  const head = shape.slice(0, 3)
  const low = Math.min(...head)
  return shape[0] <= 0.5 // starts at or below the middle of the voice
    && Math.max(...head) - low <= 1.5 // level or dipping first...
    && shape[2] - shape[0] <= 0.5 // ...not yet rising by the middle
    && shape[4] - low >= 1 // and the rise comes at the end
}

/** How far over the accepted fit an expected tone 3 heard as tone 2 may be and still pass (the two are easily confused). */
export const TONE23_MARGIN = 1

export interface SyllableResult {
  text: string
  expected: Tone
  written?: Tone
  /** Closest tone, or null for neutral-tone or unanalysable syllables. */
  heard: 1 | 2 | 3 | 4 | null
  /** null when not graded (neutral tone, or no pitch found). */
  correct: boolean | null
  shape: Shape | null
  /**
   * How far the expected tone's fit was beyond what is accepted (<= 0 when correct). Lets the speech score
   * tell a close miss from a clear one (lib/speech/adapt.ts). Absent when the syllable was not graded.
   */
  over?: number
}

export interface ToneResult {
  syllables: SyllableResult[]
  /** Semitone shift between the assumed speaker pitch and what fitted best. */
  shift: number
}

/**
 * Recognizes each syllable's tone. `shift` and `scale` absorb how high and how
 * wide this speaker's voice is; `shiftRange` limits the shift (narrow once the
 * speaker's voice is calibrated, wide for a first recording).
 */
export function classifyTones(
  shapes: (Shape | null)[],
  expected: ExpectedSyllable[],
  { strictness = 'normal', shiftRange = 3, margin = MARGIN[strictness], slopeWeight = SLOPE_WEIGHT }:
    { strictness?: Strictness; shiftRange?: number; margin?: number; slopeWeight?: number } = {},
): ToneResult {
  const graded = expected.map((e, i) => (e.tone !== 5 && shapes[i] ? i : -1)).filter((i) => i >= 0)
  const position = (i: number): Position => (i === expected.length - 1 ? 'final' : 'medial')
  let best = { cost: Infinity, shift: 0, scale: 1 }
  for (let shift = -shiftRange; shift <= shiftRange + 1e-9; shift += 0.25) {
    for (const scale of [0.6, 0.8, 1, 1.25, 1.5]) {
      // Each syllable takes its best tone; small penalty for unusual shifts and scales.
      let cost = 0.15 * Math.abs(shift) + 0.6 * Math.abs(Math.log(scale))
      for (const i of graded) cost += Math.min(...GRADED_TONES.map((t) => toneDistance(shapes[i]!, t, position(i), shift, scale, slopeWeight)))
      if (cost < best.cost) best = { cost, shift, scale }
    }
  }

  const syllables = expected.map((e, i): SyllableResult => {
    const shape = shapes[i]
    if (e.tone === 5 || !shape) return { ...e, expected: e.tone, heard: null, correct: null, shape }
    const d = GRADED_TONES.map((t) => toneDistance(shape, t, position(i), best.shift, best.scale, slopeWeight))
    const heard = GRADED_TONES[d.indexOf(Math.min(...d))]
    const over = d[e.tone - 1] - (Math.min(...d) + margin)
    // Tone 3 vs tone 2 is decided leniently (see lateLowRise): a late, low rise, or a fit just past the margin, is a tone 3.
    const normal = shape.map((v) => (v - best.shift) / best.scale)
    const lenient = e.tone === 3 && heard === 2 && (over <= TONE23_MARGIN || (position(i) === 'final' && lateLowRise(normal)))
    return { text: e.text, expected: e.tone, written: e.written, heard: lenient ? 3 : heard, correct: over <= 0 || lenient, shape, over: lenient ? Math.min(over, 0) : over }
  })
  return { syllables, shift: best.shift }
}
