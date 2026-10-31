// Reading-visibility rule for exercise steps (see the header of common.tsx).
// Pure so it can be unit-tested; steps call `showReading(step, graded)`.
import type { ExerciseStep } from '../../../lib/lesson/steps'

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
