// What the Writing exercise may show of the characters while the learner is recalling them.
// A character in a blank square must never be visible anywhere on screen (or in a screen-reader label)
// until it has been written; guided characters are always shown.
// Exports: WriteView, revealChar, charLabel.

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
export const hiddenCharLabel = (i: number) => `Character ${i + 1}`

/** The character itself when it may be shown, otherwise a neutral label. */
export function charLabel(v: WriteView, i: number): string {
  return revealChar(v, i) ? v.chars[i] : hiddenCharLabel(i)
}
