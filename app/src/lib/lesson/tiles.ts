// Wordle-style feedback for a wrong word-order answer. Pure, no DOM.
// Exports: TileStatus, tileFeedback, missingTiles, missingBankKeys, isPunctTile, answerPinyin, TILE_LABEL, MISSING_LABEL,
// keysForPlaced, sameArrangement (the "So close!" retry: keep the submitted line, refuse the same line twice).
import { gradesPunctuation, isPunctText, normalizeZh, normalizeZhPunct } from './grade.ts'
import type { Seg } from './types.ts'
import { LESSON_TILES } from '../l10n/lesson.ts'

export type TileStatus = 'right' | 'misplaced' | 'absent'

/** Accessible name of each status (also the legend wording). */
export const TILE_LABEL: Record<TileStatus, string> = LESSON_TILES.word

/** The same for a punctuation tile (it is a mark, not a word). */
export const PUNCT_TILE_LABEL: Record<TileStatus, string> = LESSON_TILES.punct

/** Accessible name of a bank word the learner left out of a wrong answer (also the legend wording). */
export const MISSING_LABEL: string = LESSON_TILES.missing

// Tiles are compared the way grading compares answers (gradeWordOrder): punctuation is part of the answer, so a
// punctuation tile is right, misplaced or absent like a word ("，" and "," are the same mark). In an answer without
// punctuation (a question saved before punctuation was graded) punctuation tiles are not graded: they count as 'right'
// and take no part in positions or counts.
const keyFor = (answer: readonly Seg[]) => {
  const norm = gradesPunctuation(answer) ? normalizeZhPunct : normalizeZh
  return (s: Seg) => norm(s.h)
}

/**
 * Status of every placed tile against the answer, standard two-pass (Wordle) rule:
 * 1. a tile equal to the answer word at the same position (among graded tiles) is 'right';
 * 2. the remaining tiles, left to right, are 'misplaced' while an unmatched copy of that word is left in the answer, else 'absent'.
 * So duplicates are handled: placing 我 twice when the sentence has one 我 marks at most one of them.
 */
export function tileFeedback(placed: readonly Seg[], answer: readonly Seg[]): TileStatus[] {
  const key = keyFor(answer)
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
  const key = keyFor(answer)
  const n = (segs: readonly Seg[]) => segs.filter((s) => key(s)).length
  return Math.max(0, n(answer) - n(placed))
}

/** A punctuation-only tile: it has no reading (and is only graded when the answer includes punctuation). */
export const isPunctTile = (s: Seg): boolean => isPunctText(s.h)

/**
 * After a wrong check: which unplaced bank tiles are words the answer needed but the learner did not place.
 * `bank` is the whole bank, `placedKeys` the keys of the placed ones. Counts are per word (graded form), so a word
 * the answer has twice and the learner placed once marks one of its two bank copies. A punctuation mark the answer needs is
 * missing like a word (except in an answer without punctuation, see keyFor).
 */
export function missingBankKeys(bank: readonly { key: string; seg: Seg }[], placedKeys: readonly string[], answer: readonly Seg[]): Set<string> {
  const key = keyFor(answer)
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

/**
 * The bank keys (index strings, as WordOrder uses them) that rebuild an answer line `placed` from `bank`, in line order:
 * each placed tile takes the first unused bank tile with the same text and reading (so a word the bank has twice keeps
 * both copies apart). A placed tile the bank does not hold is skipped. Used after "So close!" -> Try again, so the
 * answer line starts as it was submitted and the rest stays in the bank.
 */
/** A submitted answer line: tiles from the bank (the response keeps at least their text). */
export type PlacedLine = readonly { h: string; p?: string }[]

export function keysForPlaced(bank: readonly Seg[], placed: PlacedLine): string[] {
  const used = new Set<number>()
  const out: string[] = []
  for (const seg of placed) {
    const i = bank.findIndex((b, j) => !used.has(j) && b.h === seg.h && b.p === (seg.p ?? b.p))
    if (i < 0) continue
    used.add(i)
    out.push(String(i))
  }
  return out
}

/**
 * True when two answer lines are the same arrangement: the same tiles (text and reading) in the same order. Two copies of
 * one word swapped are still the same line (grading could not tell them apart either).
 */
export function sameArrangement(a: PlacedLine, b: PlacedLine): boolean {
  return a.length === b.length && a.every((s, i) => s.h === b[i].h && (s.p ?? '') === (b[i].p ?? ''))
}

/** How each Chinese mark is written in pinyin: closing marks stick to the word before, opening ones to the word after. */
const PINYIN_MARK: Record<string, { t: string; open?: true; alone?: true }> = {
  '，': { t: ',' }, '、': { t: ',' }, '。': { t: '.' }, '？': { t: '?' }, '！': { t: '!' }, '；': { t: ';' }, '：': { t: ':' },
  '」': { t: '"' }, '』': { t: '"' }, '”': { t: '"' }, '）': { t: ')' }, '⋯': { t: '...' }, '⋯⋯': { t: '...' }, '…': { t: '...' },
  '「': { t: '"', open: true }, '『': { t: '"', open: true }, '“': { t: '"', open: true }, '（': { t: '(', open: true },
  '─': { t: '-', alone: true }, '－': { t: '-', alone: true }, '—': { t: '-', alone: true },
}

/**
 * The pinyin of a word-order answer for the feedback sheet, with the sentence's punctuation in it the way pinyin is written
 * ("Nǐ hǎo, wǒ shì Wáng." for 你好，我是王。). Each sentence starts with a capital. Tiles without a reading are skipped.
 * The feedback sheet prefers the dialogue line's own pinyin when there is one (it is spaced by syllable).
 */
export function answerPinyin(answer: readonly Seg[]): string {
  const out: string[] = []
  let open = ''
  for (const s of answer) {
    if (isPunctText(s.h)) {
      const m = PINYIN_MARK[s.h] ?? { t: s.h }
      if (m.open) open += m.t
      else if (open) open = '' // the marks enclosed only tiles without a reading (「ㄇ」): leave both out
      else if (m.alone || !out.length) out.push(m.t)
      else out[out.length - 1] += m.t
      continue
    }
    if (!s.p) continue
    out.push(open + s.p)
    open = ''
  }
  // Capitals at the start and after the end of a sentence.
  return out.join(' ').replace(/(^|[.?!]"? )(["(]?)(\p{L})/gu, (_m, a: string, b: string, c: string) => a + b + c.toUpperCase())
}
