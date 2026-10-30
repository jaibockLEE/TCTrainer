// Dexie v4 / old-backup migration: estimates review XP from stored reviews. Pure and idempotent.
import { State } from 'ts-fsrs'
import type { DayRecord, ReviewEntry } from '../db'
import { reviewXp } from './award'

const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * Review XP per local day from a review history, at the live review rates but without the
 * retained bonus (intervals aren't stored): due reviews only (stateBefore not New), each card
 * paid at most once per day. No quiet cap (it is an estimate).
 */
export function estimateReviewXp(reviews: Pick<ReviewEntry, 'cardId' | 'rating' | 'stateBefore' | 'reviewedAt'>[]): Map<string, number> {
  const sorted = [...reviews].sort((a, b) => +new Date(a.reviewedAt) - +new Date(b.reviewedAt))
  const out = new Map<string, number>()
  const paid = new Set<string>()
  for (const r of sorted) {
    const date = localDate(new Date(r.reviewedAt))
    const key = `${date}|${r.cardId}`
    if (paid.has(key)) continue
    const xp = reviewXp({ rating: r.rating as number, stateBefore: r.stateBefore ?? State.New, due: true })
    if (xp <= 0) continue
    paid.add(key)
    out.set(date, (out.get(date) ?? 0) + xp)
  }
  return out
}

/**
 * The day records that need writing: each day with reviews and no `xpBackfill` flag gets the
 * estimate added to `xp` (existing XP is kept) and to `xpBy.review`, and is flagged. A day with
 * reviews but no record is created. Days already flagged, or without reviews, are left alone.
 */
export function backfillDays(
  days: DayRecord[],
  reviews: Pick<ReviewEntry, 'cardId' | 'rating' | 'stateBefore' | 'reviewedAt'>[],
): DayRecord[] {
  if (!reviews.length) return []
  const withReviews = new Set(reviews.map((r) => localDate(new Date(r.reviewedAt))))
  const estimate = estimateReviewXp(reviews)
  const byDate = new Map(days.map((d) => [d.date, d]))
  const changed: DayRecord[] = []
  for (const date of withReviews) {
    const existing = byDate.get(date)
    if (existing?.xpBackfill) continue
    const add = estimate.get(date) ?? 0
    const day: DayRecord = existing ? { ...existing } : { date, answers: {}, finished: [] }
    if (add > 0) {
      day.xp = (day.xp ?? 0) + add
      day.xpBy = { ...day.xpBy, review: (day.xpBy?.review ?? 0) + add }
    }
    day.xpBackfill = true
    changed.push(day)
  }
  return changed
}

