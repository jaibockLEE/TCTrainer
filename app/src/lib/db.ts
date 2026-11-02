import Dexie, { type EntityTable } from 'dexie'
import type { Card, Grade, State } from 'ts-fsrs'
import { backfillDays } from './xp/backfill'
import { backfillMastery } from './masteryBackfill'

/** Flashcard skills, then one skill per exercise. */
export type Skill = 'recognition' | 'recall' | 'listening' | 'pinyin' | 'meaning' | 'speaking' | 'writing'

export interface StudyCard extends Card {
  /** `${wordId}:${skill}` */
  id: string
  wordId: string
  skill: Skill
  /** When the card was first introduced (local date string, YYYY-MM-DD). */
  introduced: string
  /** Writing cards: unguided first tries made, and how badly they went (0 per Good, 1 per Hard, 2 per Again). Absent on cards from before tries were counted. */
  tries?: number
  struggle?: number
  /** Writing cards: guided traces still to do, set by how the first tries went. */
  guidedLeft?: number
}

/** Append-only history; the source of truth for future syncing. */
export interface ReviewEntry {
  id?: number
  cardId: string
  rating: Grade
  stateBefore: State
  reviewedAt: Date
  durationMs: number
  /** Set on rows that arrived from the account (lib/sync): they are not uploaded again. Never set by study code. */
  fromSync?: boolean
}

export type XpSource = 'lesson' | 'review' | 'learn' | 'goal'
export type XpBy = Partial<Record<XpSource, number>>

/** What the student did on one day, for the daily goal and the streak. */
export interface DayRecord {
  /** Local date, YYYY-MM-DD. */
  date: string
  /** Answers given per exercise. */
  answers: Record<string, number>
  /** Exercises with at least one session finished. */
  finished: string[]
  /** The day-complete rule this record follows (absent: the original rule). */
  rule?: number
  /** Whether today's study was completed (rule 2 on). */
  complete?: boolean
  /** Guided-lesson XP earned this day (absent: 0). Doesn't affect the day-complete rule. */
  xp?: number
  /** Where this day's XP came from (absent: not tracked; xp is the total). */
  xpBy?: XpBy
  /** XP credited this day per lesson id ("2-3"), goal cheer excluded; the sum never exceeds `xp`. Absent before the Focus leaderboard version. */
  xpByLesson?: Record<string, number>
  /** Set once review XP was estimated from this day's stored reviews (Dexie v4 upgrade or restore of an older backup). */
  xpBackfill?: boolean
  /** Active time in guided lessons this day, ms (absent: 0). Counts toward the recall part of the goal. */
  lessonMs?: number
  /** Guided-lesson runs finished this day (absent: 0). A finished run counts toward the recall part of the goal. */
  lessonRuns?: number
}

/** What the student has done in a guided lesson. */
export interface LessonProgress {
  /** lessonKey(book, lesson), e.g. "4-5". */
  lessonId: string
  completedAt: Date
  /** Finished runs. */
  runs: number
  /** First-try accuracy, 0-1: best and latest run. */
  bestAccuracy: number
  lastAccuracy: number
  xpTotal: number
  /** Finished runs on `date` (local), for the repeat-day XP taper. Absent on older records. */
  runsToday?: { date: string; n: number }
  /** Word ids missed in the latest run, with how many times. */
  missed: Record<string, number>
}

/** Cross-run mastery of a word ('w:<wordId>') or a character ('c:<char>'); see lib/mastery.ts. */
export interface MasteryRecord {
  key: string
  kind: 'word' | 'char'
  /** Word 0-5 (New, Seen, Recognised, Recalled, Written, Mastered); character 0-3. Never drops. */
  level: number
  /** Local day (YYYY-MM-DD) of the latest level gain. */
  lastGainDay: string
  /** Distinct local days of qualifying evidence (word: first-try recalls; char: qualified writes), last 10. */
  passDays: string[]
  lastXpDay?: string
  /** Characters: epoch ms of the latest write. */
  lastWritten?: number
  /** Characters: guided-writing profile (lib/writing.ts). Unindexed, optional, so no schema bump. */
  writing?: WritingProfile
  updatedAt: number
}

/** One finished write of a character: mistakes, local day, and whether the guide outline was shown. */
export interface WritingAttempt { m: number; d: string; mode: 'guided' | 'blind' }

/** Per-character writing history behind the adaptive guided/blank-square system; see lib/writing.ts for the rules. */
export interface WritingProfile {
  /** Guided attempts completed, and those with <= 2 stroke mistakes and no demo. */
  guided: number
  reliable: number
  /** The latest 8 attempts (guided and blank), oldest first. */
  attempts: WritingAttempt[]
  /** Blank-square attempts and the successful ones; the distinct days of the successes since the last failure. */
  blind: number
  blindOk: number
  blindDays: string[]
  /** Reliable guided attempts needed before a blank square (recomputed after every attempt). */
  requiredReliable: number
  /** After a failed blank attempt: reliable guided count + 2, which replaces the stroke-based target. */
  reqOverride?: number
  /** Stroke count of the character when last written. */
  strokes?: number
}

/**
 * A guided run in progress, so a lesson can be resumed (lib/lesson/resume.ts owns the content). Transient:
 * not part of backups. One row per lesson; `snapshot` is null once the run was finished or discarded, and the
 * row then only remembers `lastUsed` so the next run picks other sentences.
 */
export interface LessonRunRow {
  lessonId: string
  /** Epoch ms of the last save; resumes are offered for 14 days. */
  savedAt: number
  /** Schema version of `snapshot`. */
  v: number
  /** Lesson file signature (its byte length) when the run was saved; a changed lesson file voids the run. */
  sig: number
  /** Progress to show on the Resume button: exercises answered so far, and the total. */
  at: number
  of: number
  /** The runner state and its companions (see resume.ts), or null. */
  snapshot: unknown
  /** Dialogue line ids the latest run's plan used. */
  lastUsed: string[]
}

/**
 * Sync bookkeeping for optional accounts (lib/sync/state.ts owns the shape). One record, key 'main'.
 * Local to this device: never part of a backup.
 */
export interface SyncStateRow {
  key: string
  [field: string]: unknown
}

export const db = new Dexie('tctrainer') as Dexie & {
  cards: EntityTable<StudyCard, 'id'>
  reviews: EntityTable<ReviewEntry, 'id'>
  days: EntityTable<DayRecord, 'date'>
  lessons: EntityTable<LessonProgress, 'lessonId'>
  lessonRuns: EntityTable<LessonRunRow, 'lessonId'>
  mastery: EntityTable<MasteryRecord, 'key'>
  syncState: EntityTable<SyncStateRow, 'key'>
}

db.version(1).stores({
  cards: 'id, wordId, skill, due, state, introduced',
  reviews: '++id, cardId, reviewedAt',
})

const FLASHCARD_SKILLS = ['recognition', 'recall', 'listening']

/** Daily records rebuilt from a review history (answers only; finished sessions aren't recorded there). */
export function daysFromReviews(reviews: Pick<ReviewEntry, 'cardId' | 'reviewedAt'>[]): DayRecord[] {
  const days = new Map<string, DayRecord>()
  for (const r of reviews) {
    const date = today(new Date(r.reviewedAt))
    const skill = r.cardId.split(':')[1]
    const exercise = FLASHCARD_SKILLS.includes(skill) ? 'flashcards' : skill
    const day = days.get(date) ?? { date, answers: {}, finished: [] }
    day.answers[exercise] = (day.answers[exercise] ?? 0) + 1
    days.set(date, day)
  }
  return [...days.values()]
}

// Version 2 adds daily records, backfilled from the review history so
// existing practice counts toward the streak.
db.version(2).stores({ days: 'date' }).upgrade(async (tx) => {
  await tx.table<DayRecord>('days').bulkPut(daysFromReviews(await tx.table<ReviewEntry>('reviews').toArray()))
})

// Version 3 adds per-lesson completion records for guided lessons (a new, empty table).
db.version(3).stores({ lessons: 'lessonId, completedAt' })

// Version 4 estimates review XP for existing days (see xp/backfill.ts). No schema change.
db.version(4).stores({}).upgrade(async (tx) => {
  const reviews = await tx.table<ReviewEntry>('reviews').toArray()
  if (!reviews.length) return
  const days = tx.table<DayRecord>('days')
  const changed = backfillDays(await days.toArray(), reviews)
  if (changed.length) await days.bulkPut(changed)
})

// Version 5 adds lessonRuns: guided runs in progress (transient, kept out of backups). No upgrade needed.
db.version(5).stores({ lessonRuns: 'lessonId, savedAt' })

// Version 6 adds mastery (cross-run word/character levels), backfilled from the cards. lastGainDay is the migration day.
db.version(6).stores({ mastery: 'key, kind, level' }).upgrade(async (tx) => {
  const rows = backfillMastery(await tx.table<StudyCard>('cards').toArray(), today())
  if (rows.length) await tx.table<MasteryRecord>('mastery').bulkPut(rows)
})

// Version 7 adds syncState: account sync bookkeeping (cursor, revisions, dirty pages). A new, empty table; not backed up.
db.version(7).stores({ syncState: 'key' })

export function today(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
