// "Say it in Chinese": a quick speaking round of 3-6 words in one question (owner, 2026-12, after Duolingo's "Say the
// words"). PURE state machine + rules; the screen is components/SpeakWordsRound.tsx. No DOM.
//
// The words are a STACK of cards (`order`, the card on top first). Each card shows the English; the learner says the
// Chinese word. Speech recognition's result is classified against the word (classifyHeard): 'right' = every character
// heard (an exact homophone counts), 'close' = every character heard or sound-alike (a different tone, a Taiwan merger)
// or the line's usual pass rule, 'wrong' = anything else.
//
// The comeback rule (owner, 2026-12): a card's FIRST attempt that is not right (close, wrong, or a Skip) sends the card
// to the BACK of the stack: nothing is rated, no wrong sound, the streak is untouched, and a short amber "We'll come back
// to this one" shows. When it comes back (after the other cards; at once, after a short beat, when it was the last one)
// that attempt decides: right -> counts right on the second try ('second', rated Hard); close, wrong or Skip -> 'missed'
// (rated Again, the wrong sound, the streak breaks). Each word comes back at most once. A right first attempt is 'right'
// (rated Good).
//
// The round is PERFECT when no word was missed: a word fixed when it came back still counts (the summary marks it
// "2nd try"). Only a perfect round gets the celebration and the fanfare.
import type { ComboOutcome } from '../combo'
import { matchSegments, type HeardSegment } from '../speechMatch'
import type { Sfx } from '../sfx'

export interface RoundWord { wordId: string; hanzi: string; pinyin: string; english: string }
export type Heard = 'right' | 'close' | 'wrong'
export type WordResult = 'right' | 'second' | 'missed'
export type RoundRating = 'good' | 'hard' | 'again'
/** What sent a card to the back of the stack. */
export type Miss = Exclude<Heard, 'right'> | 'skip'

/** Fewest and most words in a round. */
export const ROUND_MIN = 3
export const ROUND_MAX = 6

export interface RoundState {
  words: readonly RoundWord[]
  /** The stack in the order the cards are asked: every word once, then the words sent back, in the order they were missed. */
  order: readonly number[]
  /** Position in `order` of the card on top (order.length in the summary). */
  pos: number
  /** The word on top (words.length in the summary). */
  index: number
  /** asking: waiting for an attempt; later: going to the back of the stack; shown: turned over, decided; summary: all done. */
  phase: 'asking' | 'later' | 'shown' | 'summary'
  /** One per word once it is decided. */
  results: (WordResult | null)[]
  /** Words whose deciding attempt was a Skip (their result is 'missed'). */
  skipped: boolean[]
  /** Words sent to the back once (their next attempt decides). */
  back: boolean[]
  /** What sent the card on top to the back (phase 'later'), else null. */
  first: Miss | null
}

export type RoundAction = { type: 'heard'; heard: Heard } | { type: 'skip' } | { type: 'next' }

/** What a transition means for the screen: nothing, a card going to the back, a decided card, or the summary. */
export type RoundEvent =
  | { kind: 'none' }
  | { kind: 'later'; index: number; miss: Miss }
  | { kind: 'resolved'; index: number; result: WordResult; skipped: boolean }
  | { kind: 'summary' }

export function initRound(words: readonly RoundWord[]): RoundState {
  return {
    words, order: words.map((_, i) => i), pos: 0, index: 0, phase: words.length ? 'asking' : 'summary',
    results: words.map(() => null), skipped: words.map(() => false), back: words.map(() => false), first: null,
  }
}

/** One transition, and what it meant. Actions that do not fit the phase change nothing. */
export function roundStep(state: RoundState, action: RoundAction): { state: RoundState; event: RoundEvent } {
  const same = { state, event: { kind: 'none' } as RoundEvent }
  const i = state.index
  const resolve = (result: WordResult, skipped: boolean) => {
    const results = state.results.slice()
    results[i] = result
    const sk = state.skipped.slice()
    sk[i] = skipped
    return { state: { ...state, phase: 'shown' as const, results, skipped: sk }, event: { kind: 'resolved', index: i, result, skipped } as RoundEvent }
  }
  const later = (miss: Miss) => {
    const back = state.back.slice()
    back[i] = true
    return { state: { ...state, phase: 'later' as const, back, order: [...state.order, i], first: miss }, event: { kind: 'later', index: i, miss } as RoundEvent }
  }
  switch (action.type) {
    case 'heard':
      if (state.phase !== 'asking') return same
      if (action.heard === 'right') return resolve(state.back[i] ? 'second' : 'right', false)
      return state.back[i] ? resolve('missed', false) : later(action.heard)
    case 'skip':
      if (state.phase !== 'asking') return same
      return state.back[i] ? resolve('missed', true) : later('skip')
    case 'next': {
      if (state.phase !== 'shown' && state.phase !== 'later') return same
      const pos = state.pos + 1
      if (pos >= state.order.length) return { state: { ...state, pos, index: state.words.length, phase: 'summary', first: null }, event: { kind: 'summary' } }
      return { state: { ...state, pos, index: state.order[pos], phase: 'asking', first: null }, event: { kind: 'none' } }
    }
  }
}

/** Cards still in the stack, the one on top included (0 in the summary). */
export const cardsLeft = (s: RoundState): number => Math.max(0, s.order.length - s.pos)

/** The card on top is a word coming back (its attempt decides). */
export const isComeback = (s: RoundState): boolean => s.pos >= s.words.length && s.pos < s.order.length

/** The word's speaking-card rating: right first try Good, when it came back Hard, missed or skipped Again. */
export const ratingOf = (r: WordResult): RoundRating => (r === 'right' ? 'good' : r === 'second' ? 'hard' : 'again')

/** How an event counts for the streak: a card going to the back is neutral, right adds one, missed (skips too) breaks it. */
export function comboOutcomeOf(event: RoundEvent): ComboOutcome | null {
  if (event.kind === 'later') return 'neutral'
  if (event.kind !== 'resolved') return null
  return event.result === 'missed' ? 'wrong' : 'right'
}

/** The sound for an event: right on a card decided right, wrong on a missed one (a skip too), none for a card going to the back. */
export function sfxOf(event: RoundEvent): Sfx | null {
  if (event.kind !== 'resolved') return null
  return event.result === 'missed' ? 'wrong' : 'correct'
}

/** No word missed (second tries count). */
export const roundPerfect = (results: readonly (WordResult | null)[]): boolean => results.length > 0 && results.every((r) => r === 'right' || r === 'second')

/** Words right (first or second try) out of all. */
export const roundRight = (results: readonly (WordResult | null)[]): number => results.filter((r) => r === 'right' || r === 'second').length

/**
 * What was heard, against the word. null when nothing with Chinese characters was heard yet (keep listening); English
 * letters alone count only when they sound like the whole word (lib/speech/latinSound.ts), and then as 'close' at best.
 * right: every character heard (exact or exact homophone); close: every character heard or sound-alike, or the line's
 * pass rule (lib/speechMatch.ts) met; wrong: anything else.
 */
export function classifyHeard(hanzi: string, segments: readonly HeardSegment[]): Heard | null {
  const chinese = segments.some((s) => s.alternatives.some((a) => /[\p{Script=Han}\d]/u.test(a)))
  const latin = segments.some((s) => s.alternatives.some((a) => /[A-Za-z]{2}/.test(a)))
  if (!chinese && !latin) return null
  const m = matchSegments(hanzi, segments)
  if (m.total === 0) return null
  // Only English letters so far ("Zero" for 雞肉): 'close' when every character sounded like it, else keep listening.
  if (!chinese) return m.heard + m.soundAlike === m.total ? 'close' : null
  if (m.heard === m.total) return 'right'
  if (m.heard + m.soundAlike === m.total || m.pass) return 'close'
  return 'wrong'
}
