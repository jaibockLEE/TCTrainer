// What a screen reader hears when a guided-lesson answer is graded (A14). The feedback sheet is a plain group that
// is read only when the user navigates to it, so the same facts go through the polite live region as well.
import { PICK_FAULT_NOTE } from '../pinyinPick.ts'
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
  if (verdict.partial) return `Almost there. Score ${verdict.score}. Partial credit, and no heart lost.`
  if (verdict.correct) return verdict.score !== undefined ? `Correct. Score ${verdict.score}.` : 'Correct.'
  const parts = ['Not quite.']
  if (verdict.pinyinFault) parts.push(PICK_FAULT_NOTE[verdict.pinyinFault])
  if (step.type === 'match-pairs') {
    if (verdict.mistakes) parts.push(`${verdict.mistakes} wrong pairing${verdict.mistakes === 1 ? '' : 's'}.`)
  } else if (verdict.expected) {
    parts.push(`The answer is ${verdict.expected}.`)
  }
  if (verdict.nearMiss) parts.push('Right words, wrong order.')
  if (heartNote) parts.push(heartNote) // e.g. "Heart cracked. 9 tries left."
  return parts.join(' ')
}
