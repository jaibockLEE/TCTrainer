// Reading-visibility rule for exercise steps (see the header of common.tsx).
// Pure so it can be unit-tested; steps call `showReading(step, graded)`.
import type { ExerciseStep } from '../../../lib/lesson/steps'
import type { Seg } from '../../../lib/lesson/types'
import { parsePinyin } from '../../../lib/pinyin'

export interface ClozeView {
  /** Hanzi to show in the gap (null = empty gap). */
  fill: string | null
  fillState: 'selected' | 'right'
  /** Reading line of the whole sentence; before grading the gap word's reading is left out ('___'). */
  reading: string
  /** Syllable ordinals of the gap word within `reading`, to mark; null when not marked. */
  marked: number[] | null
}

const countSyllables = (p: string) => parsePinyin(p).filter((t) => t.kind === 'syllable').length

/**
 * What a cloze step shows. Before grading the gap holds the picked word and the reading hides the gap word.
 * After grading the gap always holds the CORRECT word (a wrong pick is told separately) and the reading is
 * complete with the gap word's syllables marked.
 */
export function clozeView(segs: readonly Seg[], blank: number, picked: string | null, graded: boolean): ClozeView {
  if (!graded) {
    return { fill: picked, fillState: 'selected', reading: segs.map((s, i) => (i === blank ? '___' : s.p)).filter(Boolean).join(' '), marked: null }
  }
  let start = 0
  for (let i = 0; i < blank; i++) start += countSyllables(segs[i].p)
  const n = countSyllables(segs[blank].p)
  return {
    fill: segs[blank].h,
    fillState: 'right',
    reading: segs.map((s) => s.p).filter(Boolean).join(' '),
    marked: n > 0 ? Array.from({ length: n }, (_, k) => start + k) : null,
  }
}

/**
 * Whether pinyin/zhuyin may be shown next to Chinese on this step.
 *   - Steps that test the reading itself (vocab-choice choosing a pronunciation,
 *     match-pairs with pinyin on the right) and speak-line (read aloud) always show it.
 *   - Every other step is about hearing or reading hanzi, so the reading stays hidden until
 *     the answer is graded; it then appears as a learning reveal.
 * The user's reading setting still decides *which* script a visible reading uses (<Reading>).
 */
export function showReading(step: Pick<ExerciseStep, 'type'> & { mode?: string; rightKind?: string }, graded: boolean): boolean {
  switch (step.type) {
    case 'speak-line':
      return true
    case 'vocab-choice':
      return step.mode?.endsWith('-pinyin') ? true : graded
    case 'match-pairs':
      return step.rightKind === 'pinyin' ? true : graded
    default:
      return graded
  }
}
