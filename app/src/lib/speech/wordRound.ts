// "Say it in Chinese": a quick speaking round of 4-6 words in one question (owner, 2026-12, after Duolingo's "Say the
// words"). PURE state machine + rules; the screen is components/SpeakWords.tsx. No DOM.
//
// Each card shows the English; the learner says the Chinese word. Speech recognition's result is classified against the
// word (classifyHeard): 'right' = every character heard (an exact homophone counts), 'close' = every character heard or
// sound-alike (a different tone, a Taiwan merger) or the line's usual pass rule, 'wrong' = anything else.
//
// The card (owner's rule): the FIRST try that is not right (close or wrong) gets a soft amber "Try again": nothing is
// rated, no wrong sound, and the streak is untouched. The second try: right -> counts right on the second try ('second',
// rated Hard); close or wrong -> 'missed' (rated Again, the wrong sound). A right first try is 'right' (rated Good).
// Skip moves on at once and counts as missed (Again), with no sound and no heart, and leaves the streak alone (as a
// skipped speaking question does).
//
// Streak (lib/combo.ts): a first miss is neutral (like the lesson's "So close!"); a right answer, first or second try,
// adds one; a wrong second try breaks it; a skip is neutral.
// The round is PERFECT when no word was missed: a word fixed on its second try still counts (the summary marks it
// "2nd try"). Only a perfect round gets the celebration and the fanfare.
import type { ComboOutcome } from '../combo'
import { matchSegments, type HeardSegment } from '../speechMatch'
import type { Sfx } from '../sfx'

export interface RoundWord { wordId: string; hanzi: string; pinyin: string; english: string }
export type Heard = 'right' | 'close' | 'wrong'
export type WordResult = 'right' | 'second' | 'missed'
export type RoundRating = 'good' | 'hard' | 'again'

/** Fewest and most words in a round. */
export const ROUND_MIN = 3
export const ROUND_MAX = 6

export interface RoundState {
  words: readonly RoundWord[]
  /** The card being asked (words.length in the summary). */
  index: number
  /** asking: first try; retry: the second try after a first that was not right; shown: the card is turned over; summary: all done. */
  phase: 'asking' | 'retry' | 'shown' | 'summary'
  /** One per word once it is resolved. */
  results: (WordResult | null)[]
  /** Skipped words (their result is 'missed'). */
  skipped: boolean[]
  /** What the first try of the current card heard, when it was not right (drives the amber prompt). */
  first: Exclude<Heard, 'right'> | null
}

export type RoundAction = { type: 'heard'; heard: Heard } | { type: 'skip' } | { type: 'next' }

/** What a transition means for the screen: nothing, a soft retry prompt, or a resolved card. */
export type RoundEvent =
  | { kind: 'none' }
  | { kind: 'retry'; heard: Exclude<Heard, 'right'> }
  | { kind: 'resolved'; index: number; result: WordResult; skipped: boolean }
  | { kind: 'summary' }

export function initRound(words: readonly RoundWord[]): RoundState {
  return { words, index: 0, phase: words.length ? 'asking' : 'summary', results: words.map(() => null), skipped: words.map(() => false), first: null }
}

/** One transition, and what it meant. Actions that do not fit the phase change nothing. */
export function roundStep(state: RoundState, action: RoundAction): { state: RoundState; event: RoundEvent } {
  const same = { state, event: { kind: 'none' } as RoundEvent }
  const resolve = (result: WordResult, skipped: boolean) => {
    const results = state.results.slice()
    results[state.index] = result
    const sk = state.skipped.slice()
    sk[state.index] = skipped
    return { state: { ...state, phase: 'shown' as const, results, skipped: sk }, event: { kind: 'resolved', index: state.index, result, skipped } as RoundEvent }
  }
  switch (action.type) {
    case 'heard':
      if (state.phase === 'asking') {
        if (action.heard === 'right') return resolve('right', false)
        return { state: { ...state, phase: 'retry', first: action.heard }, event: { kind: 'retry', heard: action.heard } }
      }
      if (state.phase === 'retry') return resolve(action.heard === 'right' ? 'second' : 'missed', false)
      return same
    case 'skip':
      return state.phase === 'asking' || state.phase === 'retry' ? resolve('missed', true) : same
    case 'next': {
      if (state.phase !== 'shown') return same
      const index = state.index + 1
      if (index >= state.words.length) return { state: { ...state, index, phase: 'summary', first: null }, event: { kind: 'summary' } }
      return { state: { ...state, index, phase: 'asking', first: null }, event: { kind: 'none' } }
    }
  }
}

/** The word's speaking-card rating: right first try Good, on the second try Hard, missed or skipped Again. */
export const ratingOf = (r: WordResult): RoundRating => (r === 'right' ? 'good' : r === 'second' ? 'hard' : 'again')

/** How an event counts for the streak (see the header). */
export function comboOutcomeOf(event: RoundEvent): ComboOutcome | null {
  if (event.kind === 'retry') return 'neutral'
  if (event.kind !== 'resolved') return null
  if (event.skipped) return 'neutral'
  return event.result === 'missed' ? 'wrong' : 'right'
}

/** The sound for an event: right on a resolved right card, wrong on a missed one, none for a retry prompt or a skip. */
export function sfxOf(event: RoundEvent): Sfx | null {
  if (event.kind !== 'resolved' || event.skipped) return null
  return event.result === 'missed' ? 'wrong' : 'correct'
}

/** No word missed (second tries count). */
export const roundPerfect = (results: readonly (WordResult | null)[]): boolean => results.length > 0 && results.every((r) => r === 'right' || r === 'second')

/** Words right (first or second try) out of all. */
export const roundRight = (results: readonly (WordResult | null)[]): number => results.filter((r) => r === 'right' || r === 'second').length

/**
 * What was heard, against the word. null when nothing with Chinese characters was heard yet (keep listening).
 * right: every character heard (exact or exact homophone); close: every character heard or sound-alike, or the line's
 * pass rule (lib/speechMatch.ts) met; wrong: anything else.
 */
export function classifyHeard(hanzi: string, segments: readonly HeardSegment[]): Heard | null {
  if (!segments.some((s) => s.alternatives.some((a) => /[\p{Script=Han}\d]/u.test(a)))) return null
  const m = matchSegments(hanzi, segments)
  if (m.total === 0) return null
  if (m.heard === m.total) return 'right'
  if (m.heard + m.soundAlike === m.total || m.pass) return 'close'
  return 'wrong'
}
