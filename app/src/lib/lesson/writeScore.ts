// Pure scoring for guided-lesson handwriting (no DB, no DOM). Used by the runner (XP) and writeResult.ts (SRS, mastery).
// Exports: WRITE_REPS, QUALIFY_UNASSISTED, QUALIFY_MEAN_MISTAKES, DEMO_REP_MISTAKES, repMistakes, summarizeReps,
// qualifiedWrite, gradeCharacter, matchOutcomes, gradeWordWriting, WriteCharOutcome, repsStrokes, qualifyMeanMistakes.
// Thresholds scale with the character's stroke count (carried on each rep, lib/strokeAllowance.ts).
import { Rating, type Grade } from 'ts-fsrs'
import type { WriteRep } from './steps.ts'
import { reliableMaxMistakes, writingThresholds } from '../strokeAllowance.ts'

/** Completed reps a character needs in one guided run. */
export const WRITE_REPS = 5
/** A character qualifies with at least this many unassisted reps... */
export const QUALIFY_UNASSISTED = 3
/** ...and at most this many mistakes per rep on average (the base; dense characters allow their stroke allowance: qualifyMeanMistakes). */
export const QUALIFY_MEAN_MISTAKES = 2

/** The character's stroke count as recorded on its reps (undefined for runs saved before reps carried it). */
export const repsStrokes = (reps: readonly WriteRep[]): number | undefined => reps.find((r) => typeof r.strokes === 'number' && r.strokes > 0)?.strokes

/** Mean mistakes per rep allowed for a qualified write: 2, or the character's stroke allowance when larger. */
export const qualifyMeanMistakes = (strokes?: number): number => Math.max(QUALIFY_MEAN_MISTAKES, reliableMaxMistakes(strokes))
/** An assisted rep (the learner pressed "Show me" after rep 1, or "Show next stroke") counts as at least this many mistakes when rating the card. */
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
    qualified: count > 0 && unassisted >= QUALIFY_UNASSISTED && meanMistakes <= qualifyMeanMistakes(repsStrokes(reps)),
  }
}

/** A finished character counts for XP and mastery: >= 3 reps unassisted and mean mistakes per rep <= max(2, stroke allowance). */
export const qualifiedWrite = (reps: readonly WriteRep[]): boolean => summarizeReps(reps).qualified

/**
 * The card rating one character earns (guided outline, so never Easy): effective mistakes per rep
 * (an assisted rep counts as at least DEMO_REP_MISTAKES) averaged and rounded, against the traced thresholds of
 * lib/grading.ts gradeWriting for the character's stroke count: <= max(2, allowed) Good, <= max(5, 2 x allowed) Hard,
 * more Again (unknown stroke count: <= 2 Good, 3-5 Hard).
 */
export function gradeCharacter(reps: readonly WriteRep[]): Grade {
  if (!reps.length) return Rating.Again
  const mean = reps.reduce((n, r) => n + (r.assisted ? Math.max(repMistakes(r), DEMO_REP_MISTAKES) : repMistakes(r)), 0) / reps.length
  const m = Math.round(mean)
  const t = writingThresholds(repsStrokes(reps), true)
  return m <= t.good ? Rating.Good : m <= t.hard ? Rating.Hard : Rating.Again
}

export interface WriteCharOutcome { char: string; reps: readonly WriteRep[]; skipped?: boolean }

/**
 * The outcome of each selected position, matched in order: the k-th occurrence of a character in `selected` takes the
 * k-th outcome for that character (謝謝: the first 謝 result, then the second). undefined where none is left.
 */
export function matchOutcomes<T extends WriteCharOutcome>(selected: readonly string[], outcomes: readonly T[]): (T | undefined)[] {
  const used = new Map<string, number>()
  return selected.map((c) => {
    const k = used.get(c) ?? 0
    used.set(c, k + 1)
    return outcomes.filter((o) => o.char === c)[k]
  })
}

/**
 * The word's writing rating: its worst character position. null when the word cannot be rated yet
 * (no characters, a skipped or unfinished character). `reps` is the step's reps (fewer for long words).
 */
export function gradeWordWriting(selected: readonly string[], outcomes: readonly WriteCharOutcome[], reps = WRITE_REPS): Grade | null {
  if (!selected.length) return null
  let worst: Grade = Rating.Good
  for (const o of matchOutcomes(selected, outcomes)) {
    if (!o || o.skipped || o.reps.length < reps) return null
    const g = gradeCharacter(o.reps)
    if (g < worst) worst = g
  }
  return worst
}
