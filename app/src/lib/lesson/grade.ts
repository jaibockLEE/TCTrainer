// Pure grading for guided-lesson steps. The shell calls gradeStep() with what the
// student did and shows the Verdict in the feedback sheet.
// Exports: Verdict, StepResponse, SpeakResponse, MATCH_MAX_MISTAKES, SENTENCE_TONE_PASS,
// normalizeZh, gradeStep, gradeMatchPairs, gradeWordOrder, wordOrderAlmost, tilesNear, gradeSpeakLine.
import { Rating } from 'ts-fsrs'
import { gradeSpeaking, type SpeakResult } from '../grading.ts'
import { gradePinyinBuild, type Built, type PickFault, type SlotState } from '../pinyinPick.ts'
import { speechVerdict } from '../speechMatch.ts'
import { PASS_SCORE, isPartial } from '../speech/score.ts'
import { freeOrders } from './freeOrder.ts'
import type { WordResult } from '../speech/wordRound.ts'
import type { ExerciseStep } from './steps.ts'

export interface Verdict {
  correct: boolean
  /** The right answer as text, for the feedback sheet. */
  expected: string
  /** word-order: right tiles, wrong order. Still counts as wrong. */
  nearMiss?: boolean
  /** word-order: the words are right and in order; only the punctuation is missing, extra or misplaced. Still counts as wrong. */
  punctOnly?: boolean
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
  /** speak-words: how many words of the round were said right (at once or on the second try). */
  wordsRight?: number
  /** speak-line: below the pass score but earning partial credit (score >= PARTIAL_MIN). `correct` is false. */
  partial?: boolean
  /**
   * A wrong answer that was nearly right, which earns one more try before it counts (lib/lesson/runner.ts and the
   * practice drills): 'tones' = a pinyin line with every sound right and only 1-2 tones off (lib/pinyinPick.ts);
   * 'order' = a word-order answer one tile off, or only its punctuation wrong (wordOrderAlmost); 'shuffled' = a word-order
   * answer with exactly the right words (and marks) in another order (a near miss: owner rule, every such answer earns
   * one more try). `correct` stays false.
   */
  almost?: AlmostKind
}

/** What was nearly right about an "almost" answer (see Verdict.almost). */
export type AlmostKind = 'tones' | 'order' | 'shuffled'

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

/** speak-words: how each card of the round ended (lib/speech/wordRound.ts), in order. */
export interface SpeakWordsResponse { words: readonly WordResult[] }

export type StepResponse =
  | { picked: string }                         // vocab-choice, translate-choice, cloze
  | { index: number }                          // listen-pick, comprehension
  | { built: readonly Built[] }                // vocab-choice with pick: 'tiles': the syllables placed on the answer line, with their tones
  | { placed: readonly { h: string }[] }       // word-order, in the order placed
  | { mistakes: number; matched: number }      // match-pairs
  | SpeakResponse                              // speak-line
  | SpeakWordsResponse                         // speak-words

/** Chinese and ASCII punctuation marks (the lesson texts use the full-width ones, the dashes ─ and －, and the ellipsis ⋯). */
const PUNCT = /[，,。.？?！!、；;：:「」『』“”"‘’'（）()…⋯—─－\-～~·‧《》〈〉【】]/g

/** Normalization for comparing words only: spaces and punctuation removed, 台 = 臺. (Speech matching is in lib/speechMatch.ts.) */
export function normalizeZh(s: string): string {
  return s.replace(/\s/g, '').replace(PUNCT, '').replace(/台/g, '臺')
}

/** True for text that is only punctuation (a punctuation tile). */
export const isPunctText = (s: string): boolean => s.trim() !== '' && normalizeZh(s) === ''

/** The same mark written in its ASCII or another full-width form counts as the same mark. */
const SAME_MARK: Record<string, string> = {
  ',': '，', '.': '。', '?': '？', '!': '！', ';': '；', ':': '：', '(': '（', ')': '）', '~': '～',
  '…': '⋯', '—': '─', '－': '─', '-': '─', '‧': '·',
}

/** Normalization that KEEPS punctuation: spaces removed, 台 = 臺, equivalent marks unified (a "，" and a "," are the same). */
export function normalizeZhPunct(s: string): string {
  return [...s.replace(/\s/g, '').replace(/台/g, '臺')].map((c) => SAME_MARK[c] ?? c).join('')
}

/**
 * Whether a word-order answer includes its punctuation as tiles to place. Questions made before punctuation was part of the
 * answer (a lesson run saved on the device) have none, and keep the old rule: punctuation is not graded there.
 */
export const gradesPunctuation = (answer: readonly { h: string }[]): boolean => answer.some((t) => isPunctText(t.h))

const joinH = (tiles: readonly { h: string }[]) => tiles.map((t) => t.h).join('')
const sortedChars = (s: string) => [...s].sort().join('')

/** The answer's tiles in every order its free groups allow (just the answer without groups). */
const answerOrders = (step: Extract<ExerciseStep, { type: 'word-order' }>) => freeOrders(step.answer, step.free)

/**
 * A word-order answer is right when its tiles, punctuation included, give the sentence, or the sentence with the items of
 * a free group (step.free: "我哥哥和我" = "我和我哥哥") in another order. `accept` alternatives are compared
 * the same way (write them with their punctuation). An accepted order is simply correct. A wrong answer with every tile
 * but in another order is a near miss; one whose words are right and in an accepted order, with only the punctuation
 * wrong, is `punctOnly`. Every near miss is "almost":
 * 'order' when it is one tile off (wordOrderAlmost), otherwise 'shuffled' (e.g. two words far apart swapped).
 */
export function gradeWordOrder(step: Extract<ExerciseStep, { type: 'word-order' }>, placed: readonly { h: string }[]): Verdict {
  const expected = joinH(step.answer)
  const norm = gradesPunctuation(step.answer) ? normalizeZhPunct : normalizeZh
  const got = norm(joinH(placed))
  const orders = answerOrders(step).map(joinH)
  const ok = [...orders, ...(step.accept ?? [])].some((a) => norm(a) === got)
  if (ok) return { correct: true, expected }
  if (norm !== normalizeZh && orders.some((o) => normalizeZh(joinH(placed)) === normalizeZh(o))) return { correct: false, expected, punctOnly: true, almost: 'order' }
  const nearMiss = sortedChars(got) === sortedChars(norm(expected)) && got.length > 0
  const almost = wordOrderAlmost(step, placed) ? { almost: 'order' as const } : nearMiss ? { almost: 'shuffled' as const } : {}
  return nearMiss ? { correct: false, expected, nearMiss: true, ...almost } : { correct: false, expected, ...almost }
}

/** A word-order answer needs at least this many tiles (punctuation tiles included when graded) for a one-tile slip to be "almost". */
export const ALMOST_MIN_TILES = 3

/** Optimal string alignment distance between two tile sequences (substitution, insertion, deletion, swap of neighbours). */
function tileDistance(a: readonly string[], b: readonly string[]): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

const without = (xs: readonly string[], i: number) => [...xs.slice(0, i), ...xs.slice(i + 1)]
const sameSeq = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** True when `got` is `want` with exactly one tile taken out and put back in another place. */
function oneMoved(got: readonly string[], want: readonly string[]): boolean {
  if (got.length !== want.length) return false
  for (let i = 0; i < got.length; i++) {
    for (let j = 0; j < want.length; j++) if (got[i] === want[j] && sameSeq(without(got, i), without(want, j))) return true
  }
  return false
}

/**
 * Two tile sequences (texts, duplicates allowed) are "near" when they differ by one tile: one substituted, one missing or
 * extra, two neighbours swapped (edit distance <= 1 counting a swap of neighbours as one edit), or one tile moved to
 * another place. Equal sequences are not near.
 */
export function tilesNear(got: readonly string[], want: readonly string[]): boolean {
  if (sameSeq(got, want)) return false
  return tileDistance(got, want) <= 1 || oneMoved(got, want)
}

/** Cuts `text` into a sequence of the given pieces (each usable any number of times, longest tried first), or null. */
function segment(text: string, pieces: readonly string[]): string[] | null {
  const sorted = [...pieces].sort((a, b) => b.length - a.length)
  const memo = new Map<number, string[] | null>()
  const walk = (at: number): string[] | null => {
    if (at === text.length) return []
    const known = memo.get(at)
    if (known !== undefined) return known
    let out: string[] | null = null
    for (const p of sorted) {
      if (!text.startsWith(p, at)) continue
      const rest = walk(at + p.length)
      if (rest) { out = [p, ...rest]; break }
    }
    memo.set(at, out)
    return out
  }
  return walk(0)
}

/**
 * A wrong word-order answer is "almost" when its tiles (compared by text, normalised as grading does, so ignored
 * punctuation stays ignored) are one tile off the answer's tiles (tilesNear) in any order its free groups allow, or one tile off an `accept` alternative cut
 * into the bank's tiles. The target needs ALMOST_MIN_TILES tiles, so a two-tile sentence is never "almost" by a slip. A
 * punctuation-only difference is "almost" too (decided in gradeWordOrder). Pure.
 */
export function wordOrderAlmost(step: Extract<ExerciseStep, { type: 'word-order' }>, placed: readonly { h: string }[]): boolean {
  const norm = gradesPunctuation(step.answer) ? normalizeZhPunct : normalizeZh
  const toks = (tiles: readonly { h: string }[]) => tiles.map((t) => norm(t.h)).filter(Boolean)
  const got = toks(placed)
  if (!got.length) return false
  const pieces = [...new Set([...toks(step.answer), ...toks(step.bank)])]
  const targets = [...answerOrders(step).map(toks), ...(step.accept ?? []).flatMap((a) => { const t = segment(norm(a), pieces); return t ? [t] : [] })]
  return targets.some((t) => t.length >= ALMOST_MIN_TILES && tilesNear(got, t))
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

/**
 * The "Say it in Chinese" round. Correct when no word was missed (a word right on its second try counts: owner's rule).
 * `score` (0-100) is the round's credit: a word right at once 1, on the second try 0.5, missed 0; it sets the XP
 * (lib/lesson/xp.ts). Some credit without a perfect round is `partial` (calm wording, XP for what was right, no heart).
 */
export function gradeSpeakWords(step: Extract<ExerciseStep, { type: 'speak-words' }>, r: SpeakWordsResponse): Verdict {
  const expected = step.words.map((w) => w.hanzi).join('、')
  const n = step.words.length
  if (!n) return { correct: false, expected }
  const results = step.words.map((_, i) => r.words[i] ?? 'missed')
  const credit = results.reduce((t, x) => t + (x === 'right' ? 1 : x === 'second' ? 0.5 : 0), 0)
  const score = Math.round((100 * credit) / n)
  const correct = results.every((x) => x === 'right' || x === 'second')
  const wordsRight = results.filter((x) => x !== 'missed').length
  return { correct, expected, score, wordsRight, ...(!correct && score > 0 ? { partial: true } : {}) }
}

const has = <K extends string>(r: StepResponse, k: K): r is Extract<StepResponse, Record<K, unknown>> => k in r

/** Grades one answer. A response of the wrong shape for the step is wrong, never an exception. */
export function gradeStep(step: ExerciseStep, r: StepResponse): Verdict {
  switch (step.type) {
    case 'vocab-choice':
      if (step.pick === 'tiles') {
        if (!has(r, 'built') || !Array.isArray(r.built)) return { correct: false, expected: step.answer }
        const p = gradePinyinBuild(step.answer, r.built)
        return { correct: p.correct, expected: step.answer, pinyinSlots: p.slots, ...(p.fault ? { pinyinFault: p.fault } : {}), ...(p.almost ? { almost: 'tones' as const } : {}) }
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
    case 'speak-words':
      return gradeSpeakWords(step, has(r, 'words') && Array.isArray(r.words) ? r : { words: [] })
  }
}
