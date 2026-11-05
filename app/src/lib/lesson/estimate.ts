// "~N steps" on the lesson page and list: an estimate of the questions in a first run of a lesson (a learner with no words
// known yet), computed when the lesson index is built (scripts/build-lessons.mjs). Pure, no imports, so Node can load it.
// Exports: estimateSteps. A unit test checks it against the real planner (estimate.test.ts).

/**
 * Steps a first run asks: one drill per new word (see generate.ts DRILL_MODE) plus the other questions, which the planner
 * trims to `cap` (default 36, GenerateConfig.maxExercises). Teaching cards and writing steps are not counted, as in
 * "step N of M" on the lesson screen.
 * `words`: the lesson's word list (a word listed twice, same hanzi and meaning, is one). `lines`: practice-able dialogue
 * lines. `authored`: hand-written steps.
 */
export function estimateSteps(o: { words: readonly { hanzi: string; english: string }[]; lines: number; authored?: number; cap?: number }): number {
  const drills = new Set(o.words.map((w) => `${w.hanzi}|${w.english}`)).size
  const cap = o.cap ?? 36
  const others = Math.min(cap, (o.authored ?? 0) + 2 * o.words.length + 2 * Math.min(o.lines, 12) + 4)
  return drills + others
}
