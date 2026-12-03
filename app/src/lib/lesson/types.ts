// Guided-lesson content schema: the shape of public/lessons/<book>-<lesson>.json.
// Pure types plus LESSON_SCHEMA; no runtime dependencies (Node can import it).
// Exports: LESSON_SCHEMA, ClipRef, AudioTrack, FreeGroup, Seg, Speaker, DialogueLine,
// Dialogue, GrammarExample, GrammarNote, IntroCard, Block, GenerateConfig, LessonFile.
// Step types live in steps.ts; the validator in validate.ts.
import type { AuthoredStep } from './steps.ts'

export const LESSON_SCHEMA = 1

/** A span of a named audio track, in seconds. */
export interface ClipRef { track: string; start: number; end: number }

export interface AudioTrack {
  /** Path under public/, e.g. "lessons/audio/4-5-text.mp3". Must be inside lessons/audio/ (see 1.4). */
  src: string
  /** Total seconds; build script checks every ClipRef end <= duration. */
  duration: number
  bytes: number
}

/**
 * Word-order questions: items of a sentence that may be placed in any order among themselves ("我哥哥和我" = "我和我哥哥").
 * Each item is a range [start, end) (start inclusive, end exclusive) of the line's segs (of a word-order step's answer tiles
 * on the step). Everything outside the items, the 、 / 和 between them included, stays in place. At least 2 items, ranges
 * in bounds, non-empty and not overlapping (also across groups). Lists are decided by hand: scripts/word-order-free.mjs.
 */
export interface FreeGroup { items: [number, number][] }

/** One word-sized chunk of a sentence. Chinese has no spaces, so segmentation is authored. */
export interface Seg {
  /** Hanzi (or punctuation: then `p` is ""). */
  h: string
  /** Pinyin with tone marks for this chunk, syllables joined without spaces if >1 e.g. "yèshì". */
  p: string
  /** Set when the chunk is a vocabulary word of this or an earlier lesson (words.json id). */
  wordId?: string
}

export interface Speaker {
  name: { zh: string; pinyin: string; en: string }
  /** Which side the bubble sits on. */
  side: 'left' | 'right'
}

export interface DialogueLine {
  /** Unique in the lesson, e.g. "d1-3". */
  id: string
  speaker: string // key into Dialogue.speakers
  hanzi: string
  pinyin: string // whole line, space-separated words, as printed in the book
  english: string
  /** Segmentation. join(h) must equal hanzi (build script checks). Required for cloze / word-order / speak. */
  segs?: Seg[]
  /** Word-order (English prompt only): groups of segs whose items are accepted in any order. See FreeGroup. */
  free?: FreeGroup[]
  audio?: ClipRef
  /** Text to give TTS when there is no clip, if `hanzi` is misread (cf. data/speech-overrides.json). */
  tts?: string
  /** Set false to keep the line out of generated exercises (too long, idiom, etc.). Default true. */
  practice?: boolean
}

export interface Dialogue {
  id: string // "d1"
  title?: { zh: string; en: string }
  /** One-line English scene setting shown above the bubbles. */
  setting?: string
  speakers: Record<string, Speaker>
  lines: DialogueLine[]
}

export interface GrammarExample {
  hanzi: string; pinyin: string; english: string
  segs?: Seg[]
  /** Word-order groups over this example's own `segs` (an example without segs uses its line's `free`). See FreeGroup. */
  free?: FreeGroup[]
  audio?: ClipRef
  /** If the example is a dialogue line, its id (audio/segs then come from the line). */
  lineRef?: string
  /** Which side of a call/response this example is: 'A' calls, 'B' answers. Set together with `exchange`. */
  turn?: 'A' | 'B'
  /** Examples of one note that share an exchange number are one call/response (consecutive, shown as a small dialogue). */
  exchange?: number
}

export interface GrammarNote {
  id: string // "g1"
  title: { zh?: string; en: string }
  /** Pattern formula shown large, e.g. "不管 + Q-word / A還是B，都 + V". */
  pattern: string
  /** Paragraphs; **bold** and nothing else is interpreted. */
  explanation: string[]
  examples: GrammarExample[]
  /** Common mistake / contrast, shown in a warning-colored box. */
  watchOut?: string
  /** Hanzi fragments to bold in the examples (e.g. ['不但', '而且']). Used instead of the literal Chinese of `pattern`;
   *  needed when the pattern has none, or when its literal text is wider than the grammar point. [] = mark nothing. */
  highlight?: string[]
}

/** Cards shown before any question. */
export type IntroCard =
  | { kind: 'vocab'; wordIds: string[]; note?: string }          // 3-4 words, each with a play button
  | { kind: 'text'; title: string; body: string[]; image?: string } // culture/context blurb
  | { kind: 'grammar'; grammarId: string }
  | { kind: 'dialogue'; dialogueId: string }

export type Block = 'vocab' | 'write' | 'dialogue' | 'grammar' | 'speak'

export interface GenerateConfig {
  /** Order of practice blocks. Default ['vocab','write','dialogue','grammar','speak']; a flow without 'write' has no handwriting. */
  flow?: Block[]
  /** Hard cap on graded steps in one run. Default 36. */
  maxExercises?: number
  /** Words per intro-vocab card. Default 4. */
  introBatch?: number
  /** Speak-line steps to include (short practice-able lines and grammar examples, placed through the run; see generate.ts placeSpeak). Default SPEAK_LINES (6). */
  speakLines?: number
  /** Word ids that must never appear as a distractor (near-synonyms of an answer). */
  neverDistract?: string[]
}

export interface LessonFile {
  schema: typeof LESSON_SCHEMA
  /** lessonKey(book, lesson), e.g. "4-5" */
  id: string
  book: number
  lesson: number
  title: { zh: string; pinyin: string; en: string }
  /** Shown on the start screen. */
  blurb?: string
  estMinutes: number
  audio?: { tracks: Record<string, AudioTrack> }
  intro: IntroCard[]
  dialogues: Dialogue[]
  grammar: GrammarNote[]
  /** Hand-written steps only. Generated ones are never stored here. */
  steps?: AuthoredStep[]
  generate?: GenerateConfig
}
