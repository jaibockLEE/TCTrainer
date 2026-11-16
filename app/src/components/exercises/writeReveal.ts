// What the Writing exercise may show of the characters while the learner is recalling them.
// A character in a blank square must never be visible anywhere on screen (or in a screen-reader label)
// until it has been written; guided characters are always shown.
// Exports: WriteView, revealChar, charLabel, mistakesText, perCharMistakes.
import { tr } from '../../lib/i18n'

export interface WriteView {
  chars: string[]
  /** Guide or blank per character. */
  modes: Record<string, 'guided' | 'blank'>
  /** Position of the character being written now. */
  index: number
  /** Every character has been written. */
  done: boolean
}

/** Whether the character at position `i` may be shown: guided, or already written (and not still to come in a blank square). */
export function revealChar(v: WriteView, i: number): boolean {
  const c = v.chars[i]
  if (v.done || v.modes[c] !== 'blank') return true
  return i < v.index && !v.chars.slice(v.index).includes(c)
}

/** A visible and spoken stand-in for a character that must stay hidden. */
export const hiddenCharLabel = (i: number) => tr(`Character ${i + 1}`, `第 ${i + 1} 個字`)

/** The character itself when it may be shown, otherwise a neutral label. */
export function charLabel(v: WriteView, i: number): string {
  return revealChar(v, i) ? v.chars[i] : hiddenCharLabel(i)
}

/** "perfect", "1 mistake", "3 mistakes" or "used the demo": one character's result, for the result list. */
export const mistakesText = (n: number, helped = false): string =>
  (helped ? tr('used the demo', '看了示範') : n === 0 ? tr('perfect', '完美') : tr(`${n} mistake${n === 1 ? '' : 's'}`, `錯 ${n} 筆`))

/** The first pass's mistakes for each written character, in writing order (a repeated character keeps each of its writes). */
export function perCharMistakes(results: readonly { char: string; mistakes: number; rep: number; helped?: boolean }[]): { char: string; mistakes: number; helped: boolean }[] {
  return results.filter((r) => r.rep === 0).map((r) => ({ char: r.char, mistakes: Math.max(0, Math.round(r.mistakes)), helped: !!r.helped }))
}
