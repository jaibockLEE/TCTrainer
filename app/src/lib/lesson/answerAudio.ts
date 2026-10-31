// "Say the answer after a correct answer": decides what the guided lesson speaks when the
// learner gets a step right, and plays it. The decision (`answerSpeech`) is pure.
import { playWord } from '../audio'
import { getSettings } from '../settings'
import { WORDS_BY_ID, type Word } from '../vocab'
import type { ClipPlayer } from './clips'
import type { ExerciseStep } from './steps'
import type { ClipRef, LessonFile, Seg } from './types'

export type AnswerSpeech =
  | { kind: 'word'; wordId: string }
  | { kind: 'line'; ref: ClipRef | undefined; text: string }

const segsText = (segs: readonly Seg[]) => segs.map((s) => s.h).join('')

function lineOf(lesson: LessonFile, lineId: string | undefined) {
  if (!lineId) return undefined
  for (const d of lesson.dialogues) for (const l of d.lines) if (l.id === lineId) return l
  return undefined
}

/**
 * What to say once `step` was answered correctly, or null for nothing.
 * - match-pairs: nothing here (each pair is spoken as it is made).
 * - listen-pick: nothing (the line was the prompt). speak-line: nothing (the learner just spoke).
 * - comprehension: nothing (the answer is English text about the dialogue).
 * - vocab-choice: the word, unless an audio mode already played it as the question.
 * - cloze / word-order / translate-choice: the line, via its recorded clip when there is one.
 */
export function answerSpeech(step: ExerciseStep, lesson: LessonFile): AnswerSpeech | null {
  switch (step.type) {
    case 'vocab-choice':
      return step.mode.startsWith('audio-') ? null : { kind: 'word', wordId: step.wordId }
    case 'cloze': {
      const line = lineOf(lesson, step.lineId)
      return { kind: 'line', ref: step.audio ?? line?.audio, text: step.tts ?? line?.tts ?? segsText(step.segs) }
    }
    case 'word-order': {
      const line = lineOf(lesson, step.lineId)
      const ref = 'audio' in step.prompt ? step.prompt.audio : line?.audio
      return { kind: 'line', ref, text: line?.tts ?? segsText(step.answer) }
    }
    case 'translate-choice': {
      const line = lineOf(lesson, step.lineId)
      return { kind: 'line', ref: line?.audio, text: line?.tts ?? step.hanzi }
    }
    default:
      return null
  }
}

/** Plays `answerSpeech` for a correct verdict when the setting is on. Never throws. */
export function speakCorrectAnswer(
  step: ExerciseStep,
  correct: boolean,
  lesson: LessonFile,
  player: ClipPlayer,
  enabled: boolean = getSettings().speakCorrect,
  getWord: (id: string) => Word | undefined = (id) => WORDS_BY_ID.get(id),
): void {
  if (!enabled || !correct) return
  const say = answerSpeech(step, lesson)
  if (!say) return
  try {
    if (say.kind === 'word') {
      const w = getWord(say.wordId)
      if (w) playWord(w)?.catch?.(() => {})
    } else {
      player.play(say.ref, say.text).catch(() => {})
    }
  } catch { /* audio is best effort */ }
}

/** Speaks one correctly matched word (match-pairs). */
export function speakMatchedWord(wordId: string, enabled: boolean = getSettings().speakCorrect): void {
  if (!enabled) return
  const w = WORDS_BY_ID.get(wordId)
  if (!w) return
  try { playWord(w)?.catch?.(() => {}) } catch { /* best effort */ }
}
