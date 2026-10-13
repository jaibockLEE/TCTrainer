// How the app grades each answer for the scheduler, so students never have to
// rate themselves. Easy is never given automatically: it stretches the next
// interval a lot, and a guessed Easy makes words easy to forget.
import { Rating, type Grade } from 'ts-fsrs'

/** A right answer that took longer than this is graded Hard (it was shaky). */
export const SLOW_ANSWER_MS = 8000
/** Flashcards: thinking longer than this before flipping counts as shaky. */
export const SLOW_RECALL_MS = 8000

/** Multiple choice: wrong → Again, right but slow → Hard, right → Good. */
export function gradeChoice(correct: boolean, answerMs: number): Grade {
  if (!correct) return Rating.Again
  return answerMs > SLOW_ANSWER_MS ? Rating.Hard : Rating.Good
}

/** Flashcards: "Not yet" → Again; "Knew it" → Good, or Hard after a long think. */
export function gradeFlashcard(knew: boolean, thinkMs: number): Grade {
  if (!knew) return Rating.Again
  return thinkMs > SLOW_RECALL_MS ? Rating.Hard : Rating.Good
}

export interface SpeakResult {
  /** Tone-checked syllables right / checked (checked = 0 when nothing could be checked). */
  tonesRight: number
  tonesChecked: number
  /** Speech recognition's verdict, if the student used it. */
  recognized?: boolean
  /** Recordings made for this card (a right answer after a retry is shakier). */
  attempts: number
  /** The student revealed the pronunciation before speaking. */
  usedHint: boolean
}

/**
 * Speaking: all tones right → Good, at least half → Hard, fewer → Again.
 * Speech recognition hearing a different word → Again. Needing the
 * pronunciation shown, or a second try, lowers Good to Hard.
 * Undefined when there's nothing to judge (no recording, or neutral tones only).
 */
export function gradeSpeaking(r: SpeakResult): Grade | undefined {
  let grade: Grade | undefined
  if (r.tonesChecked > 0) {
    grade = r.tonesRight === r.tonesChecked ? Rating.Good : r.tonesRight * 2 >= r.tonesChecked ? Rating.Hard : Rating.Again
  }
  if (r.recognized === false) grade = Rating.Again
  else if (grade === undefined && r.recognized) grade = Rating.Good
  if (grade === Rating.Good && (r.usedHint || r.attempts > 1)) grade = Rating.Hard
  return grade
}

export interface WriteResult {
  /** Characters that were stroke-checked. */
  checked: number
  mistakes: number
  /** The student watched the stroke demo. */
  usedDemo: boolean
  /** A new word, written over a faint outline. */
  tracing: boolean
}

/**
 * Writing: tracing is for learning, so it's graded gently; from memory it's
 * stricter. Watching the stroke demo → Again. Undefined when no character
 * could be checked (no stroke data).
 */
export function gradeWriting(r: WriteResult): Grade | undefined {
  if (r.checked === 0) return undefined
  if (r.usedDemo) return Rating.Again
  const perChar = r.mistakes / r.checked
  if (r.tracing) return perChar <= 2 ? Rating.Good : Rating.Hard
  return perChar === 0 ? Rating.Good : perChar <= 1 ? Rating.Hard : Rating.Again
}

/** "10 minutes", "3 days": for telling the student when a word comes back. */
export function describeInterval(ms: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  const min = Math.max(1, Math.round(ms / 60000))
  if (min < 60) return unit(min, 'minute')
  const h = Math.round(min / 60)
  if (h < 24) return unit(h, 'hour')
  const d = Math.round(h / 24)
  if (d < 31) return unit(d, 'day')
  const mo = Math.round(d / 30)
  if (mo < 12) return unit(mo, 'month')
  return unit(Math.round(d / 365), 'year')
}
