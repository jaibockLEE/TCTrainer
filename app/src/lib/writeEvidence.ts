// Character mastery from the standalone Writing exercise (components/exercises/Write.tsx).
// The guided lesson's write step judges a character over five reps (lib/lesson/writeScore.ts: enough
// unassisted reps and a low mean). The standalone exercise has ONE pass per character, so the rule here is the
// single-pass reading of the same thing: qualified = no stroke demo and at most reliableMaxMistakes(strokes) stroke
// mistakes (QUALIFY_MISTAKES = 2, or the character's stroke allowance when larger: lib/strokeAllowance.ts);
// assisted = the demo was used. Differences: no rep count, and tracing over the guide counts the
// same as a blank square (the guided step is always traced). Mastery counts a pass day once, so a lesson
// write and an exercise write on the same day never add up (lib/mastery.ts charLevelAfter).
import { recordCharEvidence, type MasteryRecord } from './mastery'
import { BASE_RELIABLE_MISTAKES, reliableMaxMistakes } from './strokeAllowance'

export const QUALIFY_MISTAKES = BASE_RELIABLE_MISTAKES

export interface WriteEvidence { qualified: boolean; assisted: boolean }

/** Pure: what one finished character says about the learner's writing (`strokes` unknown → at most 2 mistakes). */
export function evidenceFromAttempt(a: { mistakes: number; demo: boolean; strokes?: number }): WriteEvidence {
  return { qualified: !a.demo && a.mistakes <= reliableMaxMistakes(a.strokes), assisted: a.demo }
}

/** Best effort: never throws into the exercise. */
export async function recordStandaloneCharEvidence(
  char: string, a: { mistakes: number; demo: boolean; strokes?: number }, now = new Date(),
): Promise<MasteryRecord | null> {
  try {
    return await recordCharEvidence(char, evidenceFromAttempt(a), now)
  } catch {
    return null
  }
}
