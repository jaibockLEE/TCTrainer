// Which words (and so which characters) a guided run asks the student to write. Pure and deterministic (no rng, no clock, no DB).
// Exports: WRITE_CHARS_PER_RUN, WRITE_CHARS_MAX_PER_RUN, WRITE_WHOLE_WORD_MAX, WRITE_CHARS_PER_WORD, WriteCandidates,
// WriteSelection, writeChars, selectWriteChars.
//
// Order of need: (1) characters of words introduced in this run, (2) least guided progress (reliable guided reps
// relative to the reps the character needs) then most missed, (3) least recently written, then lesson order.
// The ranking is per character; the unit written is the WORD (each rep writes the word's characters in order):
//  - the best-ranked character not yet taken pulls in its word; a word of up to WRITE_WHOLE_WORD_MAX (4) writeable
//    characters is written whole (stronger or graduated characters of the word included, so the word reads in order);
//    a longer word contributes only its WRITE_CHARS_PER_WORD (2) weakest characters, kept in word order;
//  - a character already taken by an earlier word of the run is not written again (that word then keeps the rest);
//  - budget: all the word's characters count against WRITE_CHARS_PER_RUN (4); a word is added while the budget is not
//    yet used up, and the last word may overshoot it, but a run never exceeds WRITE_CHARS_MAX_PER_RUN (6) characters
//    (a word that would push it past that is skipped in favour of a smaller one further down the ranking).
// Characters without stroke data are never picked. Characters that already write from memory ('unguided') do not
// start a word, unless nothing else qualifies.
import { isUnguided, requiredReliable, RELIABLE_MAX_MISTAKES, type WritingProfile } from '../writing.ts'
import { writtenForm, type Word } from '../vocab.ts'

/** Characters written in one guided run (about 20 character writes); the budget a run aims for. */
export const WRITE_CHARS_PER_RUN = 4
/** A run never writes more than this many characters, even when the last word overshoots the budget. */
export const WRITE_CHARS_MAX_PER_RUN = 6
/** A word with at most this many writeable characters is written whole. */
export const WRITE_WHOLE_WORD_MAX = 4
/** A longer word contributes only this many (its weakest) characters. */
export const WRITE_CHARS_PER_WORD = 2

/** Everything the planner needs to choose characters; supplied by the caller so buildPlan stays pure. */
export interface WriteCandidates {
  /** Writing profiles by character (lib/writing.ts getWritingProfiles); missing = never written. */
  profiles: ReadonlyMap<string, WritingProfile>
  /** Characters that have stroke data (src/data/strokeChars.json). */
  strokeChars: ReadonlySet<string>
  /** The "Writing practice in guided lessons" setting; false plans no write steps. Default true. */
  enabled?: boolean
  /** Overrides WRITE_CHARS_PER_RUN. */
  perRun?: number
}

/** A word to write and its characters in word order. */
export interface WriteSelection { wordId: string; chars: string[] }

const CJK = /[㐀-鿿]/

/** The distinct writeable characters of a word, in order. */
export function writeChars(w: Word): string[] {
  return [...new Set([...writtenForm(w)].filter((c) => CJK.test(c)))]
}

interface Cand {
  wordId: string
  char: string
  order: number   // word position in the lesson
  idx: number     // character position in the word
  isNew: boolean
  ratio: number   // guided progress 0-1
  missed: number
  last: string    // day of the latest attempt, '' = never
  graduated: boolean
}

function candidate(p: WritingProfile | undefined, base: Pick<Cand, 'wordId' | 'char' | 'order' | 'idx' | 'isNew'>): Cand {
  const need = Math.max(1, requiredReliable(p, p?.strokes))
  return {
    ...base,
    ratio: p ? Math.min(1, p.reliable / need) : 0,
    missed: p ? p.attempts.filter((a) => a.m > RELIABLE_MAX_MISTAKES).length : 0,
    last: p ? p.attempts.reduce((d, a) => (a.d > d ? a.d : d), '') : '',
    graduated: isUnguided(p),
  }
}

const cmp = (a: Cand, b: Cand): number =>
  Number(b.isNew) - Number(a.isNew) || a.ratio - b.ratio || b.missed - a.missed
  || (a.last < b.last ? -1 : a.last > b.last ? 1 : 0) || a.order - b.order || a.idx - b.idx

/**
 * Picks the words to write from the lesson's words (in lesson order, duplicates already removed) within the
 * character budget `limit`. `isNew` marks words introduced in this run. The result is in lesson order.
 */
export function selectWriteChars(
  items: readonly { word: Word; isNew: boolean }[], input: WriteCandidates, limit = input.perRun ?? WRITE_CHARS_PER_RUN,
): WriteSelection[] {
  if (input.enabled === false || limit <= 0) return []
  const all: Cand[] = []
  items.forEach(({ word, isNew }, order) => {
    writeChars(word).forEach((char, idx) => {
      if (input.strokeChars.has(char)) all.push(candidate(input.profiles.get(char), { wordId: word.id, char, order, idx, isNew }))
    })
  })
  const fresh = all.filter((c) => !c.graduated)
  const pool = (fresh.length ? fresh : all).sort(cmp)
  const cap = Math.max(limit, Math.min(WRITE_CHARS_MAX_PER_RUN, limit + 2))
  const byWord = new Map<string, Cand[]>()
  for (const c of all) byWord.set(c.wordId, [...(byWord.get(c.wordId) ?? []), c])
  const seen = new Set<string>()
  const taken = new Set<string>()
  const picked: { order: number; sel: WriteSelection }[] = []
  let used = 0
  for (const c of pool) {
    if (used >= limit) break
    if (seen.has(c.char) || taken.has(c.wordId)) continue
    const open = (byWord.get(c.wordId) ?? []).filter((x) => !seen.has(x.char))   // word order
    const chosen = open.length <= WRITE_WHOLE_WORD_MAX
      ? open
      : [...open].sort(cmp).slice(0, WRITE_CHARS_PER_WORD).sort((a, b) => a.idx - b.idx)
    if (!chosen.length || used + chosen.length > cap) continue
    taken.add(c.wordId)
    for (const x of chosen) seen.add(x.char)
    used += chosen.length
    picked.push({ order: c.order, sel: { wordId: c.wordId, chars: chosen.map((x) => x.char) } })
  }
  return picked.sort((a, b) => a.order - b.order).map((p) => p.sel)
}
