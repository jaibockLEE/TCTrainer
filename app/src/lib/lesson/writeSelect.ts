// Which words a guided run asks the student to write. Pure and deterministic (no rng, no clock, no DB).
// Exports: WRITE_CHARS_PER_RUN, WRITE_CHARS_MAX_PER_RUN, WRITE_REPS_LONG, WriteCandidates, WriteSelection, writeChars,
// writeRepsFor, selectWriteChars.
//
// Owner's rule: the learner writes the ENTIRE word the pinyin says. A selected word is written whole: every CJK
// character of its written form (lib/vocab.ts writtenForm), in order, repeats included (謝謝 = 謝 then 謝), and also
// characters another word of the same run already has (結婚了 after 畢業了 still writes 了).
// Order of need (which words to write): (1) characters of words introduced in this run, (2) least guided progress
// (reliable guided reps relative to the reps the character needs) then most missed, (3) least recently written, then
// lesson order. The ranking is per character; the best-ranked character pulls in its whole word. A character already
// covered by a word picked earlier in the run does not pull in a second word (but is written again inside one).
//  - budget: the word's written characters (repeats included) count against WRITE_CHARS_PER_RUN (4); a word is added
//    while the budget is not yet used up, and the last word may overshoot it, but a run never exceeds
//    WRITE_CHARS_MAX_PER_RUN (6) characters (a word that would push it past that is skipped in favour of a smaller one
//    further down the ranking);
//  - a word longer than that cap (7-10 characters: 臺灣歷史博物館, 紅樹林自然保留區, 臺灣原住民族文化園區) can only be the
//    run's single word: it is taken only when nothing is picked yet, and then the run stops. It gets WRITE_REPS_LONG (3)
//    reps instead of 5 (writeRepsFor), so a run stays at most 30 character writes.
// Characters without stroke data (data/noStrokes.ts) cannot be drawn: they stay in the word as already-filled boxes
// (WriteSelection.form + fixed), are not written and do not count; a word with no drawable character is never picked.
// Characters that already write from memory ('unguided') do not start a word, unless nothing else qualifies.
import { isUnguided, requiredReliable, RELIABLE_MAX_MISTAKES, type WritingProfile } from '../writing.ts'
import { writtenForm, type Word } from '../vocab.ts'
import { WRITE_REPS } from './writeScore.ts'

/** Characters written in one guided run (about 20 character writes); the budget a run aims for. */
export const WRITE_CHARS_PER_RUN = 4
/** A run never writes more than this many characters, even when the last word overshoots the budget (except one oversize word alone). */
export const WRITE_CHARS_MAX_PER_RUN = 6
/** Reps for a word longer than WRITE_CHARS_MAX_PER_RUN (the fewest that can still qualify: QUALIFY_UNASSISTED). */
export const WRITE_REPS_LONG = 3

/** Reps a word of `n` written characters gets: WRITE_REPS (5), or WRITE_REPS_LONG (3) above WRITE_CHARS_MAX_PER_RUN. */
export const writeRepsFor = (n: number): number => (n > WRITE_CHARS_MAX_PER_RUN ? WRITE_REPS_LONG : WRITE_REPS)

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

/**
 * A word to write: `chars` are the characters to write, in word order (repeats included). When some of the word's
 * characters have no stroke data, `form` is the whole word (its CJK characters) and `fixed` their positions in it:
 * they are shown already filled. Both are absent when every character is written (form = chars).
 */
export interface WriteSelection { wordId: string; chars: string[]; form?: string; fixed?: number[] }

const CJK = /[㐀-鿿]/

/** The word's CJK characters in order, repeats included (謝謝 = 謝, 謝): everything a write step shows. */
export function writeChars(w: Word): string[] {
  return [...writtenForm(w)].filter((c) => CJK.test(c))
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
  const words = new Map<string, { order: number; sel: WriteSelection }>()
  items.forEach(({ word, isNew }, order) => {
    if (words.has(word.id)) return
    const form = writeChars(word)
    const fixed = form.flatMap((c, idx) => (input.strokeChars.has(c) ? [] : [idx]))
    const chars = form.filter((c) => input.strokeChars.has(c))
    if (!chars.length) return
    words.set(word.id, { order, sel: fixed.length ? { wordId: word.id, chars, form: form.join(''), fixed } : { wordId: word.id, chars } })
    form.forEach((char, idx) => {
      if (input.strokeChars.has(char)) all.push(candidate(input.profiles.get(char), { wordId: word.id, char, order, idx, isNew }))
    })
  })
  const fresh = all.filter((c) => !c.graduated)
  const pool = (fresh.length ? fresh : all).sort(cmp)
  const cap = Math.max(limit, Math.min(WRITE_CHARS_MAX_PER_RUN, limit + 2))
  const seen = new Set<string>()
  const taken = new Set<string>()
  const picked: { order: number; sel: WriteSelection }[] = []
  let used = 0
  for (const c of pool) {
    if (used >= limit) break
    if (seen.has(c.char) || taken.has(c.wordId)) continue
    const w = words.get(c.wordId)
    if (!w) continue
    const n = w.sel.chars.length
    // A word longer than the cap only ever goes alone (and ends the selection).
    const alone = n > cap
    if (alone ? picked.length > 0 : used + n > cap) continue
    taken.add(c.wordId)
    for (const x of w.sel.chars) seen.add(x)
    used += n
    picked.push(w)
    if (alone) break
  }
  return picked.sort((a, b) => a.order - b.order).map((p) => p.sel)
}
