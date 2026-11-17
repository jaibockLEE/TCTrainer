// TOCFL progress by word count (Progress tab). Pure: no React, no storage.
//
// "Count only": the number of words at mastery level Recalled (3) or higher is compared with the cumulative totals of the
// official TOCFL (SC-TOP) word lists. The words are NOT matched against those lists; the UI says so.
// Level 6 (精通級, C2) has no separate list, so it is left out.
//
// Exports
//   types  TocflBand, TocflLevel, TocflProgress
//   const  TOCFL_LEVELS (7 levels, cumulative word totals), COUNTED_LEVEL (3), STRONG_LEVEL (4)
//   pure   tocflCounts(histogram) -> { recalled, strong, total }, tocflProgress(recalled, strong) -> TocflProgress

export type TocflBand = 'novice' | 'A' | 'B' | 'C'
export interface TocflLevel {
  id: string
  /** English name ("Novice 1", "Level 1"). */
  en: string
  /** Official Chinese name (準備級一級, 入門級 ...). */
  zh: string
  /** CEFR code, or null for the Novice levels. */
  cefr: string | null
  band: TocflBand
  /** Cumulative word total of the official list up to and including this level. */
  words: number
}

export const TOCFL_LEVELS: readonly TocflLevel[] = [
  { id: 'novice1', en: 'Novice 1', zh: '準備級一級', cefr: null, band: 'novice', words: 160 },
  { id: 'novice2', en: 'Novice 2', zh: '準備級二級', cefr: null, band: 'novice', words: 394 },
  { id: 'level1', en: 'Level 1', zh: '入門級', cefr: 'A1', band: 'A', words: 741 },
  { id: 'level2', en: 'Level 2', zh: '基礎級', cefr: 'A2', band: 'A', words: 1226 },
  { id: 'level3', en: 'Level 3', zh: '進階級', cefr: 'B1', band: 'B', words: 2399 },
  { id: 'level4', en: 'Level 4', zh: '高階級', cefr: 'B2', band: 'B', words: 4741 },
  { id: 'level5', en: 'Level 5', zh: '流利級', cefr: 'C1', band: 'C', words: 7517 },
]

/** A word counts toward TOCFL from this mastery level (Recalled). */
export const COUNTED_LEVEL = 3
/** From this level (Written, Mastered) a counted word is shown in the darker segment. */
export const STRONG_LEVEL = 4

/** From a words-per-level histogram (index 0..5): Recalled-only words, Written-or-Mastered words, and their sum. */
export function tocflCounts(histogram: readonly number[]): { recalled: number; strong: number; total: number } {
  const n = (i: number) => { const v = histogram[i] ?? 0; return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0 }
  let strong = 0
  for (let i = STRONG_LEVEL; i < Math.max(histogram.length, 6); i++) strong += n(i)
  let recalled = 0
  for (let i = COUNTED_LEVEL; i < STRONG_LEVEL; i++) recalled += n(i)
  return { recalled, strong, total: recalled + strong }
}

export interface TocflProgress {
  /** Counted words (Recalled or higher). */
  total: number
  /** Of those, Written or Mastered. */
  strong: number
  /** Of those, Recalled only. */
  recalled: number
  /** Index into TOCFL_LEVELS of the highest level whose total is reached, or -1. */
  reached: number
  /** Index of the next level to reach, or -1 when every listed level is reached. */
  next: number
  /** The bar's range: the previous threshold (0 before Novice 1) to the next one (the last total once all are reached). */
  min: number
  max: number
  /** Value on the bar, clamped to [min, max]. */
  value: number
  /** Words still needed for the next level (0 when all are reached). */
  toGo: number
  /** Share of the bar (0..1) filled, and its split: the darker (Written or Mastered) and lighter (Recalled) parts, in proportion to the counts. */
  fill: number
  strongFrac: number
  recalledFrac: number
}

/** Where `recalled` + `strong` counted words stand on the TOCFL ladder. */
export function tocflProgress(recalled: number, strong: number): TocflProgress {
  const clean = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
  const r = clean(recalled), s = clean(strong)
  const total = r + s
  let reached = -1
  for (let i = 0; i < TOCFL_LEVELS.length; i++) if (total >= TOCFL_LEVELS[i].words) reached = i
  const next = reached + 1 < TOCFL_LEVELS.length ? reached + 1 : -1
  const last = TOCFL_LEVELS.length - 1
  const min = next === -1 ? TOCFL_LEVELS[last - 1].words : next === 0 ? 0 : TOCFL_LEVELS[next - 1].words
  const max = next === -1 ? TOCFL_LEVELS[last].words : TOCFL_LEVELS[next].words
  const value = Math.max(min, Math.min(max, total))
  const fill = (value - min) / (max - min)
  const strongFrac = total ? (fill * s) / total : 0
  return {
    total, strong: s, recalled: r, reached, next, min, max, value,
    toGo: next === -1 ? 0 : max - total,
    fill, strongFrac, recalledFrac: fill - strongFrac,
  }
}
