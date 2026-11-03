import { emptyPage, type PageOf } from '../pages'
import type { PageKind } from '../types'
import { mergeCards } from './cards'
import { mergeDays } from './days'
import { mergeLessons } from './lessons'
import { mergeMastery } from './mastery'
import { mergeReviews } from './reviews'

export { mergeCards, mergeDays, mergeLessons, mergeMastery, mergeReviews }
export { mergeCard, cardBeats } from './cards'
export { mergeDay } from './days'
export { mergeLesson } from './lessons'
export { mergePrefs, normalisePrefs, prefsCanon, prefsEmpty, SYNCED_VALUE_KEYS, MAX_PREF_SEL, MAX_PREF_VALS } from './prefs'
export type { SyncPrefs, SelEntry, ValEntry, PrefValue } from './prefs'
export { mergeMasteryRow, PASS_DAYS_KEPT } from './mastery'

/**
 * Merges the stored page with an incoming one of the same kind. Either side may be missing/empty (the other is
 * returned, normalised). Commutative, associative and idempotent; never mutates its inputs.
 */
export function mergePage<K extends PageKind>(kind: K, stored: unknown, incoming: unknown): PageOf[K]
export function mergePage(kind: PageKind, stored: unknown, incoming: unknown): PageOf[PageKind] {
  switch (kind) {
    case 'cards': return mergeCards(stored, incoming)
    case 'reviews': return mergeReviews(stored, incoming)
    case 'days': return mergeDays(stored, incoming)
    case 'lessons': return mergeLessons(stored, incoming)
    case 'mastery': return mergeMastery(stored, incoming)
    default: return emptyPage('cards')
  }
}
