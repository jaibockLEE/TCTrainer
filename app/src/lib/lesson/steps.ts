// Guided-lesson step union: every step is a fully resolved, JSON-serializable
// object, whether authored (LessonFile.steps) or generated (buildPlan).
// Exports (types only): Phase, TeachStep, VocabMode, ExerciseStep, PlanStep, AuthoredStep.
import type { Block, ClipRef, FreeGroup, Seg } from './types.ts'

export type Phase = Block   // where in the run a step is placed

interface StepBase {
  /** Stable within a plan: `${type}:${ref}`; a requeued copy keeps the id and bumps `attempt`. */
  id: string
  phase: Phase
  /** 0 on first showing; incremented each time it is requeued after a mistake. */
  attempt: number
  /**
   * Set on a copy asked in the "Fix your mistakes" section at the end of the run: its place in that section (1, 2, ...).
   * Never on plan steps; runs saved before the section have none (resume.ts numbers their retries).
   */
  fix?: number
  /** Optional authored explanation shown in the feedback sheet after answering. */
  explain?: string
}

// ---- Teaching steps: no grading, no hearts, no requeue -------------------
export type TeachStep =
  | (StepBase & { type: 'intro-vocab'; wordIds: string[]; note?: string })
  | (StepBase & { type: 'intro-text'; title: string; body: string[]; image?: string })
  | (StepBase & { type: 'intro-grammar'; grammarId: string })
  /** `again`: the second listen-through that older plans put before their speak-line steps (not gated, English hidden at first). New plans no longer make it; saved runs still play it. */
  | (StepBase & { type: 'dialogue'; dialogueId: string; again?: boolean })

// ---- Exercise steps ------------------------------------------------------
export type VocabMode = 'hanzi-meaning' | 'hanzi-pinyin' | 'meaning-hanzi' | 'audio-meaning' | 'audio-pinyin' | 'audio-hanzi'

export type ExerciseStep =
  /**
   * `pick: 'tiles'` (generated plans, pinyin answers only: modes hanzi-pinyin / audio-pinyin): the answer is BUILT from `options`,
   * a bank of TONELESS syllable tiles ("ye", "shi", ...: the word's own plus look-alike distractors, a repeated syllable as many
   * times as it occurs), each given a tone 1-5; `answer` is the full pinyin with tone marks. Without it (authored steps, runs
   * saved before this) `options` are toned pinyin and a tap on one is the answer.
   * `drill: true`: the one-by-one drill of a word just introduced (right after its intro card): never trimmed, never
   * reordered, a wrong answer repeats at once. Its id is `vocab-choice:<wordId>:drill-<mode>`.
   */
  | (StepBase & { type: 'vocab-choice'; wordId: string; mode: VocabMode; options: string[]; answer: string; pick?: 'tiles'; drill?: true })
  | (StepBase & { type: 'match-pairs'; pairs: { id: string; left: string; right: string }[]; rightKind: 'pinyin' | 'english' })
  | (StepBase & { type: 'cloze'; lineId?: string; segs: Seg[]; blank: number; options: string[]; english: string; audio?: ClipRef; tts?: string })
  | (StepBase & { type: 'word-order'; lineId?: string; prompt: { english: string } | { audio: ClipRef; tts?: string };
      answer: Seg[]; bank: Seg[]; accept?: string[]
      /** Items of `answer` (tile index ranges) also accepted in any order among themselves (lib/lesson/freeOrder.ts). Never on the audio prompt. */
      free?: FreeGroup[] })
  | (StepBase & { type: 'listen-pick'; lineId: string; audio?: ClipRef; tts?: string; ask: 'line' | 'translation';
      options: { hanzi: string; pinyin: string; english: string }[]; answerIndex: number })
  | (StepBase & { type: 'translate-choice'; lineId: string; hanzi: string; pinyin: string; options: string[]; answer: string })
  | (StepBase & { type: 'comprehension'; dialogueId: string; question: string; options: string[]; answerIndex: number; lineRefs?: string[] })
  /**
   * `hidden: true` = "Repeat after me": the line is heard but its text is hidden as word blanks (one per seg of `segs`, or per
   * character) that fill in as the words are heard; revealing it costs the XP (hintsUsed). Graded like any speak-line.
   * `wordId` = "Repeat after me" for a WORD (always with `hidden`): its audio is the word's recording (lib/audio.ts playWord),
   * one blank per character; `lineId` is `word:<wordId>`. `read: true` = "Read this sentence aloud": the hanzi only (the
   * pinyin behind a free "Show pinyin", the English after the answer), nothing plays by itself (the learner may play it).
   */
  | (StepBase & { type: 'speak-line'; lineId: string; hanzi: string; pinyin: string; english: string; audio?: ClipRef; tts?: string; hidden?: true; segs?: Seg[]; wordId?: string; read?: true })
  /** "Say it in Chinese": a round of 3-6 words (lib/speech/wordRound.ts), each card showing the English. Id: `speak-words:<first wordId>`. */
  | (StepBase & { type: 'speak-words'; words: { wordId: string; hanzi: string; pinyin: string; english: string }[] })

// ---- Writing practice: graded by completed reps, never right/wrong ---------
/** One finished trace of a character: stroke mistakes made, and whether the learner ASKED for help ("Show me" / "Show next stroke"). "Show me" in rep 1 is not help (watching the stroke order once before the first trace). */
export interface WriteRep {
  mistakes: number
  assisted: boolean
  /** The character's stroke count when it was known (more strokes allow more mistakes: lib/strokeAllowance.ts). Runs saved before it have none: the old fixed thresholds apply. */
  strokes?: number
}

/**
 * Write a whole word `reps` times: each rep writes `chars` in order (a guide outline for each), then the next rep
 * starts. A one-character word has one char. The guide outline is always shown. No hearts, never requeued, may be
 * skipped. Id: `write-word:${wordId}`. (Runs saved before whole-word reps hold `write-char` steps; resume.ts converts them.)
 * `chars` are positions, not distinct characters: 謝謝 has chars ['謝', '謝'] and each is written every rep.
 * `form`/`fixed` (optional; absent when every character is written, and in runs saved before them): the whole word and
 * the positions in it that have no stroke data, shown already filled (lib/lesson/writePos.ts writeSlots).
 */
export type WriteStep = StepBase & { type: 'write-word'; wordId: string; chars: string[]; reps: number; form?: string; fixed?: number[] }

export type PlanStep = TeachStep | ExerciseStep | WriteStep
/** What may appear in LessonFile.steps: authored exercises whose options are written out. */
export type AuthoredStep = Extract<ExerciseStep, { type: 'cloze' | 'word-order' | 'comprehension' | 'translate-choice' | 'vocab-choice' }>
