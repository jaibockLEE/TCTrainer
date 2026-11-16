// Hearts with two states: every heart cracks on its first mistake and breaks on the next, so a run with 5 hearts allows
// TEN mistakes. Pure helpers over RunState.mistakes (see runner.ts); no DOM, erasable syntax only.
// Exports: HeartState, heartStates, triesLeft, heartEventFor, heartAnnouncement.
import { LESSON_ANNOUNCE } from '../l10n/lesson.ts'

export type HeartState = 'full' | 'cracked' | 'broken'

/** The state of each of `max` hearts after `mistakes` mistakes: broken ones first (left), then the cracked one, then full ones. */
export function heartStates(mistakes: number, max: number): HeartState[] {
  const m = Math.max(0, Math.min(2 * max, Math.floor(mistakes)))
  const broken = Math.floor(m / 2)
  return Array.from({ length: max }, (_, i) => (i < broken ? 'broken' : i === broken && m % 2 === 1 ? 'cracked' : 'full'))
}

/** Tries (mistakes) left before the last heart is gone. */
export const triesLeft = (mistakes: number, max: number): number => Math.max(0, 2 * max - Math.floor(mistakes))

/** What the mistake that brought the total to `mistakesAfter` did to its heart: the first on a heart cracks it, the second breaks it. */
export const heartEventFor = (mistakesAfter: number): 'cracked' | 'broken' => (mistakesAfter % 2 === 1 ? 'cracked' : 'broken')

/** "Heart cracked. 9 tries left." / "Heart broken. 8 tries left." (1 try left reads "1 try left."). */
export function heartAnnouncement(mistakesAfter: number, max: number): string {
  const left = triesLeft(mistakesAfter, max)
  return LESSON_ANNOUNCE.heart(heartEventFor(mistakesAfter), left)
}
