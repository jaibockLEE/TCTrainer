// Combo: consecutive right answers in a guided lesson run or a practice session, celebrated at every COMBO_EVERY-th
// (5, 10, 15 ...) with a big centred moment (components/ComboBadge.tsx), and shown as fire on the session's progress bar
// (components/FireBar.tsx). Pure. Exports: COMBO_EVERY, ComboOutcome, nextCombo, comboOf, outcomeOfResult, FIRE_START,
// FIRE_TIERS, FireName, Fire, fireOf.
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

// ---- Fire on the progress bar ----------------------------------------------------------------------------------------
// From the 3rd right answer in a row the bar burns (2 in a row happens all the time by chance; 3 is a real run, and it
// leaves two answers of yellow before the first celebration at 5). The hue climbs one tier at every celebration, so each
// big moment brings a new colour: yellow 3-4, orange 5-9, red 10-14, purple 15-19, blue 20 and up. Every tier also burns
// harder: a faster pulse, a stronger glow and a taller flicker (level 1..5). A wrong answer puts the bar back to normal.

/** The first streak that sets the bar on fire. */
export const FIRE_START = 3

export type FireName = 'yellow' | 'orange' | 'red' | 'purple' | 'blue'

/** Tiers in order: the streak where each one starts. */
export const FIRE_TIERS: readonly { from: number; name: FireName }[] = [
  { from: FIRE_START, name: 'yellow' },
  { from: 5, name: 'orange' },
  { from: 10, name: 'red' },
  { from: 15, name: 'purple' },
  { from: 20, name: 'blue' },
]

export interface Fire {
  /** 0 = not burning, 1..5 = the tier (and its intensity step). */
  level: number
  name: FireName | null
  /** One pulse of the bar's glow, in ms (shorter = more intense). */
  pulseMs: number
  /** Peak opacity of the glow around the bar (0..1). */
  glow: number
  /** How far the flicker stretches (1 = none). */
  flicker: number
}

const PULSE_MS = [0, 1600, 1300, 1000, 800, 600]
const GLOW = [0, 0.35, 0.5, 0.65, 0.8, 0.95]
const FLICKER = [1, 1.15, 1.3, 1.45, 1.6, 1.8]

/** How the bar burns at a streak of right answers in a row. */
export function fireOf(streak: number): Fire {
  const n = Number.isFinite(streak) && streak > 0 ? Math.floor(streak) : 0
  let level = 0
  FIRE_TIERS.forEach((t, i) => { if (n >= t.from) level = i + 1 })
  return { level, name: level ? FIRE_TIERS[level - 1].name : null, pulseMs: PULSE_MS[level], glow: GLOW[level], flicker: FLICKER[level] }
}
