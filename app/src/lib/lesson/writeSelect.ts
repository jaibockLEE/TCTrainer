// Which characters a guided run asks the student to write. Pure and deterministic (no rng, no clock, no DB).
// Exports: WRITE_CHARS_PER_RUN, WRITE_CHARS_PER_WORD, WriteCandidates, WriteSelection, writeChars, selectWriteChars.
//
// Order of need: (1) characters of words introduced in this run, (2) least guided progress (reliable guided reps
// relative to the reps the character needs) then most missed, (3) least recently written, then lesson order.
// A character appears once; a multi-character word contributes at most its 2 weakest characters, kept together
// in word order. Characters without stroke data are never picked. Characters that already write from memory
// ('unguided') are skipped, unless nothing else qualifies.
import { isUnguided, requiredReliable, RELIABLE_MAX_MISTAKES, type WritingProfile } from '../writing.ts'
import { writtenForm, type Word } from '../vocab.ts'

/** Characters written in one guided run (about 20 reps). */
export const WRITE_CHARS_PER_RUN = 4
/** A multi-character word contributes at most this many characters per run. */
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

export interface WriteSelection { wordId: string; char: string }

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
 * Picks up to `limit` characters from the lesson's words (in lesson order, duplicates already removed).
 * `isNew` marks words introduced in this run. The result is in lesson order, a word's characters together.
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
  const seen = new Set<string>()
  const perWord = new Map<string, number>()
  const picked: Cand[] = []
  for (const c of pool) {
    if (picked.length >= limit) break
    if (seen.has(c.char)) continue
    const n = perWord.get(c.wordId) ?? 0
    if (n >= WRITE_CHARS_PER_WORD) continue
    seen.add(c.char)
    perWord.set(c.wordId, n + 1)
    picked.push(c)
  }
  return picked.sort((a, b) => a.order - b.order || a.idx - b.idx).map((c) => ({ wordId: c.wordId, char: c.char }))
}
