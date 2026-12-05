// Guided-lesson scoring constants and XP rules. Pure; no DOM, erasable syntax only.
// Exports: HEARTS, MAX_RETRIES, XP_CORRECT, XP_SPEAK, XP_RETRY, XP_COMPLETION, XP_FLAWLESS,
// XP_WRITE_CHAR, writeXpFor, heartCostFor, xpFor, bonusXp, applyRepeatDiscount, repeatFactor, REPEAT_FACTORS, Bonus.
import { xpForScore } from '../speech/score'
import type { ExerciseStep, PlanStep } from './steps.ts'

/** Hearts per run (local to the run, no refill). */
export const HEARTS = 5
/** A wrong step is requeued at most this many times (so at most 3 showings). */
export const MAX_RETRIES = 2
/** XP for a first-try correct answer. */
export const XP_CORRECT = 10
/** XP for a first-try pass on a speak-line step. */
export const XP_SPEAK = 15
/** XP per word said right at once in the "Say it in Chinese" round (half for a word right on its second try). */
export const XP_SPEAK_WORD = 5
/** XP for a first-try correct answer in a new word's drill (two short questions per word, so each pays less than a regular step). */
export const XP_DRILL = 5
/** XP for a correct answer on a requeued retry. */
export const XP_RETRY = 4
/** Bonus for finishing the run. */
export const XP_COMPLETION = 20
/** Extra bonus when there were no wrong answers and no hearts were lost. */
export const XP_FLAWLESS = 10

/** XP for a qualified character in the writing step (once per character per local day). */
export const XP_WRITE_CHAR = 6

/** Hearts a wrong answer costs: speak-line and write-word never cost one, everything else (match-pairs included) at most one. */
export function heartCostFor(step: { type: ExerciseStep['type'] | PlanStep['type'] }): 0 | 1 {
  return step.type === 'speak-line' || step.type === 'speak-words' || step.type === 'write-word' ? 0 : 1
}

/** XP for finishing a character: XP_WRITE_CHAR when it qualified and has not paid today, else 0. */
export function writeXpFor(qualified: boolean, alreadyPaidToday: boolean): number {
  return qualified && !alreadyPaidToday ? XP_WRITE_CHAR : 0
}

/**
 * XP for a correct answer (or, for a scored speak-line, a partly credited one). A hinted answer (text revealed in a listening step) earns nothing,
 * as if it were wrong, but is not penalised otherwise.
 */
export function xpFor(step: { type: ExerciseStep['type']; drill?: boolean; words?: readonly unknown[] }, attempt: number, hintsUsed = false, speechScore?: number): number {
  if (hintsUsed) return 0
  // The "Say it in Chinese" round: XP_SPEAK_WORD per word, scaled by the round's credit (grade.ts gradeSpeakWords).
  if (step.type === 'speak-words') return Math.round(((step.words?.length ?? 0) * XP_SPEAK_WORD * (speechScore ?? 0)) / 100)
  // A scored speak-line: full XP at a pass, proportional partial XP from PARTIAL_MIN, none below (lib/speech/score.ts xpForScore).
  if (step.type === 'speak-line' && speechScore !== undefined) return xpForScore(speechScore, XP_SPEAK)
  if (attempt > 0) return step.drill ? Math.min(XP_RETRY, XP_DRILL) : XP_RETRY
  if (step.drill) return XP_DRILL
  return step.type === 'speak-line' ? XP_SPEAK : XP_CORRECT
}

export interface Bonus { completion: number; flawless: number }

/** Completion bonuses; "continue without hearts" removes both. */
export function bonusXp(o: { flawless: boolean; heartsOff: boolean }): Bonus {
  if (o.heartsOff) return { completion: 0, flawless: 0 }
  return { completion: XP_COMPLETION, flawless: o.flawless ? XP_FLAWLESS : 0 }
}

/** Share of XP a run earns after `priorRuns` earlier runs of the same lesson on the same local day: 100%, 50%, 25%, then 0. */
export const REPEAT_FACTORS: readonly number[] = [1, 0.5, 0.25]
export function repeatFactor(priorRuns: number): number {
  const n = Math.max(0, Math.floor(priorRuns))
  return n < REPEAT_FACTORS.length ? REPEAT_FACTORS[n] : 0
}

/** A repeat of the same lesson on the same local day earns less XP, rounded. `true` means one earlier run. */
export function applyRepeatDiscount(xp: number, repeatToday: boolean | number): number {
  const prior = repeatToday === true ? 1 : repeatToday === false ? 0 : repeatToday
  return Math.round(xp * repeatFactor(prior))
}
