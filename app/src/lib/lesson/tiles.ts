// Wordle-style feedback for a wrong word-order answer. Pure, no DOM.
// Exports: TileStatus, tileFeedback, missingTiles, TILE_LABEL.
import { normalizeZh } from './grade.ts'
import type { Seg } from './types.ts'

export type TileStatus = 'right' | 'misplaced' | 'absent'

/** Accessible name of each status (also the legend wording). */
export const TILE_LABEL: Record<TileStatus, string> = {
  right: 'right word, right place',
  misplaced: 'right word, wrong place',
  absent: 'not in this sentence',
}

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
