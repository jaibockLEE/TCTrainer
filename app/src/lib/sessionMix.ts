// How a practice session mixes its words (Review, Weak words, Practice by skill, lesson-page practice). Pure, no storage.
//
// A word has one card per skill (lib/srs.ts), and its cards are usually due together, so a list sorted by due date (or by
// weakness) brings the same word back-to-back as different question types. The rules here:
// - One card per word per batch (mixBatch): the first card of each word in the list's priority order (most overdue /
//   weakest), filling the batch with other words first. Its other skill cards stay due and are not shown in this batch.
//   A later batch of the same run ("Keep practicing") prefers words not seen yet in the run; a word already seen may
//   bring another skill only when no other word is left.
// - Random order within the batch (the selection still follows the priority).
// - A card that comes back within the session (a miss, a learning step) is put a few cards later, never right next to a
//   card of the same word (requeue).
// - Words end per WORD: once a word has been answered right MAX_CORRECT_PER_SESSION times in a row (any of its cards,
//   lib/srs.ts sessionRightStreak), none of its cards comes back in that session (dropWord). The schedule is untouched:
//   dropped cards stay due.

import type { StudyCard } from './db'

export interface WordCard { id: string; wordId: string }

/** "Keep practicing": the next batch of a run, leaving out the words finished in it (components/Review.tsx). */
export type MoreBatch = (finished: ReadonlySet<string>) => Promise<StudyCard[]>

export interface MixOptions {
  /** Words already offered in this run (earlier batches). Updated with this batch's words. */
  seen?: Set<string>
  /** Words that are finished for this run (answered right enough times in a row): never picked. */
  exclude?: ReadonlySet<string>
  /** Random source for the order (tests inject one). */
  rng?: () => number
}

/** A Fisher-Yates shuffle into a new array. */
export function shuffle<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * One batch: at most one card per word, at most `limit` cards (Infinity: every word), from `items` in priority order
 * (the first card of a word is the one taken). Words not in `seen` first, then (only to fill the batch) words already
 * seen in this run. Words in `exclude` are skipped. The batch comes back shuffled; its words are added to `seen`.
 */
export function mixBatch<T extends WordCard>(items: readonly T[], limit: number, opts: MixOptions = {}): T[] {
  const { seen, exclude, rng = Math.random } = opts
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : Infinity
  const taken = new Set<string>()
  const picked: T[] = []
  for (const pass of [false, true]) {
    for (const c of items) {
      if (picked.length >= max) break
      if (taken.has(c.wordId) || exclude?.has(c.wordId)) continue
      if ((seen?.has(c.wordId) ?? false) !== pass) continue
      taken.add(c.wordId)
      picked.push(c)
    }
  }
  if (seen) for (const w of taken) seen.add(w)
  return shuffle(picked, rng)
}

/** How many different words a list of cards holds (the Home "Review N due words" and weak-words counts). */
export function wordCount(items: readonly { wordId: string }[]): number {
  return new Set(items.map((c) => c.wordId)).size
}

/**
 * Where a card that comes back goes in the rest of the queue (`rest`: the queue without the card just answered). Wanted:
 * `wanted` cards later (clamped to the queue). Never right after the card just answered (index 0, unless the queue is
 * empty) and never next to another card of the same word: the nearest such position after `wanted`, else before it.
 * If no position avoids the word, `wanted` (clamped).
 */
export function requeueIndex(rest: readonly WordCard[], wordId: string, wanted: number): number {
  if (!rest.length) return 0
  const at = Math.min(rest.length, Math.max(1, Math.floor(wanted)))
  const ok = (i: number) => rest[i - 1]?.wordId !== wordId && rest[i]?.wordId !== wordId
  for (let i = at; i <= rest.length; i++) if (ok(i)) return i
  for (let i = at - 1; i >= 1; i--) if (ok(i)) return i
  return at
}

/** The rest of the queue with `card` put back a few cards later (3 to 5, as before), spaced from its own word. */
export function requeue<T extends WordCard>(rest: readonly T[], card: T, rng: () => number = Math.random): T[] {
  const at = requeueIndex(rest, card.wordId, 3 + Math.floor(rng() * 3))
  return [...rest.slice(0, at), card, ...rest.slice(at)]
}

/** The queue without any card of a finished word (its cards stay due in the schedule). */
export function dropWord<T extends WordCard>(queue: readonly T[], wordId: string): T[] {
  return queue.filter((c) => c.wordId !== wordId)
}

/**
 * A new batch that follows the card just answered: if it would start with that same word, a card of another word goes
 * first (the batch is already one card per word, so swapping with the second is enough).
 */
export function notFirst<T extends WordCard>(batch: readonly T[], wordId: string | undefined): T[] {
  const out = [...batch]
  if (wordId !== undefined && out.length > 1 && out[0].wordId === wordId) [out[0], out[1]] = [out[1], out[0]]
  return out
}

/**
 * The queue after answering its first card. `wordFinished`: the answer made the word's right-in-a-row count reach
 * MAX_CORRECT_PER_SESSION, so every other card of the word left in the queue goes too (they stay due). `comesBack`: the
 * rated card when it returns in this session (requeue, spaced from its word), else null.
 */
export function afterAnswer<T extends WordCard>(queue: readonly T[], comesBack: T | null, wordFinished: boolean, rng: () => number = Math.random): T[] {
  const answered = queue[0]
  let rest = queue.slice(1)
  if (wordFinished && answered) rest = dropWord(rest, answered.wordId)
  return comesBack ? requeue(rest, comesBack, rng) : rest
}

/**
 * The next batch from a fixed list that does not change as the learner answers (weak words): mixBatch over the cards not
 * offered yet in this run. Adds the batch's card ids to `offered`.
 */
export function nextMixedBatch<T extends WordCard>(items: readonly T[], offered: Set<string>, limit: number, opts: MixOptions = {}): T[] {
  const batch = mixBatch(items.filter((c) => !offered.has(c.id)), limit, opts)
  for (const c of batch) offered.add(c.id)
  return batch
}

/** How one card of a "Say it in Chinese" round ended for the queue (see afterRound). */
export interface RoundOutcome<T> { comesBack: T | null; wordFinished: boolean }

/**
 * The queue after a "Say it in Chinese" round (components/Review.tsx): the round's cards (taken from the head of the
 * queue, asked together) leave it; a word whose right-in-a-row count reached MAX_CORRECT_PER_SESSION takes its other cards
 * with it; a card that comes back in this session is put back a few cards later, spaced from its word, one after the
 * other in the round's order (the same rules as afterAnswer, card by card).
 */
export function afterRound<T extends WordCard>(queue: readonly T[], round: readonly T[], outcomes: readonly RoundOutcome<T>[], rng: () => number = Math.random): T[] {
  const asked = new Set<T>(round)
  let rest = queue.filter((c) => !asked.has(c))
  round.forEach((c, i) => { if (outcomes[i]?.wordFinished) rest = dropWord(rest, c.wordId) })
  for (const o of outcomes) if (o?.comesBack) rest = requeue(rest, o.comesBack, rng)
  return rest
}

/**
 * The cards at the head of the queue that make the next "Say it in Chinese" round: consecutive speaking cards of different
 * words that have not been in a round yet and that `fits` (a word the round can ask), at most `max`; none (an empty list)
 * when fewer than `min` qualify, so the single-card exercise is used.
 * `scan` > 0 (Practice -> Speaking with the speaking mix, lib/speech/speakMix.ts): the card on top must qualify, then the
 * round also gathers qualifying cards from the first `scan` cards, stepping over the ones that do not (those are asked
 * on their own afterwards, in their order).
 */
export function roundFromQueue<T extends WordCard & { skill: string }>(queue: readonly T[], seen: ReadonlySet<string>, fits: (c: T) => boolean, min = 3, max = 5, scan = 0): T[] {
  const out: T[] = []
  const words = new Set<string>()
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]
    if (out.length >= max) break
    if (scan > 0 && i >= scan) break
    const ok = c.skill === 'speaking' && !seen.has(c.id) && !words.has(c.wordId) && fits(c)
    if (!ok) {
      if (scan > 0 && i > 0) continue
      break
    }
    words.add(c.wordId)
    out.push(c)
  }
  return out.length >= min ? out : []
}
