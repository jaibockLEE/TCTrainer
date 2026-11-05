// Pure grading for guided-lesson steps. The shell calls gradeStep() with what the
// student did and shows the Verdict in the feedback sheet.
// Exports: Verdict, StepResponse, SpeakResponse, MATCH_MAX_MISTAKES, SENTENCE_TONE_PASS,
// normalizeZh, gradeStep, gradeMatchPairs, gradeWordOrder, gradeSpeakLine.
import { Rating } from 'ts-fsrs'
import { gradeSpeaking, type SpeakResult } from '../grading.ts'
import { gradePinyinBuild, type Built, type PickFault, type SlotState } from '../pinyinPick.ts'
import { speechVerdict } from '../speechMatch.ts'
import { PASS_SCORE, isPartial } from '../speech/score.ts'
import type { ExerciseStep } from './steps.ts'

export interface Verdict {
  correct: boolean
  /** The right answer as text, for the feedback sheet. */
  expected: string
  /** word-order: right tiles, wrong order. Still counts as wrong. */
  nearMiss?: boolean
  /** vocab-choice with tone buttons: why a wrong answer was wrong (right sound with the wrong tone, or a different sound). */
  pinyinFault?: PickFault
  /** The same, per slot of the answer line: right, right sound with the wrong tone, or a wrong sound. */
  pinyinSlots?: SlotState[]
  /** match-pairs: wrong pairings made. */
  mistakes?: number
  /** speak-line: nothing could be measured, so the student must say how it went. */
  needsSelfReport?: boolean
  /** speak-line: the speech score 0-100 (lib/speech/score.ts) that decided `correct`, when one was computed. */
  score?: number
  /** speak-line: below the pass score but earning partial credit (score >= PARTIAL_MIN). `correct` is false. */
  partial?: boolean
}

/** match-pairs passes with at most this many wrong pairings. */
export const MATCH_MAX_MISTAKES = 2
/** speak-line: share of tone-checked syllables that must be right. Sentence checking is less reliable than word checking. */
export const SENTENCE_TONE_PASS = 0.6

export interface SpeakResponse extends SpeakResult {
  /** The speech score 0-100 (words 60% + tones 40%, lib/speech/score.ts) when anything could be measured. It decides the verdict. */
  score?: number
  /** The student's own "I said it right", used only when nothing could be measured. */
  selfReport?: boolean
}

export type StepResponse =
  | { picked: string }                         // vocab-choice, translate-choice, cloze
  | { index: number }                          // listen-pick, comprehension
  | { built: readonly Built[] }                // vocab-choice with pick: 'tiles': the syllables placed on the answer line, with their tones
  | { placed: readonly { h: string }[] }       // word-order, in the order placed
  | { mistakes: number; matched: number }      // match-pairs
  | SpeakResponse                              // speak-line

/** Normalization for word-order answers: spaces and punctuation removed, 台 = 臺. (Speech matching is in lib/speechMatch.ts.) */
export function normalizeZh(s: string): string {
  return s.replace(/[\s，,。.？?！!、；;：:「」『』“”"‘’'（）()…—～~·]/g, '').replace(/台/g, '臺')
}

const joinH = (tiles: readonly { h: string }[]) => tiles.map((t) => t.h).join('')
const sortedChars = (s: string) => [...s].sort().join('')

export function gradeWordOrder(step: Extract<ExerciseStep, { type: 'word-order' }>, placed: readonly { h: string }[]): Verdict {
  const expected = joinH(step.answer)
  const got = normalizeZh(joinH(placed))
  const ok = [expected, ...(step.accept ?? [])].some((a) => normalizeZh(a) === got)
  if (ok) return { correct: true, expected }
  const nearMiss = sortedChars(got) === sortedChars(normalizeZh(expected)) && got.length > 0
  return nearMiss ? { correct: false, expected, nearMiss: true } : { correct: false, expected }
}

export function gradeMatchPairs(step: Extract<ExerciseStep, { type: 'match-pairs' }>, mistakes: number, matched: number): Verdict {
  const expected = step.pairs.map((p) => `${p.left} = ${p.right}`).join('; ')
  return { correct: matched >= step.pairs.length && mistakes <= MATCH_MAX_MISTAKES, expected, mistakes }
}

/**
 * Speaking a sentence is a coach, not a gate. With a score (`r.score`, lib/speech/score.ts) it passes at PASS_SCORE and
 * below that earns partial credit from PARTIAL_MIN. Otherwise, with a character check (`chars`) it passes
 * when the words were recognised and the tones are good enough. Without one it fails only when
 * speech recognition heard something else or too few tones were right; with nothing measurable it
 * asks for a self-report (and uses it if given).
 */
export function gradeSpeakLine(step: Extract<ExerciseStep, { type: 'speak-line' }>, r: SpeakResponse): Verdict {
  const expected = step.hanzi
  // The score calculator decides when the screen computed one: a pass is correct, partial credit is not (but costs no heart).
  if (typeof r.score === 'number') {
    const correct = r.score >= PASS_SCORE
    return { correct, expected, score: r.score, ...(!correct && isPartial(r.score) ? { partial: true } : {}) }
  }
  // Words and tones together (see speechVerdict): the words must be recognised AND the tones good enough.
  if (r.chars) {
    const v = speechVerdict(r.chars.pass, r.tonesChecked > 0 ? r.tonesRight / r.tonesChecked : undefined, SENTENCE_TONE_PASS)
    return { correct: v.pass === true, expected }
  }
  const grade = gradeSpeaking(r)
  if (r.recognized === false) return { correct: false, expected }
  if (r.tonesChecked > 0) return { correct: r.tonesRight / r.tonesChecked >= SENTENCE_TONE_PASS, expected }
  if (grade === undefined) {
    if (r.selfReport !== undefined) return { correct: r.selfReport, expected }
    return { correct: false, expected, needsSelfReport: true }
  }
  return { correct: grade !== Rating.Again, expected }
}

const has = <K extends string>(r: StepResponse, k: K): r is Extract<StepResponse, Record<K, unknown>> => k in r

/** Grades one answer. A response of the wrong shape for the step is wrong, never an exception. */
export function gradeStep(step: ExerciseStep, r: StepResponse): Verdict {
  switch (step.type) {
    case 'vocab-choice':
      if (step.pick === 'tiles') {
        if (!has(r, 'built') || !Array.isArray(r.built)) return { correct: false, expected: step.answer }
        const p = gradePinyinBuild(step.answer, r.built)
        return { correct: p.correct, expected: step.answer, pinyinSlots: p.slots, ...(p.fault ? { pinyinFault: p.fault } : {}) }
      }
      return { correct: has(r, 'picked') && r.picked === step.answer, expected: step.answer }
    case 'translate-choice':
      return { correct: has(r, 'picked') && r.picked === step.answer, expected: step.answer }
    case 'cloze': {
      const expected = step.segs[step.blank].h
      return { correct: has(r, 'picked') && r.picked === expected, expected }
    }
    case 'listen-pick': {
      const o = step.options[step.answerIndex]
      return { correct: has(r, 'index') && r.index === step.answerIndex, expected: step.ask === 'line' ? o.hanzi : o.english }
    }
    case 'comprehension':
      return { correct: has(r, 'index') && r.index === step.answerIndex, expected: step.options[step.answerIndex] }
    case 'word-order':
      return has(r, 'placed') ? gradeWordOrder(step, r.placed) : { correct: false, expected: joinH(step.answer) }
    case 'match-pairs':
      return has(r, 'matched') && has(r, 'mistakes') ? gradeMatchPairs(step, r.mistakes, r.matched) : gradeMatchPairs(step, 99, 0)
    case 'speak-line':
      return has(r, 'tonesChecked') ? gradeSpeakLine(step, r) : { correct: false, expected: step.hanzi, needsSelfReport: true }
  }
}
