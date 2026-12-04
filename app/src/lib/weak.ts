// Which cards are "weak" (the Weak words list, the Home count and the red "weak word" tag in a session). Pure and unit-tested
// (weak.test.ts); lib/srs.ts weakCards() and components/Review.tsx feed it the card's review history.
//
// A card is weak when the learner is struggling with it NOW, not because of old mistakes:
//   1. 'missed': it was missed (Again) and has not since been answered right on RECOVER_DAYS different days (right answers
//      after the last miss, at most one per local day; any new miss starts the count again), or
//   2. 'leech': it has been forgotten many times (lapses >= LEECH_LAPSES) and has not yet been answered right on
//      LEECH_RECOVER_DAYS different days since its last miss, or
//   3. 'forgetting': it is likely to be forgotten now (retrievability below WEAK_RETRIEVABILITY).
// Hard, Good and Easy all count as right (a pass). Lapses never go down, so they alone never make a card weak.
// The "weak word" tag ("you often miss this") shows only for 'missed' or 'leech' cards forgotten at least TAG_MIN_LAPSES
// times; it goes away with the weak status once the right-days are reached, and a new miss brings both back.
import { Rating } from 'ts-fsrs'
import { today } from './db'

/** Cards forgotten this many times are leeches: they need more right days to stop being weak. */
export const LEECH_LAPSES = 6
/** Below this chance of remembering, a card is weak. */
export const WEAK_RETRIEVABILITY = 0.85
/** Different days answered right after a miss before a card stops being weak. */
export const RECOVER_DAYS = 2
/** The same for a leech. */
export const LEECH_RECOVER_DAYS = 3
/** The "weak word" tag needs at least this many lapses. */
export const TAG_MIN_LAPSES = 2
/**
 * How far back weakCards() reads the review history. A miss older than this counts as recovered from (a card not seen
 * since is caught by its retrievability instead).
 */
export const HISTORY_DAYS = 90

export interface ReviewMark {
  rating: number
  reviewedAt: Date | string | number
}

export interface SinceMiss {
  /** The history has a miss. */
  missed: boolean
  /** Different local days with a right answer after the last miss. */
  rightDays: number
}

/** The last miss in `reviews` (any order) and on how many different local days the card was answered right after it. */
export function sinceLastMiss(reviews: readonly ReviewMark[]): SinceMiss {
  const sorted = [...reviews].map((r) => ({ rating: r.rating, at: new Date(r.reviewedAt) })).sort((a, b) => +a.at - +b.at)
  let missed = false
  let days = new Set<string>()
  for (const r of sorted) {
    if (r.rating === Rating.Again) { missed = true; days = new Set() } else days.add(today(r.at))
  }
  return { missed, rightDays: missed ? days.size : 0 }
}

export type WeakReason = 'missed' | 'leech' | 'forgetting'

/** Why a card is weak now, or null. `retrievability` is the card's chance of being remembered now (0..1). */
export function weakReason(card: { lapses: number }, retrievability: number, since: SinceMiss): WeakReason | null {
  if (since.missed && card.lapses >= LEECH_LAPSES && since.rightDays < LEECH_RECOVER_DAYS) return 'leech'
  if (since.missed && since.rightDays < RECOVER_DAYS) return 'missed'
  if (retrievability < WEAK_RETRIEVABILITY) return 'forgetting'
  return null
}

/** Whether the "weak word" tag shows: missed lately and forgotten more than once. */
export function showsWeakTag(card: { lapses: number }, reason: WeakReason | null): boolean {
  return (reason === 'missed' || reason === 'leech') && card.lapses >= TAG_MIN_LAPSES
}
