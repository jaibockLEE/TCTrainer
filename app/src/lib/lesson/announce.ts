// What a screen reader hears when a guided-lesson answer is graded (A14). The feedback sheet is a plain group that
// is read only when the user navigates to it, so the same facts go through the polite live region as well.
import { LESSON_ANNOUNCE as A, LESSON_PICK_FAULT, SPEAK_MORE } from '../l10n/lesson.ts'
import { ALMOST } from '../labels.ts'
import type { AlmostKind, Verdict } from './grade.ts'
import type { ExerciseStep } from './steps.ts'

/** "So close! The words are right. Check one or two tones." for a nearly right first try (the answer is not given away). */
export function almostAnnouncement(kind: AlmostKind): string {
  return `${ALMOST.title} ${ALMOST[kind]}`
}

/**
 * "Correct." / "Not quite. The answer is X." plus the near-miss and wrong-pairing notes and the heart note (lib/lesson/hearts.ts heartAnnouncement).
 * Returns '' when there is nothing to say yet (a speaking answer that still needs the student's own verdict).
 */
export function verdictAnnouncement(step: ExerciseStep, verdict: Verdict, heartNote?: string): string {
  if (verdict.needsSelfReport) return ''
  // The "Say it in Chinese" round: how many of its words were right.
  if (step.type === 'speak-words') return `${verdict.correct ? A.correct : A.notQuite}${A.join}${SPEAK_MORE.wordsRight(verdict.wordsRight ?? 0, step.words.length)}`
  if (verdict.partial) return A.partial(verdict.score)
  if (verdict.correct) return verdict.score !== undefined ? A.correctScore(verdict.score) : A.correct
  const parts: string[] = [A.notQuite]
  if (verdict.pinyinFault) parts.push(LESSON_PICK_FAULT[verdict.pinyinFault])
  if (step.type === 'match-pairs') {
    if (verdict.mistakes) parts.push(A.wrongPairings(verdict.mistakes))
  } else if (verdict.expected) {
    parts.push(A.answerIs(verdict.expected))
  }
  if (verdict.nearMiss) parts.push(A.nearMiss)
  if (heartNote) parts.push(heartNote) // e.g. "Heart cracked. 9 tries left."
  return parts.join(A.join)
}
