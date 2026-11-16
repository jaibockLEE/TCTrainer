// Combo: consecutive right answers in a guided lesson run or a practice session, celebrated at every COMBO_EVERY-th
// (5, 10, 15 ...) with a short badge (components/ComboBadge.tsx). Pure. Exports: COMBO_EVERY, ComboOutcome, nextCombo,
// comboOf, outcomeOfResult.
//
// Outcomes: 'right' adds one; 'wrong' starts again from 0; 'neutral' changes nothing. Neutral is an answer that is not
// judged yet or only partly: a nearly right first try ("So close!", which records nothing anyway) and a speaking answer
// with partial credit.

export const COMBO_EVERY = 5

export type ComboOutcome = 'right' | 'wrong' | 'neutral'

/** The combo after one more answer, and whether this answer reached a multiple of COMBO_EVERY. */
export function nextCombo(count: number, outcome: ComboOutcome): { count: number; celebrate: boolean } {
  const before = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  if (outcome === 'neutral') return { count: before, celebrate: false }
  if (outcome === 'wrong') return { count: 0, celebrate: false }
  const after = before + 1
  return { count: after, celebrate: after % COMBO_EVERY === 0 }
}

/** How a guided-lesson answer (runner.ts StepResult) counts: right, partial credit (neutral) or wrong. */
export const outcomeOfResult = (r: { correct: boolean; partial?: true }): ComboOutcome => (r.correct ? 'right' : r.partial ? 'neutral' : 'wrong')

/** The combo at the end of a list of guided-lesson answers (so a resumed run keeps its combo). */
export function comboOf(results: readonly { correct: boolean; partial?: true }[]): number {
  return results.reduce((n, r) => nextCombo(n, outcomeOfResult(r)).count, 0)
}
