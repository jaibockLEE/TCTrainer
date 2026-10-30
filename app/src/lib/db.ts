import Dexie, { type EntityTable } from 'dexie'
import type { Card, Grade, State } from 'ts-fsrs'
import { backfillDays } from './xp/backfill'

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

export const db = new Dexie('tctrainer') as Dexie & {
  cards: EntityTable<StudyCard, 'id'>
  reviews: EntityTable<ReviewEntry, 'id'>
  days: EntityTable<DayRecord, 'date'>
  lessons: EntityTable<LessonProgress, 'lessonId'>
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

export function today(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
