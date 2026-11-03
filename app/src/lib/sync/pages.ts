// Between Dexie rows and synced pages: apply a server page into local rows (merge), and build the pages to upload.
import { canon } from '@shared/merge/util'
import { mergePage, prefsCanon } from '@shared/merge'
import {
  cardFromWire, dayFromWire, dayToWire, groupCards, groupDays, groupLessons, groupMastery, groupReviews,
  lessonFromWire, lessonToWire, masteryFromWire, masteryToWire, reviewFromRow, type PageDraft,
} from '@shared/convert'
import { MAX_REVIEW_ROWS } from '@shared/validate'
import { emptyPage, LESSONS_PAGE_ID, pageIdForCard, pageNumber, type CardsPage, type ReviewsChunk, type SyncCard } from '@shared/pages'
import type { PageKind } from '@shared/types'
import type { ReviewEntry } from '../db'
import { dirtyKey, getTracker } from './dirty'
import { settingsPrefs, type PrefsStore } from './prefsStore'
import type { AppDb } from './state'

export interface ApplyResult {
  /** The merged page holds something the server page lacked: upload it. */
  needsPush: boolean
  /** Local rows written. */
  written: number
}

/** Merges a page received from the server into the local rows. Hooks are exempt for this transaction only. */
export async function applyServerPage(db: AppDb, kind: PageKind, pageId: string, data: unknown, prefs: PrefsStore = settingsPrefs): Promise<ApplyResult> {
  const tracker = getTracker(db)
  const tables = [db.cards, db.reviews, db.days, db.lessons, db.mastery]
  let result: ApplyResult = { needsPush: false, written: 0 }
  await db.transaction('rw', tables, async (tx) => {
    tracker.exempt(tx)
    result = await applyInTx(db, kind, pageId, data, prefs)
  })
  return result
}

async function applyInTx(db: AppDb, kind: PageKind, pageId: string, data: unknown, prefs: PrefsStore): Promise<ApplyResult> {
  if (kind === 'reviews') return applyReviews(db, data)
  if (kind === 'cards') {
    const srv = mergePage('cards', null, data)
    const wordIds = [...new Set(Object.values(srv.cards).map((c) => c.wordId).filter((w): w is string => typeof w === 'string'))]
    const rows = wordIds.length ? await db.cards.where('wordId').anyOf(wordIds).toArray() : []
    const local: CardsPage = groupCards(rows.filter((r) => pageIdForCard(r.wordId) === pageId))[0]?.data ?? emptyPage('cards')
    const merged = mergePage('cards', local, srv)
    const put = Object.entries(merged.cards).filter(([id, c]) => canon(c) !== canon(local.cards[id])).map(([, c]) => cardFromWire(c as SyncCard))
    if (put.length) await db.cards.bulkPut(put as never)
    return { needsPush: canon(merged) !== canon(srv), written: put.length }
  }
  if (kind === 'mastery') {
    const srv = mergePage('mastery', null, data)
    const keys = Object.keys(srv.rows)
    const local = emptyPage('mastery')
    ;(await db.mastery.bulkGet(keys)).forEach((r) => { if (r) local.rows[r.key] = masteryToWire(r) })
    const merged = mergePage('mastery', local, srv)
    const put = Object.entries(merged.rows).filter(([k, m]) => canon(m) !== canon(local.rows[k])).map(([, m]) => masteryFromWire(m))
    if (put.length) await db.mastery.bulkPut(put as never)
    return { needsPush: canon(merged) !== canon(srv), written: put.length }
  }
  if (kind === 'days') {
    const srv = mergePage('days', null, data)
    const dates = Object.keys(srv.days)
    const local = emptyPage('days', srv.month || pageId)
    ;(await db.days.bulkGet(dates)).forEach((r) => { if (r) local.days[r.date] = dayToWire(r) })
    const merged = mergePage('days', local, srv)
    const put = Object.entries(merged.days).filter(([k, d]) => canon(d) !== canon(local.days[k])).map(([, d]) => dayFromWire(d))
    if (put.length) await db.days.bulkPut(put as never)
    return { needsPush: canon(merged) !== canon(srv), written: put.length }
  }
  // lessons
  const srv = mergePage('lessons', null, data)
  const ids = Object.keys(srv.lessons)
  const local = emptyPage('lessons')
  ;(await db.lessons.bulkGet(ids)).forEach((r) => { if (r) local.lessons[r.lessonId] = lessonToWire(r) })
  const mine = prefs.get()
  if (mine) local.prefs = mine
  const merged = mergePage('lessons', local, srv)
  // The merged ticks and settings become this device's (device-specific settings are never part of them).
  if (prefsCanon(merged.prefs) !== prefsCanon(mine)) prefs.apply(merged.prefs)
  const put = Object.entries(merged.lessons).filter(([k, l]) => canon(l) !== canon(local.lessons[k])).map(([, l]) => lessonFromWire(l))
  if (put.length) await db.lessons.bulkPut(put as never)
  return { needsPush: canon(merged) !== canon(srv), written: put.length }
}

/** Reviews are a set: insert the rows that do not exist locally (same card at the same instant). */
async function applyReviews(db: AppDb, data: unknown): Promise<ApplyResult> {
  const chunk: ReviewsChunk = mergePage('reviews', null, data)
  if (!chunk.rows.length) return { needsPush: false, written: 0 }
  const times = [...new Set(chunk.rows.map((r) => r[3]))].map((t) => new Date(t))
  const have = new Set<string>()
  for (const e of await db.reviews.where('reviewedAt').anyOf(times).toArray()) have.add(`${e.cardId}|${+e.reviewedAt}`)
  const add = chunk.rows.filter((r) => !have.has(`${r[0]}|${r[3]}`)).map((r) => ({ ...reviewFromRow(r), fromSync: true }) as ReviewEntry)
  if (add.length) await db.reviews.bulkAdd(add)
  return { needsPush: false, written: add.length }
}

// ---------------------------------------------------------------- upload side

export interface UploadPage {
  key: string
  kind: PageKind
  pageId: string
  page: number
  data: unknown
}

const toUpload = (d: PageDraft): UploadPage => ({ key: dirtyKey(d.kind, d.pageId), kind: d.kind, pageId: d.pageId, page: pageNumber(d.kind, d.pageId), data: d.data })

/** Builds the pages for dirty keys from the local rows. A dirty page with no rows left is simply skipped. */
export async function buildDirtyPages(db: AppDb, keys: string[], prefs: PrefsStore = settingsPrefs): Promise<UploadPage[]> {
  const want = new Map<PageKind, Set<string>>()
  for (const k of keys) {
    const i = k.indexOf(':')
    const kind = k.slice(0, i) as PageKind
    if (!want.has(kind)) want.set(kind, new Set())
    want.get(kind)!.add(k.slice(i + 1))
  }
  const out: UploadPage[] = []
  const cards = want.get('cards')
  if (cards?.size) out.push(...groupCards(await db.cards.toArray()).filter((p) => cards.has(p.pageId)).map(toUpload))
  const mastery = want.get('mastery')
  if (mastery?.size) {
    out.push(...groupMastery(await db.mastery.toArray()).filter((p) => mastery.has(p.pageId)).map(toUpload))
  }
  for (const month of want.get('days') ?? []) {
    out.push(...groupDays(await db.days.where('date').between(month + '-', month + '-￿').toArray()).map(toUpload))
  }
  if (want.get('lessons')?.size) {
    const draft = groupLessons(await db.lessons.toArray())[0] ?? { kind: 'lessons' as const, pageId: LESSONS_PAGE_ID, data: emptyPage('lessons') }
    const mine = prefs.get()
    // With neither lesson records nor preferences there is nothing to say.
    if (mine) draft.data = { ...draft.data, prefs: mine }
    if (mine || Object.keys(draft.data.lessons).length) out.push(toUpload(draft))
  }
  return out
}

export interface ReviewChunkUpload extends UploadPage {
  /** After this chunk is accepted every review row up to this id is uploaded. */
  upToId: number
  rows: number
}

/**
 * New reviews (rows after `lastPushedReviewId` that did not come from the account) as chunks of at most
 * MAX_REVIEW_ROWS, numbered from `nextN`. `total` counts the unsent rows.
 */
export async function buildReviewChunks(db: AppDb, deviceId: string, lastPushedReviewId: number, nextN: number): Promise<{ chunks: ReviewChunkUpload[]; total: number; maxId: number }> {
  const all = await db.reviews.where(':id').above(lastPushedReviewId).toArray()
  if (!all.length) return { chunks: [], total: 0, maxId: 0 }
  const maxId = all[all.length - 1]!.id!
  const own = all.filter((r) => !r.fromSync)
  const chunks: ReviewChunkUpload[] = []
  for (let i = 0; i < own.length; i += MAX_REVIEW_ROWS) {
    const slice = own.slice(i, i + MAX_REVIEW_ROWS)
    const draft = groupReviews(slice, deviceId, nextN + chunks.length)[0]!
    const last = i + MAX_REVIEW_ROWS >= own.length
    chunks.push({ ...toUpload(draft), upToId: last ? maxId : slice[slice.length - 1]!.id!, rows: slice.length })
  }
  // Only came-from-account rows after the last id: nothing to upload, but the counter can move on.
  return { chunks, total: own.length, maxId }
}

export async function countUnsentReviews(db: AppDb, lastPushedReviewId: number): Promise<number> {
  return db.reviews.where(':id').above(lastPushedReviewId).filter((r) => !r.fromSync).count()
}

export async function hasLocalProgress(db: AppDb): Promise<boolean> {
  const counts = await Promise.all([db.cards.count(), db.reviews.count(), db.days.count(), db.lessons.count(), db.mastery.count()])
  return counts.some((n) => n > 0)
}
