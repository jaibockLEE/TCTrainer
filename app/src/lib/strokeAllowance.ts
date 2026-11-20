// How many stroke mistakes a character may have and still count as written well, from its stroke count.
// Pure, no imports, so the writing rules everywhere (lib/grading.ts gradeWriting, lib/writing.ts profiles,
// lib/writeEvidence.ts, lib/lesson/writeScore.ts) share one table:
//   1 stroke: 0 | 2-5: 1 | 6-10: 2 | 11-15: 3 | 16-20: 4 | ... (Math.ceil(strokes / 5))
// An unknown stroke count (undefined, 0, not a number) allows 0, so every caller falls back to its old fixed threshold.

/** Stroke mistakes a character with `strokes` strokes may have and still be Good when written in a blank square. */
export function allowedMistakes(strokes?: number): number {
  if (typeof strokes !== 'number' || !Number.isFinite(strokes) || strokes <= 1) return 0
  return Math.ceil(strokes / 5)
}

/** The old fixed "written reliably" threshold (guided attempt reliable, blank attempt a success, a qualified write). */
export const BASE_RELIABLE_MISTAKES = 2

/**
 * Most mistakes for a write to count as reliable / a success / qualified: the old 2, or the character's allowance when
 * that is larger (dense characters), so it is never stricter than before and never stricter than a Good grade.
 */
export const reliableMaxMistakes = (strokes?: number): number => Math.max(BASE_RELIABLE_MISTAKES, allowedMistakes(strokes))

export interface WritingThresholds {
  /** At most this many mistakes: Good. */
  good: number
  /** At most this many (and more than `good`): Hard. More: Again. */
  hard: number
}

/**
 * Grade thresholds for one character.
 *  - Blank square (from memory): Good <= allowed, Hard <= max(allowed * 2, allowed + 1), more Again.
 *  - Traced over the guide: Good <= max(2, allowed), Hard <= max(5, allowed * 2), more Again (the old gentle rule, never
 *    stricter than the blank-square rule).
 * Unknown stroke count: the old fixed thresholds (blank Good 0 / Hard 1, traced Good 2 / Hard 5).
 */
export function writingThresholds(strokes: number | undefined, tracing: boolean): WritingThresholds {
  const a = allowedMistakes(strokes)
  if (tracing) return { good: Math.max(2, a), hard: Math.max(5, a * 2) }
  return { good: a, hard: Math.max(a * 2, a + 1) }
}

/**
 * Hanzi Writer's `leniency` for checking each stroke (1 = the library default). It scales how far a stroke may stray
 * from the model: the average distance, where it starts and ends, its shape and (inversely) its minimum length. A
 * stroke that looks more like a LATER stroke is still judged at a reduced leniency by the library, so a clearly wrong
 * stroke still counts as a mistake.
 *   base: a finger or a small box (<= 320px) 1.5; a mouse or pen on a big box 1.25.
 *   plus 0.1 for every band of five strokes beyond the first (the same bands as allowedMistakes): 1-5 strokes +0,
 *   6-10 +0.1, 11-15 +0.2, 16-20 +0.3, 21-25 +0.4 ... (dense characters have short, crowded strokes that are hard to
 *   place exactly), capped at STROKE_LENIENCY.max. An unknown stroke count adds nothing.
 */
export const STROKE_LENIENCY = { touch: 1.5, precise: 1.25, perBand: 0.1, max: 2 } as const
export function strokeLeniency(coarsePointer: boolean, boxSize: number, smallBox = 320, strokes?: number): number {
  const base = coarsePointer || boxSize <= smallBox ? STROKE_LENIENCY.touch : STROKE_LENIENCY.precise
  const bands = typeof strokes === 'number' && Number.isFinite(strokes) && strokes > 5 ? Math.ceil(strokes / 5) - 1 : 0
  return Math.min(STROKE_LENIENCY.max, Math.round((base + bands * STROKE_LENIENCY.perBand) * 100) / 100)
}
