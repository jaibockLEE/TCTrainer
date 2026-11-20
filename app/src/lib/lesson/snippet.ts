// The "source" of a comprehension question: the dialogue lines it asks about, shown with the question so a learner
// never has to answer about a text or a recording they cannot see or hear (owner rule; cf. Duolingo Stories).
// Pure, unit-tested (snippet.test.ts). Exports: SNIPPET_MAX, isWhoSaid, comprehensionSnippet, SnippetLine, Snippet.
import type { ExerciseStep } from './steps.ts'
import type { Dialogue, DialogueLine, LessonFile } from './types.ts'

/** At most this many lines in the snippet (the asked lines win over context lines). */
export const SNIPPET_MAX = 3

type Comp = Pick<Extract<ExerciseStep, { type: 'comprehension' }>, 'id' | 'dialogueId' | 'lineRefs'>

/** Generated "Who said …?" questions (lib/lesson/generate.ts whoSaid): ids `comprehension:who-<line>` (a `~n` suffix when repeated). */
export const isWhoSaid = (step: Pick<Comp, 'id'>) => step.id.startsWith('comprehension:who-')

export interface SnippetLine {
  line: DialogueLine
  /** Position in the dialogue (0-based). */
  index: number
  /** One of the lines the question is about (highlighted). */
  asked: boolean
  /** "Who said …?" before grading: the speaker of the asked line stays hidden (it is the answer). */
  hideSpeaker: boolean
  /** Lines were left out before this one (a "…" marker). */
  gapBefore: boolean
}

export interface Snippet {
  dialogue: Dialogue
  /** The snippet: the asked lines with a little context, in dialogue order. */
  lines: SnippetLine[]
  /** The whole dialogue, marked the same way (for "Show the whole dialogue"). */
  all: SnippetLine[]
  /** The snippet already is the whole dialogue (no disclosure needed). */
  whole: boolean
  whoSaid: boolean
}

/**
 * The lines to show with a comprehension step: the referenced lines plus the line before the first of them (so the
 * exchange makes sense), at most SNIPPET_MAX; for "Who said …?" the lines before and after the asked one (its speaker is
 * hidden until `graded`). Without usable lineRefs it is the start of the dialogue, with "Show the whole dialogue" to see
 * the rest. Null when the dialogue is missing or empty.
 */
export function comprehensionSnippet(lesson: Pick<LessonFile, 'dialogues'>, step: Comp, graded = false, max = SNIPPET_MAX): Snippet | null {
  const dialogue = lesson.dialogues.find((d) => d.id === step.dialogueId)
  if (!dialogue || dialogue.lines.length === 0) return null
  const n = dialogue.lines.length
  const whoSaid = isWhoSaid(step)
  const refs = [...new Set((step.lineRefs ?? []).map((id) => dialogue.lines.findIndex((l) => l.id === id)).filter((i) => i >= 0))].sort((a, b) => a - b)
  const asked = new Set(refs)

  let picked: number[]
  if (!refs.length) {
    picked = Array.from({ length: Math.min(max, n) }, (_, i) => i)
  } else {
    // The asked lines first (the earliest ones if there are too many), then context in order of usefulness.
    picked = refs.slice(0, max)
    const first = picked[0]
    const last = picked[picked.length - 1]
    const context = whoSaid ? [first - 1, last + 1] : [first - 1, last + 1, first - 2]
    for (const i of context) {
      if (picked.length >= max) break
      if (i >= 0 && i < n && !picked.includes(i)) picked.push(i)
    }
    picked.sort((a, b) => a - b)
  }

  const mark = (index: number, gapBefore: boolean): SnippetLine => ({
    line: dialogue.lines[index], index, asked: asked.has(index), hideSpeaker: whoSaid && !graded && asked.has(index), gapBefore,
  })
  const lines = picked.map((index, k) => mark(index, k > 0 && index !== picked[k - 1] + 1))
  const all = dialogue.lines.map((_, i) => mark(i, false))
  return { dialogue, lines, all, whole: picked.length === n, whoSaid }
}
