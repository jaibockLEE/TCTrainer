// How many questions one practice session holds (Settings -> Lessons and books -> "Questions per practice session").
// Pure, no storage: the Study screen cuts each session's list (already in its order: due reviews by urgency, then new
// words, then extra practice) at the limit, and "Keep practicing" fetches the next batch. The cut never changes a card's
// schedule: cards left out stay due for the next session.
// No imports on purpose: lib/settings.ts reads the default from here.

/** The choices offered in Settings. 0 means "All" (no limit, the old behaviour). */
export const SESSION_SIZE_CHOICES = [10, 20, 30, 50, 0] as const
export const DEFAULT_SESSION_SIZE = 30
/** The stored value for "All". */
export const SESSION_SIZE_ALL = 0

/** The stored setting as a limit: a positive whole number, Infinity for "All", the default for anything broken. */
export function sessionLimit(size: unknown): number {
  if (size === SESSION_SIZE_ALL) return Infinity
  if (typeof size === 'number' && Number.isFinite(size) && size >= 1) return Math.round(size)
  return DEFAULT_SESSION_SIZE
}

/** The first `limit` items, in their order (all of them for Infinity). */
export function capSession<T>(items: readonly T[], limit: number): T[] {
  return Number.isFinite(limit) ? items.slice(0, Math.max(0, Math.floor(limit))) : [...items]
}

/**
 * Speaking sessions end with full sentences (`budget(k)`: how many a session of k word cards gets, lib/sentences.ts
 * sentenceBudget, about one per three words) and those count toward the limit too. The number of word cards a session
 * may take so that the cards plus their sentences stay within `limit`: the largest k with k + budget(k) <= limit
 * (30 -> 24 words + 6 sentences). Without a budget (sentences off), the limit itself. A limit too small for any
 * sentence takes words only (sentenceRoom then gives 0).
 */
export function wordCardLimit(limit: number, budget?: (words: number) => number): number {
  if (!Number.isFinite(limit)) return Infinity
  const cap = Math.max(0, Math.floor(limit))
  if (!budget) return cap
  for (let k = cap; k >= 1; k--) if (k + budget(k) <= cap) return k
  return cap
}

/** How many sentences still fit after `cards` word cards (Infinity without a limit). */
export function sentenceRoom(limit: number | undefined, cards: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return Infinity
  return Math.max(0, Math.floor(limit) - cards)
}

/**
 * The next batch from a fixed list that does not change as the learner answers (weak words): the items not offered yet,
 * in order, at most `limit`. Adds the batch to `offered`.
 */
export function nextBatch<T extends { id: string }>(items: readonly T[], offered: Set<string>, limit: number): T[] {
  const batch = capSession(items.filter((c) => !offered.has(c.id)), limit)
  for (const c of batch) offered.add(c.id)
  return batch
}
