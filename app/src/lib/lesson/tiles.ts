// Wordle-style feedback for a wrong word-order answer. Pure, no DOM.
// Exports: TileStatus, tileFeedback, missingTiles, missingBankKeys, isPunctTile, TILE_LABEL, MISSING_LABEL.
import { normalizeZh } from './grade.ts'
import type { Seg } from './types.ts'

export type TileStatus = 'right' | 'misplaced' | 'absent'

/** Accessible name of each status (also the legend wording). */
export const TILE_LABEL: Record<TileStatus, string> = {
  right: 'right word, right place',
  misplaced: 'right word, wrong place',
  absent: 'not in this sentence',
}

/** Accessible name of a bank word the learner left out of a wrong answer (also the legend wording). */
export const MISSING_LABEL = 'missing from your answer'

// Grading ignores spaces and punctuation and unifies 台/臺 (normalizeZh), so tiles are compared the same way.
// Punctuation-only tiles are not graded: they count as 'right' and take no part in positions or counts.
const key = (s: Seg) => normalizeZh(s.h)

/**
 * Status of every placed tile against the answer, standard two-pass (Wordle) rule:
 * 1. a tile equal to the answer word at the same position (among graded tiles) is 'right';
 * 2. the remaining tiles, left to right, are 'misplaced' while an unmatched copy of that word is left in the answer, else 'absent'.
 * So duplicates are handled: placing 我 twice when the sentence has one 我 marks at most one of them.
 */
export function tileFeedback(placed: readonly Seg[], answer: readonly Seg[]): TileStatus[] {
  const out: TileStatus[] = placed.map(() => 'right')
  const idx: number[] = [] // indexes into placed that are graded
  placed.forEach((s, i) => { if (key(s)) idx.push(i) })
  const ans = answer.map(key).filter(Boolean)
  const left = new Map<string, number>() // answer words not matched in pass 1
  const done = new Set<number>()
  idx.forEach((pi, n) => {
    if (n < ans.length && key(placed[pi]) === ans[n]) done.add(pi)
  })
  ans.forEach((w, n) => {
    const pi = idx[n]
    if (pi !== undefined && done.has(pi)) return
    left.set(w, (left.get(w) ?? 0) + 1)
  })
  for (const pi of idx) {
    if (done.has(pi)) continue
    const k = key(placed[pi])
    const n = left.get(k) ?? 0
    if (n > 0) { left.set(k, n - 1); out[pi] = 'misplaced' } else out[pi] = 'absent'
  }
  return out
}

/** How many blocks the answer still needs (0 when the learner placed as many or more). */
export function missingTiles(placed: readonly Seg[], answer: readonly Seg[]): number {
  const n = (segs: readonly Seg[]) => segs.filter((s) => key(s)).length
  return Math.max(0, n(answer) - n(placed))
}

/** A punctuation-only tile: it can be placed but is never graded, so it has no status and no reading. */
export const isPunctTile = (s: Seg): boolean => !key(s)

/**
 * After a wrong check: which unplaced bank tiles are words the answer needed but the learner did not place.
 * `bank` is the whole bank, `placedKeys` the keys of the placed ones. Counts are per word (graded form), so a word
 * the answer has twice and the learner placed once marks one of its two bank copies. Punctuation is never missing.
 */
export function missingBankKeys(bank: readonly { key: string; seg: Seg }[], placedKeys: readonly string[], answer: readonly Seg[]): Set<string> {
  const need = new Map<string, number>()
  for (const a of answer) { const k = key(a); if (k) need.set(k, (need.get(k) ?? 0) + 1) }
  const placed = new Set(placedKeys)
  for (const b of bank) {
    if (!placed.has(b.key)) continue
    const k = key(b.seg)
    const n = need.get(k) ?? 0
    if (k && n > 0) need.set(k, n - 1)
  }
  const out = new Set<string>()
  for (const b of bank) {
    if (placed.has(b.key)) continue
    const k = key(b.seg)
    const n = need.get(k) ?? 0
    if (k && n > 0) { need.set(k, n - 1); out.add(b.key) }
  }
  return out
}
