// Pure scoring for guided-lesson handwriting (no DB, no DOM). Used by the runner (XP) and writeResult.ts (SRS, mastery).
// Exports: WRITE_REPS, QUALIFY_UNASSISTED, QUALIFY_MEAN_MISTAKES, DEMO_REP_MISTAKES, repMistakes, summarizeReps,
// qualifiedWrite, gradeCharacter, gradeWordWriting, WriteCharOutcome.
import { Rating, type Grade } from 'ts-fsrs'
import type { WriteRep } from './steps.ts'

/** Completed reps a character needs in one guided run. */
export const WRITE_REPS = 5
/** A character qualifies with at least this many unassisted reps... */
export const QUALIFY_UNASSISTED = 3
/** ...and at most this many mistakes per rep on average. */
export const QUALIFY_MEAN_MISTAKES = 2
/** An assisted rep (the learner pressed "Show me" / "Show next stroke"; the automatic opening demo does not count) counts as at least this many mistakes when rating the card. */
export const DEMO_REP_MISTAKES = 6

/** Mistakes of a rep, cleaned (integer >= 0). */
export const repMistakes = (r: WriteRep): number => Math.max(0, Math.round(Number.isFinite(r.mistakes) ? r.mistakes : 0))

export interface RepsSummary {
  count: number
  unassisted: number
  /** Any rep had help the learner asked for. */
  assisted: boolean
  /** Mean mistakes per rep as recorded (0 when no reps). */
  meanMistakes: number
  qualified: boolean
}

export function summarizeReps(reps: readonly WriteRep[]): RepsSummary {
  const count = reps.length
  const unassisted = reps.filter((r) => !r.assisted).length
  const meanMistakes = count ? reps.reduce((n, r) => n + repMistakes(r), 0) / count : 0
  return {
    count, unassisted, assisted: unassisted < count, meanMistakes,
    qualified: count > 0 && unassisted >= QUALIFY_UNASSISTED && meanMistakes <= QUALIFY_MEAN_MISTAKES,
  }
}

/** A finished character counts for XP and mastery: >= 3 reps unassisted and mean mistakes per rep <= 2. */
export const qualifiedWrite = (reps: readonly WriteRep[]): boolean => summarizeReps(reps).qualified

/**
 * The card rating one character earns (guided outline, so never Easy): effective mistakes per rep
 * (an assisted rep counts as at least DEMO_REP_MISTAKES) averaged: <= 2 Good, 3-5 Hard, more Again.
 */
export function gradeCharacter(reps: readonly WriteRep[]): Grade {
  if (!reps.length) return Rating.Again
  const mean = reps.reduce((n, r) => n + (r.assisted ? Math.max(repMistakes(r), DEMO_REP_MISTAKES) : repMistakes(r)), 0) / reps.length
  const m = Math.round(mean)
  return m <= 2 ? Rating.Good : m <= 5 ? Rating.Hard : Rating.Again
}

export interface WriteCharOutcome { char: string; reps: readonly WriteRep[]; skipped?: boolean }

/**
 * The word's writing rating: its worst character. null when the word cannot be rated yet
 * (no characters, a skipped or unfinished character).
 */
export function gradeWordWriting(selected: readonly string[], outcomes: readonly WriteCharOutcome[], reps = WRITE_REPS): Grade | null {
  if (!selected.length) return null
  const byChar = new Map(outcomes.map((o) => [o.char, o]))
  let worst: Grade = Rating.Good
  for (const c of selected) {
    const o = byChar.get(c)
    if (!o || o.skipped || o.reps.length < reps) return null
    const g = gradeCharacter(o.reps)
    if (g < worst) worst = g
  }
  return worst
}
