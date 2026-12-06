// "Say the word or sentence after you answer": decides what is spoken once the learner has answered a question, and
// plays it. The decision (`answerSpeech`) is pure and does not depend on the verdict: a right AND a wrong answer hear the
// same Chinese, after the right/wrong sound.
//
// The rule, for every graded answer (guided lessons, Fix your mistakes, Practice by skill, Review, Sentences):
//  1. Exactly one right/wrong sound effect at grading time (lib/sfx.ts; the "Sound effects" setting silences it). A lost
//     heart replaces "wrong" with its own sound. A speaking answer with only partial credit plays "wrong" (it is not a
//     pass, and the lesson's partial-credit sheet already did). Not a verdict, so no sound: "So close!" (one more try),
//     "You already tried this answer" (the same word-order line twice is refused), a skipped speak-line or write step.
//  2. Then, once the sound is over (`SPEAK_AFTER_SFX_MS`, so they never overlap), the relevant Chinese, through the lesson
//     recording when the line has one (the clip player), the word's audio or the computer voice otherwise:
//       vocab-choice (every mode)                      -> the word (also when the question was its audio)
//       cloze / word-order (both prompts) / translate-choice / speak-line -> the whole line
//       listen-pick                                    -> the line it played
//       comprehension                                  -> the asked lines (lineRefs, at most SNIPPET_MAX, in dialogue
//                                                         order), never the whole dialogue; none without lineRefs
//       match-pairs                                    -> nothing more: each word is said at the tap that matches it,
//                                                         and the verdict sound waits for the last one
//       write-word (lesson WriteSheet, practice Write) -> the word
//       practice Choice / CheckedCard / Speak          -> the word
//  3. Continue / Next (or leaving the question any other way) cancels a pending speech and stops one that is playing,
//     so it never runs into the next question's own audio.
// The "Say the word or sentence after you answer" setting (`speakCorrect`, on by default) is the learner's switch for
// step 2; when it is off nothing is said. The "Play audio" setting (`autoplay`) is about a question's own audio when it
// comes up, not about this. The sheet's 🔊 replays the same speech (`replayAnswer`), whatever the setting.
import { playWord } from '../audio'
import { getSettings } from '../settings'
import { WORDS_BY_ID, type Word } from '../vocab'
import type { ClipPlayer } from './clips'
import { SNIPPET_MAX } from './snippet'
import type { ExerciseStep } from './steps'
import type { ClipRef, LessonFile, Seg } from './types'

/** Wait this long after the right/wrong sound starts before speaking: the longest verdict sound is ~0.5 s. */
export const SPEAK_AFTER_SFX_MS = 550

export interface SpokenLine { ref: ClipRef | undefined; text: string }

export type AnswerSpeech =
  | { kind: 'word'; wordId: string }
  | ({ kind: 'line' } & SpokenLine)
  | { kind: 'lines'; lines: SpokenLine[] }

const segsText = (segs: readonly Seg[]) => segs.map((s) => s.h).join('')

function lineOf(lesson: LessonFile, lineId: string | undefined) {
  if (!lineId) return undefined
  for (const d of lesson.dialogues) for (const l of d.lines) if (l.id === lineId) return l
  return undefined
}

/** What to say once `step` was answered (right or wrong: the same), or null for nothing. See the header. */
export function answerSpeech(step: ExerciseStep, lesson: LessonFile): AnswerSpeech | null {
  switch (step.type) {
    case 'vocab-choice':
      return { kind: 'word', wordId: step.wordId }
    case 'cloze': {
      const line = lineOf(lesson, step.lineId)
      return { kind: 'line', ref: step.audio ?? line?.audio, text: step.tts ?? line?.tts ?? segsText(step.segs) }
    }
    case 'word-order': {
      const line = lineOf(lesson, step.lineId)
      const heard = 'audio' in step.prompt ? step.prompt : undefined
      return { kind: 'line', ref: heard?.audio ?? line?.audio, text: heard?.tts ?? line?.tts ?? segsText(step.answer) }
    }
    case 'translate-choice': {
      const line = lineOf(lesson, step.lineId)
      return { kind: 'line', ref: line?.audio, text: line?.tts ?? step.hanzi }
    }
    case 'listen-pick': {
      const line = lineOf(lesson, step.lineId)
      const text = step.tts ?? line?.tts ?? line?.hanzi ?? step.options[step.answerIndex]?.hanzi
      return text ? { kind: 'line', ref: step.audio ?? line?.audio, text } : null
    }
    case 'speak-line': {
      // "Repeat after me" for a word: the word's own recording.
      if (step.wordId) return { kind: 'word', wordId: step.wordId }
      const line = lineOf(lesson, step.lineId)
      return { kind: 'line', ref: step.audio ?? line?.audio, text: step.tts ?? line?.tts ?? step.hanzi }
    }
    case 'comprehension': {
      const d = lesson.dialogues.find((x) => x.id === step.dialogueId)
      if (!d || !step.lineRefs?.length) return null
      const asked = new Set(step.lineRefs)
      const lines = d.lines.filter((l) => asked.has(l.id)).slice(0, SNIPPET_MAX)
      return lines.length ? { kind: 'lines', lines: lines.map((l) => ({ ref: l.audio, text: l.tts ?? l.hanzi })) } : null
    }
    default:
      return null
  }
}

function say(speech: AnswerSpeech, player: ClipPlayer, getWord: (id: string) => Word | undefined) {
  try {
    if (speech.kind === 'word') {
      const w = getWord(speech.wordId)
      if (w) playWord(w)?.catch?.(() => {})
    } else if (speech.kind === 'line') {
      player.play(speech.ref, speech.text).catch(() => {})
    } else {
      player.playSequence(speech.lines, () => {}).catch(() => {})
    }
  } catch { /* audio is best effort */ }
}

/**
 * Speaking questions (speak-line in all its kinds, the "Say it in Chinese" round) play the target only after an answer
 * that is NOT a pass (owner, 2026-12): a pass gets just the right sound (and the Perfect moment). Every other question
 * type says its Chinese after right and wrong answers alike.
 */
export function speaksAfter(step: Pick<ExerciseStep, 'type'>, correct: boolean): boolean {
  return !(correct && (step.type === 'speak-line' || step.type === 'speak-words'))
}

/**
 * Plays `answerSpeech` after an answer when the setting is on (for a speaking question only when it was not a pass:
 * `speaksAfter`). Never throws.
 */
export function speakAnswer(
  step: ExerciseStep,
  lesson: LessonFile,
  player: ClipPlayer,
  enabled: boolean = getSettings().speakCorrect,
  getWord: (id: string) => Word | undefined = (id) => WORDS_BY_ID.get(id),
  correct = false,
): void {
  if (!enabled || !speaksAfter(step, correct)) return
  const speech = answerSpeech(step, lesson)
  if (speech) say(speech, player, getWord)
}

/** The feedback sheet's 🔊: the same speech again (on request, so whatever the setting), or null when there is none. */
export function replayAnswer(step: ExerciseStep, lesson: LessonFile, player: ClipPlayer): (() => void) | null {
  const speech = answerSpeech(step, lesson)
  if (!speech) return null
  if (speech.kind === 'word' && !WORDS_BY_ID.has(speech.wordId)) return null
  return () => { player.stop(); say(speech, player, (id) => WORDS_BY_ID.get(id)) }
}

/** Speaks one correctly matched word (match-pairs). */
export function speakMatchedWord(wordId: string, enabled: boolean = getSettings().speakCorrect): void {
  if (!enabled) return
  const w = WORDS_BY_ID.get(wordId)
  if (!w) return
  try { playWord(w)?.catch?.(() => {}) } catch { /* best effort */ }
}

/** Says a practice word after its right/wrong sound, when the setting is on; returns a cancel for Next / unmount. */
export function speakWordAfterSfx(word: Word, enabled: boolean = getSettings().speakCorrect, delay = SPEAK_AFTER_SFX_MS): () => void {
  if (!enabled) return () => {}
  const t = setTimeout(() => { try { playWord(word)?.catch?.(() => {}) } catch { /* best effort */ } }, delay)
  return () => clearTimeout(t)
}
