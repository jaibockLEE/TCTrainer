/**
 * Converters between the app's Dexie row shapes and the synced wire shapes of shared/pages.ts, plus the
 * backup rebuild used by `GET /api/account/export`. Pure: no Dexie, DOM or Node imports.
 *
 * The row interfaces below are STRUCTURAL copies of app/src/lib/db.ts (StudyCard, ReviewEntry, DayRecord,
 * LessonProgress, MasteryRecord): the app's own types are assignable to them. Rows may carry unknown extra
 * fields; every converter keeps them (and drops `undefined` values), so rows -> wire -> rows is exact.
 * Inputs are never mutated and outputs never share objects with inputs.
 *
 * Signatures
 *   cardToWire(c: CardRow): SyncCard                      Date due/last_review -> epoch ms
 *   cardFromWire(w: SyncCard): CardRow                    epoch ms -> Date (last_review only when present)
 *   reviewToRow(e: ReviewEntryRow): ReviewRow             -> [cardId, rating, stateBefore, tMs, durMs]; durMs rounded
 *                                                         and clamped to 0..3_600_000 (the validator's range);
 *                                                         the local autoincrement `id` is not synced
 *   reviewFromRow(r: ReviewRow): ReviewEntryRow           no `id` (Dexie assigns one on insert)
 *   dayToWire(d: DayRow): SyncDay / dayFromWire(w: SyncDay): DayRow           deep copies (day strings stay strings)
 *   lessonToWire(l: LessonRow): SyncLesson                completedAt Date -> epoch ms
 *   lessonFromWire(w: SyncLesson): LessonRow              epoch ms -> Date
 *   masteryToWire(m: MasteryRow): SyncMastery / masteryFromWire(w: SyncMastery): MasteryRow   deep copies
 *                                                         (the writing profile and lastWritten travel unchanged)
 *   groupCards(rows: CardRow[]): PageDraft<'cards'>[]           by pageIdForCard(wordId)
 *   groupMastery(rows: MasteryRow[]): PageDraft<'mastery'>[]    by pageIdForMastery(key)
 *   groupDays(rows: DayRow[]): PageDraft<'days'>[]              by month 'YYYY-MM' (rows with a bad date are skipped)
 *   groupLessons(rows: LessonRow[]): PageDraft<'lessons'>[]     the single page 'all' (none when there are no rows)
 *   groupReviews(rows, deviceId, firstChunk = 0): PageDraft<'reviews'>[]
 *                                                         sorted by (time, cardId), chunks of <= MAX_REVIEW_ROWS rows,
 *                                                         chunk counter n = firstChunk, firstChunk + 1, ...
 *   groupRowsIntoPages(kind, rows, opts?): PageDraft[]    dispatcher over the five helpers above
 *   pagesToBackup(pages, now = new Date()): BackupJson    format-5 backup JSON from stored pages (see below)
 */
import { MAX_REVIEW_ROWS } from './validate'
import {
  LESSONS_PAGE_ID,
  PAGE_SCHEMA,
  pageIdForCard,
  pageIdForDay,
  pageIdForMastery,
  pageIdForReviews,
  type PageOf,
  type ReviewRow,
  type SyncCard,
  type SyncDay,
  type SyncLesson,
  type SyncMastery,
} from './pages'
import type { PageKind } from './types'

// ---------------------------------------------------------------- Dexie row shapes (structural)

export interface CardRow {
  id: string
  wordId: string
  skill: string
  introduced: string
  due: Date
  stability: number
  difficulty: number
  elapsed_days: number
  scheduled_days: number
  learning_steps: number
  reps: number
  lapses: number
  state: number
  last_review?: Date | null
  tries?: number
  struggle?: number
  guidedLeft?: number
}

export interface ReviewEntryRow {
  id?: number
  cardId: string
  rating: number
  stateBefore: number
  reviewedAt: Date
  durationMs: number
}

export interface DayRow {
  date: string
  answers: Record<string, number>
  finished: string[]
  rule?: number
  complete?: boolean
  xp?: number
  xpBy?: Record<string, number | undefined>
  xpByLesson?: Record<string, number>
  xpBackfill?: boolean
  lessonMs?: number
  lessonRuns?: number
}

export interface LessonRow {
  lessonId: string
  completedAt: Date
  runs: number
  bestAccuracy: number
  lastAccuracy: number
  xpTotal: number
  runsToday?: { date: string; n: number }
  missed: Record<string, number>
}

export interface MasteryRow {
  key: string
  kind: 'word' | 'char'
  level: number
  lastGainDay: string
  passDays: string[]
  lastXpDay?: string
  lastWritten?: number
  writing?: object
  updatedAt: number
}

// ---------------------------------------------------------------- helpers

/** Deep copy of JSON-like data (plain objects, arrays, primitives); `undefined` properties are dropped. */
function copy<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => copy(x)) as T
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined || k === '__proto__') continue
      out[k] = copy(x)
    }
    return out as T
  }
  return v
}

type Rec = Record<string, unknown>
const ms = (d: Date): number => d.getTime()

// ---------------------------------------------------------------- cards

export function cardToWire(c: CardRow): SyncCard {
  const { due, last_review, ...rest } = c
  const out = { ...copy(rest as unknown as Rec), due: ms(due) } as unknown as SyncCard
  if (last_review !== undefined && last_review !== null) out.last_review = ms(last_review)
  return out
}

export function cardFromWire(w: SyncCard): CardRow {
  const { due, last_review, ...rest } = w
  const out = { ...copy(rest as unknown as Rec), due: new Date(due) } as unknown as CardRow
  if (typeof last_review === 'number') out.last_review = new Date(last_review)
  return out
}

// ---------------------------------------------------------------- reviews

const MAX_DUR_MS = 3_600_000

export function reviewToRow(e: ReviewEntryRow): ReviewRow {
  const dur = Number.isFinite(e.durationMs) ? Math.min(MAX_DUR_MS, Math.max(0, Math.round(e.durationMs))) : 0
  return [e.cardId, e.rating, e.stateBefore, ms(e.reviewedAt), dur]
}

export function reviewFromRow(r: ReviewRow): ReviewEntryRow {
  return { cardId: r[0], rating: r[1], stateBefore: r[2], reviewedAt: new Date(r[3]), durationMs: r[4] }
}

// ---------------------------------------------------------------- days, lessons, mastery

export const dayToWire = (d: DayRow): SyncDay => copy(d) as unknown as SyncDay
export const dayFromWire = (w: SyncDay): DayRow => copy(w) as unknown as DayRow

export function lessonToWire(l: LessonRow): SyncLesson {
  const { completedAt, ...rest } = l
  return { ...copy(rest as unknown as Rec), completedAt: ms(completedAt) } as unknown as SyncLesson
}

export function lessonFromWire(w: SyncLesson): LessonRow {
  const { completedAt, ...rest } = w
  return { ...copy(rest as unknown as Rec), completedAt: new Date(completedAt) } as unknown as LessonRow
}

export const masteryToWire = (m: MasteryRow): SyncMastery => copy(m) as unknown as SyncMastery
export const masteryFromWire = (w: SyncMastery): MasteryRow => copy(w) as unknown as MasteryRow

// ---------------------------------------------------------------- grouping rows into pages

export interface PageDraft<K extends PageKind = PageKind> {
  kind: K
  pageId: string
  data: PageOf[K]
}

const byId = <T extends { pageId: string }>(a: T, b: T) => (a.pageId < b.pageId ? -1 : a.pageId > b.pageId ? 1 : 0)

export function groupCards(rows: readonly CardRow[]): PageDraft<'cards'>[] {
  const pages = new Map<string, PageDraft<'cards'>>()
  for (const c of rows) {
    const pageId = pageIdForCard(c.wordId)
    let p = pages.get(pageId)
    if (!p) pages.set(pageId, (p = { kind: 'cards', pageId, data: { schema: PAGE_SCHEMA, cards: {} } }))
    p.data.cards[c.id] = cardToWire(c)
  }
  return [...pages.values()].sort(byId)
}

export function groupMastery(rows: readonly MasteryRow[]): PageDraft<'mastery'>[] {
  const pages = new Map<string, PageDraft<'mastery'>>()
  for (const m of rows) {
    const pageId = pageIdForMastery(m.key)
    let p = pages.get(pageId)
    if (!p) pages.set(pageId, (p = { kind: 'mastery', pageId, data: { schema: PAGE_SCHEMA, rows: {} } }))
    p.data.rows[m.key] = masteryToWire(m)
  }
  return [...pages.values()].sort(byId)
}

export function groupDays(rows: readonly DayRow[]): PageDraft<'days'>[] {
  const pages = new Map<string, PageDraft<'days'>>()
  for (const d of rows) {
    let pageId: string
    try { pageId = pageIdForDay(d.date) } catch { continue }
    let p = pages.get(pageId)
    if (!p) pages.set(pageId, (p = { kind: 'days', pageId, data: { schema: PAGE_SCHEMA, month: pageId, days: {} } }))
    p.data.days[d.date] = dayToWire(d)
  }
  return [...pages.values()].sort(byId)
}

export function groupLessons(rows: readonly LessonRow[]): PageDraft<'lessons'>[] {
  if (rows.length === 0) return []
  const lessons: Record<string, SyncLesson> = {}
  for (const l of rows) lessons[l.lessonId] = lessonToWire(l)
  return [{ kind: 'lessons', pageId: LESSONS_PAGE_ID, data: { schema: PAGE_SCHEMA, lessons } }]
}

export function groupReviews(rows: readonly ReviewEntryRow[], deviceId: string, firstChunk = 0): PageDraft<'reviews'>[] {
  const sorted = rows.map(reviewToRow).sort((a, b) => a[3] - b[3] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const out: PageDraft<'reviews'>[] = []
  for (let i = 0; i < sorted.length; i += MAX_REVIEW_ROWS) {
    const n = firstChunk + out.length
    out.push({
      kind: 'reviews',
      pageId: pageIdForReviews(deviceId, n),
      data: { schema: PAGE_SCHEMA, deviceId, n, rows: sorted.slice(i, i + MAX_REVIEW_ROWS) },
    })
  }
  return out
}

export interface RowsOf {
  cards: CardRow[]
  mastery: MasteryRow[]
  days: DayRow[]
  lessons: LessonRow[]
  reviews: ReviewEntryRow[]
}

export function groupRowsIntoPages<K extends PageKind>(
  kind: K,
  rows: readonly RowsOf[K][number][],
  opts: { deviceId?: string; firstChunk?: number } = {},
): PageDraft<K>[] {
  const r = rows as readonly unknown[]
  switch (kind) {
    case 'cards': return groupCards(r as CardRow[]) as PageDraft<K>[]
    case 'mastery': return groupMastery(r as MasteryRow[]) as PageDraft<K>[]
    case 'days': return groupDays(r as DayRow[]) as PageDraft<K>[]
    case 'lessons': return groupLessons(r as LessonRow[]) as PageDraft<K>[]
    default: return groupReviews(r as ReviewEntryRow[], opts.deviceId ?? '', opts.firstChunk ?? 0) as PageDraft<K>[]
  }
}

// ---------------------------------------------------------------- backup

/** Same number as BACKUP_FORMAT in app/src/lib/backup.ts (a test keeps them equal). */
export const EXPORT_BACKUP_FORMAT = 5

/** The JSON form of app/src/lib/backup.ts `Backup`: dates are ISO strings, exactly what JSON.stringify of the Dexie rows gives. */
export interface BackupJson {
  app: 'tc-trainer'
  format: number
  exportedAt: string
  cards: Rec[]
  reviews: Rec[]
  days: Rec[]
  lessons: Rec[]
  mastery: Rec[]
  settings: Rec
}

const iso = (t: unknown): string | undefined => {
  if (typeof t !== 'number' || !Number.isFinite(t)) return undefined
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}
const obj = (v: unknown): Rec => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : {})
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Rebuilds the app's format-5 backup file from the user's stored pages (`{kind, data}[]`, any order, any number of
 * pages per kind). The result is the JSON shape createBackup() writes: ISO date strings, `mastery` rows included,
 * `settings` empty and no `voice` (neither is synced), and restorable by the app's parseBackup. Rows are sorted
 * (cards by id, reviews by time then card, days by date, lessons by id, mastery by key); duplicate reviews
 * (same card and instant, e.g. the same row in two chunks) are written once.
 */
export function pagesToBackup(pages: readonly { kind: PageKind | string; data: unknown }[], now: Date = new Date()): BackupJson {
  const cards: Rec[] = [], days: Rec[] = [], lessons: Rec[] = [], mastery: Rec[] = []
  const reviews = new Map<string, { t: number; row: Rec }>()
  for (const p of pages) {
    const d = obj(p.data)
    if (p.kind === 'cards') {
      for (const w of Object.values(obj(d.cards))) {
        const c = obj(w)
        const due = iso(c.due)
        if (typeof c.id !== 'string' || due === undefined) continue
        const row: Rec = { ...copy(c), due }
        const lr = iso(c.last_review)
        if (lr !== undefined) row.last_review = lr
        else delete row.last_review
        cards.push(row)
      }
    } else if (p.kind === 'reviews') {
      for (const r of Array.isArray(d.rows) ? (d.rows as unknown[]) : []) {
        if (!Array.isArray(r) || typeof r[0] !== 'string') continue
        const reviewedAt = iso(r[3])
        if (reviewedAt === undefined) continue
        reviews.set(`${r[0]}|${r[3]}`, { t: r[3] as number, row: { cardId: r[0], rating: r[1], stateBefore: r[2], reviewedAt, durationMs: r[4] } })
      }
    } else if (p.kind === 'days') {
      for (const w of Object.values(obj(d.days))) if (typeof obj(w).date === 'string') days.push(copy(obj(w)))
    } else if (p.kind === 'lessons') {
      for (const w of Object.values(obj(d.lessons))) {
        const l = obj(w)
        const completedAt = iso(l.completedAt)
        if (typeof l.lessonId !== 'string' || completedAt === undefined) continue
        lessons.push({ ...copy(l), completedAt })
      }
    } else if (p.kind === 'mastery') {
      for (const w of Object.values(obj(d.rows))) if (typeof obj(w).key === 'string') mastery.push(copy(obj(w)))
    }
  }
  const str = (r: Rec, k: string) => String(r[k])
  return {
    app: 'tc-trainer',
    format: EXPORT_BACKUP_FORMAT,
    exportedAt: now.toISOString(),
    cards: cards.sort((a, b) => cmp(str(a, 'id'), str(b, 'id'))),
    reviews: [...reviews.values()].sort((a, b) => a.t - b.t || cmp(str(a.row, 'cardId'), str(b.row, 'cardId'))).map((x) => x.row),
    days: days.sort((a, b) => cmp(str(a, 'date'), str(b, 'date'))),
    lessons: lessons.sort((a, b) => cmp(str(a, 'lessonId'), str(b, 'lessonId'))),
    mastery: mastery.sort((a, b) => cmp(str(a, 'key'), str(b, 'key'))),
    settings: {},
  }
}
