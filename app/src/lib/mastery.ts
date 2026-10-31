// Cross-run mastery: a write-only evidence ledger beside FSRS (FSRS stays the only scheduler).
//
// Word ladder: 0 New, 1 Seen, 2 Recognised, 3 Recalled, 4 Written, 5 Mastered.
// Character ladder: 0 untouched, 1 traced with assists, 2 qualified, 3 fluent (qualified on 2 more distinct days).
// Rules: at most one word level gain per local day (a word's first day may go 0 -> 2); levels never drop;
// wrong answers change nothing. No streak/loss framing anywhere: the numbers only ever go up.
//
// Exports
//   types   MasteryKind, MasteryRecord (key 'w:<wordId>' | 'c:<char>'), EvidenceTier, MasteryCtx, Badge
//   const   MASTERY_CHANGED_EVENT ('tctrainer:mastery-changed'), notifyMasteryChanged()
//   pure    wordLevelAfter(prev, tier, correct, ctx), charLevelAfter(prev, {qualified, assisted}, today)
//           wordScore(level) = level/5; lessonMastery(book, lesson, map) and bookMastery(book, map) -> PERCENT 0-100
//           (mean word score over study, non-repeat words; unseen words count 0); levelHistogram(map, book?) -> number[6]
//           masteryBadge(lessonMasteryPct, histogram) -> 'mastered' | null (pct >= 85 and >= 80% of words at level >= 4)
//           needsRefresh(wordId, cards, now) (min retrievability of the word's started cards < 0.8)
//           wordWeight(level, {needsRefresh, missed}) = 1 + (5 - level) * 0.6 (+1 each flag)
//   db      recordEvidence(wordId, tier, correct, now?, ctx?), recordSeen(wordId), recordCharEvidence(char, {qualified, assisted}, now?),
//           getMastery(keys?) -> Map, useMastery() hook (Map, refreshed on the event)
// Evidence writers are best effort: they never throw into the answer path.
import { useEffect, useState } from 'react'
import { db, today as localDay, type MasteryRecord, type StudyCard } from './db'
import { retrievability } from './srs'
import { WORDS_BY_ID, STUDY_WORDS, findLesson } from './vocab'

export type { MasteryRecord }
export type MasteryKind = 'word' | 'char'
/** seen: intro shown; recognition/recall: first-try correct choice; writing: a written word (needs ctx.writtenLevelOk); review: standalone FSRS interval check only. */
export type EvidenceTier = 'seen' | 'recognition' | 'recall' | 'writing' | 'review'

export interface MasteryCtx {
  /** Local day, YYYY-MM-DD. */
  today: string
  /** All of the word's selected characters are qualified (char level >= 2); lets 'writing' evidence reach level 4. */
  writtenLevelOk?: boolean
  /** The rated card's FSRS interval; >= 21 lets a level-4 word become Mastered. */
  fsrsIntervalDays?: number
  /** Distinct days of first-try recall (defaults to passDays plus today). */
  recallDays?: number
  /** The word has no writeable characters: level 4 comes from a third distinct-day first-try recall. */
  unwriteable?: boolean
}

export const MASTERY_CHANGED_EVENT = 'tctrainer:mastery-changed'
export function notifyMasteryChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(MASTERY_CHANGED_EVENT))
  } catch { /* best effort */ }
}

const MAX_PASS_DAYS = 10
export const MASTERED_FSRS_DAYS = 21
export const REFRESH_RETRIEVABILITY = 0.8

type Prev = Pick<MasteryRecord, 'level' | 'lastGainDay' | 'passDays'> | null | undefined
export interface LevelResult { level: number; lastGainDay: string; passDays: string[]; gained: boolean }

const addDay = (days: string[], day: string) => (days.includes(day) ? days : [...days, day].slice(-MAX_PASS_DAYS))

/** The level the evidence points at (before the one-step and one-per-day limits). */
function tierLevel(tier: EvidenceTier, ctx: MasteryCtx): number {
  switch (tier) {
    case 'seen': return 1
    case 'recognition': return 2
    case 'recall': return 3
    case 'writing': return ctx.writtenLevelOk ? 4 : 3
    default: return 0
  }
}

/** A word's record after one piece of evidence. Pure. Wrong answers never change anything. */
export function wordLevelAfter(prev: Prev, tier: EvidenceTier, correct: boolean, ctx: MasteryCtx): LevelResult {
  const level = prev?.level ?? 0
  const lastGainDay = prev?.lastGainDay ?? ''
  const before = prev?.passDays ?? []
  if (!correct) return { level, lastGainDay, passDays: before, gained: false }

  const isRecall = tier === 'recall' || tier === 'writing'
  const passDays = isRecall ? addDay(before, ctx.today) : before
  const recallDays = ctx.recallDays ?? passDays.length

  let next = level
  if (level === 4) {
    if ((ctx.fsrsIntervalDays ?? 0) >= MASTERED_FSRS_DAYS || (isRecall && lastGainDay !== ctx.today)) next = 5
  } else if (level === 3 && ctx.unwriteable && tier === 'recall' && recallDays >= 3) {
    next = 4
  } else if (level < 4) {
    const target = tierLevel(tier, ctx)
    if (target > level) next = level === 0 ? Math.min(target, 2) : level + 1
  }
  // One gain per local day, except a word's first day, which may still reach Recognised.
  if (next > level && lastGainDay === ctx.today && !(level < 2 && next <= 2)) next = level
  const gained = next > level
  return { level: next, lastGainDay: gained ? ctx.today : lastGainDay, passDays, gained }
}

/** A character's record after one write. Qualified days are what count towards fluent. Pure. */
export function charLevelAfter(prev: Prev, ev: { qualified: boolean; assisted: boolean }, today: string): LevelResult {
  const level = prev?.level ?? 0
  const lastGainDay = prev?.lastGainDay ?? ''
  let passDays = prev?.passDays ?? []
  let next = level
  if (ev.qualified) {
    passDays = addDay(passDays, today)
    next = level < 2 ? 2 : passDays.length >= 3 ? 3 : level
  } else if (ev.assisted) {
    next = Math.max(level, 1)
  }
  const gained = next > level
  return { level: next, lastGainDay: gained ? today : lastGainDay, passDays, gained }
}

// ---- derived values -------------------------------------------------------------------

export const wordScore = (level: number): number => Math.max(0, Math.min(5, level)) / 5

const levelOf = (map: Map<string, MasteryRecord>, wordId: string) => map.get(`w:${wordId}`)?.level ?? 0
const meanPct = (ids: string[], map: Map<string, MasteryRecord>) =>
  ids.length ? (100 * ids.reduce((s, id) => s + wordScore(levelOf(map, id)), 0)) / ids.length : 0

/** Percent 0-100: mean word score over the lesson's study words (repeats excluded). */
export function lessonMastery(book: number, lesson: number, map: Map<string, MasteryRecord>): number {
  return meanPct((findLesson(book, lesson)?.words ?? []).filter((w) => !w.repeatOf).map((w) => w.id), map)
}

/** Percent 0-100: word-weighted mean over a book's study words. */
export function bookMastery(book: number, map: Map<string, MasteryRecord>): number {
  return meanPct(STUDY_WORDS.filter((w) => w.book === book).map((w) => w.id), map)
}

/** Study words per level 0-5, for one book or all. */
export function levelHistogram(map: Map<string, MasteryRecord>, book?: number): number[] {
  const h = [0, 0, 0, 0, 0, 0]
  for (const w of STUDY_WORDS) {
    if (book !== undefined && w.book !== book) continue
    h[Math.min(5, levelOf(map, w.id))]++
  }
  return h
}

export type Badge = 'mastered' | null
export function masteryBadge(lessonMasteryPct: number, histogram: number[]): Badge {
  const total = histogram.reduce((a, b) => a + b, 0)
  if (!total || lessonMasteryPct < 85) return null
  return (histogram[4] + histogram[5]) / total >= 0.8 ? 'mastered' : null
}

/** True when any started card of the word is below 80% retrievable (shown as "Ready for a refresh"). */
export function needsRefresh(wordId: string, cards: StudyCard[], now = new Date()): boolean {
  let min = 1
  let any = false
  for (const c of cards) {
    if (c.wordId !== wordId || c.state === 0) continue
    any = true
    min = Math.min(min, retrievability(c, now))
  }
  return any && min < REFRESH_RETRIEVABILITY
}

/** Planner selection weight: low levels, cards ready for a refresh and recently missed words weigh more. */
export function wordWeight(level: number, flags: { needsRefresh?: boolean; missed?: boolean } = {}): number {
  return 1 + (5 - level) * 0.6 + (flags.needsRefresh ? 1 : 0) + (flags.missed ? 1 : 0)
}

// ---- database layer -------------------------------------------------------------------

const wordKey = (wordId: string) => `w:${WORDS_BY_ID.get(wordId)?.repeatOf ?? wordId}`

/**
 * Records one piece of word evidence (repeat entries map to their original). Transactional, best effort:
 * returns the resulting record (null when nothing is stored for the word, or on failure). Wrong answers write nothing.
 */
export async function recordEvidence(
  wordId: string, tier: EvidenceTier, correct: boolean, now = new Date(), ctx: Partial<MasteryCtx> = {},
): Promise<MasteryRecord | null> {
  try {
    const key = wordKey(wordId)
    let out: MasteryRecord | null = null
    let changed = false
    await db.transaction('rw', db.mastery, async () => {
      const prev = await db.mastery.get(key)
      const r = wordLevelAfter(prev, tier, correct, { ...ctx, today: ctx.today ?? localDay(now) })
      const same = prev && r.level === prev.level && r.passDays.length === prev.passDays.length && r.lastGainDay === prev.lastGainDay
      if (prev && same) { out = prev; return }
      if (!prev && !r.gained) return
      out = { ...prev, key, kind: 'word', level: r.level, lastGainDay: r.lastGainDay, passDays: r.passDays, updatedAt: +now }
      await db.mastery.put(out)
      changed = true
    })
    if (changed) notifyMasteryChanged()
    return out
  } catch {
    return null
  }
}

/** An intro card was completed for the word. Fire and forget. */
export function recordSeen(wordId: string, now = new Date()): Promise<MasteryRecord | null> {
  return recordEvidence(wordId, 'seen', true, now)
}

/** Records one character write (see charLevelAfter). Best effort. */
export async function recordCharEvidence(
  char: string, ev: { qualified: boolean; assisted: boolean }, now = new Date(),
): Promise<MasteryRecord | null> {
  try {
    const key = `c:${char}`
    let out: MasteryRecord | null = null
    await db.transaction('rw', db.mastery, async () => {
      const prev = await db.mastery.get(key)
      const r = charLevelAfter(prev, ev, localDay(now))
      out = { ...prev, key, kind: 'char', level: r.level, lastGainDay: r.lastGainDay, passDays: r.passDays, lastWritten: +now, updatedAt: +now }
      await db.mastery.put(out)
    })
    notifyMasteryChanged()
    return out
  } catch {
    return null
  }
}

/** Mastery rows by key; all of them, or just `keys`. Empty map on failure. */
export async function getMastery(keys?: string[]): Promise<Map<string, MasteryRecord>> {
  try {
    const rows = keys ? (await db.mastery.bulkGet(keys)).filter((r): r is MasteryRecord => !!r) : await db.mastery.toArray()
    return new Map(rows.map((r) => [r.key, r]))
  } catch {
    return new Map()
  }
}

/** All mastery rows, loaded on mount and refreshed on MASTERY_CHANGED_EVENT. Empty until the first load. */
export function useMastery(): Map<string, MasteryRecord> {
  const [map, setMap] = useState<Map<string, MasteryRecord>>(() => new Map())
  useEffect(() => {
    let live = true
    const load = () => { getMastery().then((m) => { if (live) setMap(m) }) }
    load()
    window.addEventListener(MASTERY_CHANGED_EVENT, load)
    return () => { live = false; window.removeEventListener(MASTERY_CHANGED_EVENT, load) }
  }, [])
  return map
}
