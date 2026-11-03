/**
 * The CONTRACT for synced page payloads (design B). Pure TypeScript, JSON-serialisable, no DOM, Node or Dexie types.
 *
 * Conventions
 * - Dates are EPOCH MILLISECONDS (numbers): `due`, `last_review`, `completedAt`, `lastWritten`, `updatedAt`, review `tMs`.
 *   Day strings (`date`, `introduced`, `lastGainDay`, `passDays`, `runsToday.date`) stay local `YYYY-MM-DD` strings as in Dexie.
 *   The client converts Date <-> number at the edge (Dexie rows hold Date; the wire never does).
 * - Every payload carries `schema` (PAGE_SCHEMA). Merges keep the larger one.
 * - Every row type allows unknown extra keys (`[extra: string]: unknown`): merges keep them, so a newer client's
 *   fields survive a round trip through an older client or the Worker.
 * - Each row repeats its own key field (`id`, `date`, `lessonId`, `key`) exactly as Dexie stores it; the record key
 *   of the page map equals it (validated).
 */
import { SYNC_SCHEMA } from './constants'
import type { SyncPrefs } from './merge/prefs'
import type { PageKind } from './types'

export const PAGE_SCHEMA = SYNC_SCHEMA

export const CARD_PAGES = 32
export const MASTERY_PAGES = 16
/** The id of the single lessons page. */
export const LESSONS_PAGE_ID = 'all'

export type SyncSkill = 'recognition' | 'recall' | 'listening' | 'pinyin' | 'meaning' | 'speaking' | 'writing'
export const SYNC_SKILLS: readonly SyncSkill[] = ['recognition', 'recall', 'listening', 'pinyin', 'meaning', 'speaking', 'writing']

/** A StudyCard (ts-fsrs Card + app fields) with its two Dates as epoch ms. */
export interface SyncCard {
  /** `${wordId}:${skill}` */
  id: string
  wordId: string
  skill: SyncSkill
  /** Local date the card was first introduced. */
  introduced: string
  /** Epoch ms. */
  due: number
  stability: number
  difficulty: number
  elapsed_days: number
  scheduled_days: number
  learning_steps: number
  reps: number
  lapses: number
  /** ts-fsrs State: 0 New, 1 Learning, 2 Review, 3 Relearning. */
  state: number
  /** Epoch ms; absent for a card never reviewed. */
  last_review?: number
  tries?: number
  struggle?: number
  guidedLeft?: number
  /** Optional: the device that wrote the record; the last tie-break of a card merge (smaller wins). */
  deviceId?: string
  [extra: string]: unknown
}

export interface CardsPage {
  schema: number
  cards: Record<string, SyncCard>
}

/** One review: `[cardId, rating 1..4, stateBefore 0..3, tMs, durMs]`. */
export type ReviewRow = [cardId: string, rating: number, stateBefore: number, tMs: number, durMs: number]

/** An (almost) immutable chunk of reviews written by one device. At most MAX_REVIEW_ROWS rows. */
export interface ReviewsChunk {
  schema: number
  deviceId: string
  n: number
  rows: ReviewRow[]
}

export type SyncXpBy = Record<string, number>

export interface SyncDay {
  date: string
  answers: Record<string, number>
  finished: string[]
  rule?: number
  complete?: boolean
  xp?: number
  xpBy?: SyncXpBy
  /** XP credited that day per guided lesson / word's lesson, keyed by lesson id ("2-3"). Merged by per-key max. */
  xpByLesson?: Record<string, number>
  xpBackfill?: boolean
  lessonMs?: number
  lessonRuns?: number
  [extra: string]: unknown
}

export interface DaysPage {
  schema: number
  /** `YYYY-MM` */
  month: string
  days: Record<string, SyncDay>
}

export interface SyncLesson {
  lessonId: string
  /** Epoch ms. */
  completedAt: number
  runs: number
  bestAccuracy: number
  lastAccuracy: number
  xpTotal: number
  runsToday?: { date: string; n: number }
  missed: Record<string, number>
  [extra: string]: unknown
}

export interface LessonsPage {
  schema: number
  lessons: Record<string, SyncLesson>
  /** Learner preferences that follow the account (lesson ticks + a small allowlist of settings); see shared/merge/prefs.ts. */
  prefs?: SyncPrefs
}

export interface SyncWritingAttempt { m: number; d: string; mode: 'guided' | 'blind'; [extra: string]: unknown }

export interface SyncWritingProfile {
  guided: number
  reliable: number
  attempts: SyncWritingAttempt[]
  blind: number
  blindOk: number
  blindDays: string[]
  requiredReliable: number
  reqOverride?: number
  strokes?: number
  [extra: string]: unknown
}

export interface SyncMastery {
  /** 'w:<wordId>' or 'c:<char>' */
  key: string
  kind: 'word' | 'char'
  level: number
  lastGainDay: string
  passDays: string[]
  lastXpDay?: string
  lastWritten?: number
  writing?: SyncWritingProfile
  updatedAt: number
  [extra: string]: unknown
}

export interface MasteryPage {
  schema: number
  rows: Record<string, SyncMastery>
}

export interface PageOf {
  cards: CardsPage
  reviews: ReviewsChunk
  days: DaysPage
  lessons: LessonsPage
  mastery: MasteryPage
}
export type AnyPage = PageOf[PageKind]

// ---------------------------------------------------------------- page ids (shared by client and Worker)

/** FNV-1a, 32 bit, over the UTF-16 code units of `s`. Unsigned. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const pad2 = (n: number) => (n < 10 ? '0' : '') + n

/** 'c00'..'c31' for a word id (all of a word's skills share a page). */
export function pageIdForCard(wordId: string): string {
  return 'c' + pad2(fnv1a(wordId) % CARD_PAGES)
}

/** The page of a card row: by its wordId, so one word's skills live together. */
export function pageIdForCardRow(card: { wordId: string }): string {
  return pageIdForCard(card.wordId)
}

/** 'm00'..'m15' for a mastery key ('w:...' / 'c:...'). */
export function pageIdForMastery(key: string): string {
  return 'm' + pad2(fnv1a(key) % MASTERY_PAGES)
}

/** 'YYYY-MM' of a local date string 'YYYY-MM-DD'. Throws RangeError on anything else. */
export function pageIdForDay(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError('bad date: ' + date)
  return date.slice(0, 7)
}

export function pageIdForLessons(): string {
  return LESSONS_PAGE_ID
}

/** `${deviceId}:${n}` */
export function pageIdForReviews(deviceId: string, n: number): string {
  return `${deviceId}:${n}`
}

/** The page id of a payload (cards/mastery pages have no single id inside them, so they return undefined). */
export function pageIdOfPage(kind: PageKind, data: unknown): string | undefined {
  const d = data as { month?: unknown; deviceId?: unknown; n?: unknown } | null
  if (!d || typeof d !== 'object') return undefined
  if (kind === 'days') return typeof d.month === 'string' ? d.month : undefined
  if (kind === 'lessons') return LESSONS_PAGE_ID
  if (kind === 'reviews') return typeof d.deviceId === 'string' && typeof d.n === 'number' ? pageIdForReviews(d.deviceId, d.n) : undefined
  return undefined
}

const REVIEW_HASH_SPACE = 1 << 20

/**
 * The INTEGER stored in `pages.page` and sent as SyncPage.page / PushPage.page:
 * cards 0..31, mastery 0..15, lessons 0, days = year*12 + month-1 (e.g. 2026-11 -> 24322),
 * reviews = n * 2^20 + fnv1a(deviceId) mod 2^20. A (very unlikely) reviews collision between two devices of one
 * account is harmless: reviews merge as a set union, so the two chunks just share a page.
 * Returns -1 for an id that does not belong to `kind`.
 */
export function pageNumber(kind: PageKind, id: string): number {
  if (kind === 'cards') return /^c\d\d$/.test(id) && +id.slice(1) < CARD_PAGES ? +id.slice(1) : -1
  if (kind === 'mastery') return /^m\d\d$/.test(id) && +id.slice(1) < MASTERY_PAGES ? +id.slice(1) : -1
  if (kind === 'lessons') return id === LESSONS_PAGE_ID ? 0 : -1
  if (kind === 'days') {
    const m = /^(\d{4})-(\d{2})$/.exec(id)
    return m && +m[2] >= 1 && +m[2] <= 12 ? +m[1] * 12 + +m[2] - 1 : -1
  }
  const i = id.lastIndexOf(':')
  const n = i > 0 ? Number(id.slice(i + 1)) : NaN
  return Number.isSafeInteger(n) && n >= 0 && n < 2 ** 32 ? n * REVIEW_HASH_SPACE + (fnv1a(id.slice(0, i)) % REVIEW_HASH_SPACE) : -1
}

/** Inverse of pageNumber for every kind except 'reviews' (its number does not hold the device id). */
export function pageIdFromNumber(kind: PageKind, num: number): string | undefined {
  if (!Number.isSafeInteger(num) || num < 0) return undefined
  if (kind === 'cards') return num < CARD_PAGES ? 'c' + pad2(num) : undefined
  if (kind === 'mastery') return num < MASTERY_PAGES ? 'm' + pad2(num) : undefined
  if (kind === 'lessons') return num === 0 ? LESSONS_PAGE_ID : undefined
  if (kind === 'days') {
    const y = Math.floor(num / 12)
    return y >= 1000 && y <= 9999 ? `${y}-${pad2((num % 12) + 1)}` : undefined
  }
  return undefined
}

// ---------------------------------------------------------------- empty pages and wire envelope

export function emptyPage<K extends PageKind>(kind: K, id?: string): PageOf[K]
export function emptyPage(kind: PageKind, id?: string): AnyPage {
  switch (kind) {
    case 'cards': return { schema: PAGE_SCHEMA, cards: {} }
    case 'days': return { schema: PAGE_SCHEMA, month: id ?? '', days: {} }
    case 'lessons': return { schema: PAGE_SCHEMA, lessons: {} }
    case 'mastery': return { schema: PAGE_SCHEMA, rows: {} }
    case 'reviews': {
      const i = (id ?? '').lastIndexOf(':')
      return { schema: PAGE_SCHEMA, deviceId: i > 0 ? (id as string).slice(0, i) : '', n: i > 0 ? Number((id as string).slice(i + 1)) || 0 : 0, rows: [] }
    }
  }
}

/** A page as it travels: the existing `SyncPage`/`PushPage` carry `page` as the integer from pageNumber(). */
export interface PageEnvelope<K extends PageKind = PageKind> {
  kind: K
  /** Page id string (see pageIdFor*). */
  id: string
  data: PageOf[K]
}

export function envelope<K extends PageKind>(kind: K, id: string, data: PageOf[K]): PageEnvelope<K> {
  return { kind, id, data }
}

/** Number of UTF-8 bytes of the JSON text of `data`. No TextEncoder needed (shared code is DOM/Node free). */
export function jsonBytes(data: unknown): number {
  const s = JSON.stringify(data) ?? ''
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++ }
    else n += 3
  }
  return n
}
