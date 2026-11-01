// Character mastery from the standalone Writing exercise (components/exercises/Write.tsx).
// The guided lesson's write step judges a character over five reps (lib/lesson/writeScore.ts: enough
// unassisted reps and a low mean). The standalone exercise has ONE pass per character, so the rule here is the
// single-pass reading of the same thing: qualified = no stroke demo and at most QUALIFY_MISTAKES stroke
// mistakes; assisted = the demo was used. Differences: no rep count, and tracing over the guide counts the
// same as a blank square (the guided step is always traced). Mastery counts a pass day once, so a lesson
// write and an exercise write on the same day never add up (lib/mastery.ts charLevelAfter).
import { recordCharEvidence, type MasteryRecord } from './mastery'

export const QUALIFY_MISTAKES = 2

export interface WriteEvidence { qualified: boolean; assisted: boolean }

/** Pure: what one finished character says about the learner's writing. */
export function evidenceFromAttempt(a: { mistakes: number; demo: boolean }): WriteEvidence {
  return { qualified: !a.demo && a.mistakes <= QUALIFY_MISTAKES, assisted: a.demo }
}

/** Best effort: never throws into the exercise. */
export async function recordStandaloneCharEvidence(
  char: string, a: { mistakes: number; demo: boolean }, now = new Date(),
): Promise<MasteryRecord | null> {
  try {
    return await recordCharEvidence(char, evidenceFromAttempt(a), now)
  } catch {
    return null
  }
}
