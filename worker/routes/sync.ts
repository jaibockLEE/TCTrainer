// Sync: GET /api/sync/pull, POST /api/sync/push, POST /api/sync/reset (all need a session).
// Pages are merged on the server with the shared rules (shared/merge); page contents are never logged.
import {
  MAX_PULL_LIMIT,
  MAX_PUSH_BYTES,
  MAX_PUSH_PAGES,
  MAX_PAGE_BYTES,
  PAGE_KINDS,
  SYNC_SCHEMA,
  jsonBytes,
  mergePage,
  pageIdFromNumber,
  pageIdOfPage,
  pageNumber,
  validatePage,
  type PageKind,
  type PullResponse,
  type PushResponse,
  type PushResult,
  type SyncPage,
} from '../../shared'
import { canon } from '../../shared/merge/util'
import { nowMs } from '../auth/clock'
import { isResponse, requireSession } from '../auth/session'
import type { Db, Stmt } from '../db'
import { json, errorResponse } from '../http'
import { runAfterPush } from '../hooks'
import type { RouteContext, RouteHandler } from './types'

/** Clients older than this page format are told to update (426). Larger, unknown schemas are accepted. */
export const MIN_SYNC_SCHEMA = SYNC_SCHEMA
/** Lost optimistic-concurrency races are retried (re-read, re-merge) this many times per push. */
const MAX_ATTEMPTS = 3

const unavailable = () => errorResponse('unavailable')

interface UserRow { seq: number; epoch: number }

async function loadUser(db: Db, userId: string): Promise<UserRow | null> {
  return db.prepare('SELECT seq, epoch FROM users WHERE id = ? AND deleted = 0').bind(userId).first<UserRow>()
}

const epochChanged = (epoch: number) => json({ error: 'epoch_changed', epoch }, 409)

function parseData(text: string): unknown {
  try { return JSON.parse(text) } catch { return null }
}

// ---------------------------------------------------------------- pull

async function pull(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const q = new URL(request.url).searchParams
  const since = q.has('since') ? Number(q.get('since')) : 0
  const limitRaw = q.has('limit') ? Number(q.get('limit')) : MAX_PULL_LIMIT
  if (!Number.isSafeInteger(since) || since < 0 || !Number.isInteger(limitRaw) || limitRaw < 1) return errorResponse('bad_request')
  const limit = Math.min(limitRaw, MAX_PULL_LIMIT)
  try {
    // The user row is read first and pages are bounded by its seq, so a push that commits meanwhile is
    // picked up by the next pull instead of being skipped by the cursor.
    const user = await loadUser(db, s.userId)
    if (!user) return errorResponse('unauthorized')
    if (q.has('epoch') && Number(q.get('epoch')) !== user.epoch) return epochChanged(user.epoch)
    const { results } = await db
      .prepare('SELECT kind, page, rev, seq, data FROM pages WHERE user_id = ? AND seq > ? AND seq <= ? ORDER BY seq, kind, page LIMIT ?')
      .bind(s.userId, since, user.seq, limit + MAX_PULL_LIMIT)
      .all<{ kind: PageKind; page: number; rev: number; seq: number; data: string }>()
    // Pages written by one push share a seq and a cursor is a seq, so a group is never split across responses
    // (a group has at most MAX_PUSH_PAGES pages): drop a trailing partial group, unless it is the first one.
    let take = Math.min(results.length, limit)
    if (results.length > take && results[take]!.seq === results[take - 1]!.seq) {
      const boundary = results[take - 1]!.seq
      while (take > 0 && results[take - 1]!.seq === boundary) take--
      if (take === 0) while (take < results.length && results[take]!.seq === boundary) take++
    }
    const more = results.length > take
    const pages: SyncPage[] = results.slice(0, take).map((r) => ({ kind: r.kind, page: r.page, rev: r.rev, seq: r.seq, data: parseData(r.data) }))
    const body: PullResponse = { pages, seq: more ? pages[pages.length - 1]!.seq! : user.seq, more, epoch: user.epoch }
    return json(body)
  } catch {
    console.warn('sync: pull db error')
    return unavailable()
  }
}

// ---------------------------------------------------------------- push

interface Item {
  index: number
  kind: PageKind
  page: number
  baseRev: number
  incoming: unknown
  /** canon() of the validated incoming page, to tell whether the merge changed it. */
  incomingCanon: string
}

const asObject = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

/** Checks one pushed page; returns the work item or the rejection. */
function prepareItem(raw: unknown, index: number, now: number): Item | PushResult {
  const p = asObject(raw)
  const reject = (errors: string[], kind?: unknown, page?: unknown): PushResult => ({
    kind: (PAGE_KINDS as readonly unknown[]).includes(kind) ? (kind as PageKind) : 'cards',
    page: typeof page === 'number' ? page : -1,
    status: 'rejected',
    rev: typeof p?.baseRev === 'number' ? p.baseRev : 0,
    errors,
  })
  if (!p) return reject(['page must be an object'])
  const { kind, page, baseRev, data } = p
  if (!(PAGE_KINDS as readonly unknown[]).includes(kind)) return reject(['unknown page kind'], kind, page)
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0) return reject(['page must be a non-negative integer'], kind, page)
  if (typeof baseRev !== 'number' || !Number.isSafeInteger(baseRev) || baseRev < 0) return reject(['baseRev must be a non-negative integer'], kind, page)
  const k = kind as PageKind
  const pageId = k === 'reviews' ? pageIdOfPage(k, data) : pageIdFromNumber(k, page)
  if (pageId === undefined || pageNumber(k, pageId) !== page) return reject(['page number does not match the page'], kind, page)
  const v = validatePage(k, data, { now, pageId })
  if (!v.ok) return reject(v.errors, kind, page)
  return { index, kind: k, page, baseRev, incoming: v.data, incomingCanon: canon(v.data) }
}

const isItem = (x: Item | PushResult): x is Item => 'incoming' in x

interface Planned { item: Item; rev: number; stmt: Stmt; merged: unknown }

async function push(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s

  const declared = Number(request.headers.get('Content-Length') ?? 0)
  if (declared > MAX_PUSH_BYTES) return errorResponse('too_large')
  const text = await request.text()
  if (text.length > MAX_PUSH_BYTES || new TextEncoder().encode(text).length > MAX_PUSH_BYTES) return errorResponse('too_large')
  let body: Record<string, unknown> | null = null
  try { body = asObject(JSON.parse(text)) } catch { /* bad json */ }
  if (!body) return errorResponse('bad_request')
  const { deviceId, epoch, schema, pages } = body
  if (typeof deviceId !== 'string' || deviceId.length < 1 || deviceId.length > 64) return errorResponse('bad_request', 'deviceId is required')
  if (typeof schema !== 'number' || !Number.isInteger(schema)) return errorResponse('bad_request', 'schema is required')
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch)) return errorResponse('bad_request', 'epoch is required')
  if (!Array.isArray(pages)) return errorResponse('bad_request', 'pages is required')
  if (pages.length > MAX_PUSH_PAGES) return errorResponse('too_large', `at most ${MAX_PUSH_PAGES} pages per push`)
  if (schema < MIN_SYNC_SCHEMA) return errorResponse('upgrade_required')

  try {
    const user = await loadUser(db, s.userId)
    if (!user) return errorResponse('unauthorized')
    if (epoch !== user.epoch) return epochChanged(user.epoch)

    const results: (PushResult | undefined)[] = new Array(pages.length)
    let pending: Item[] = []
    const seen = new Set<string>()
    pages.forEach((raw, i) => {
      const it = prepareItem(raw, i, now)
      if (!isItem(it)) { results[i] = it; return }
      const key = `${it.kind}/${it.page}`
      if (seen.has(key)) { results[i] = { kind: it.kind, page: it.page, status: 'rejected', rev: it.baseRev, errors: ['page repeated in this push'] }; return }
      seen.add(key)
      pending.push(it)
    })

    const changed = new Set<PageKind>()
    for (let attempt = 0; attempt < MAX_ATTEMPTS && pending.length > 0; attempt++) {
      const planned: Planned[] = []
      for (const item of pending) {
        const row = await db
          .prepare('SELECT rev, data FROM pages WHERE user_id = ? AND kind = ? AND page = ?')
          .bind(s.userId, item.kind, item.page)
          .first<{ rev: number; data: string }>()
        const stored = row ? parseData(row.data) : null
        const merged = mergePage(item.kind, stored, item.incoming)
        const mergedCanon = canon(merged)
        const out = (rev: number): PushResult => ({
          kind: item.kind, page: item.page, status: 'ok', rev,
          ...(mergedCanon === item.incomingCanon ? {} : { data: merged }),
        })
        if (row && canon(stored) === mergedCanon) { results[item.index] = out(row.rev); continue } // replay: nothing to write
        if (jsonBytes(merged) > MAX_PAGE_BYTES) {
          results[item.index] = { kind: item.kind, page: item.page, status: 'rejected', rev: row?.rev ?? item.baseRev, errors: ['merged page too large'] }
          continue
        }
        const newSeq = '(SELECT seq FROM users WHERE id = ?)'
        const alive = 'EXISTS (SELECT 1 FROM users WHERE id = ? AND epoch = ?)'
        const stmt = row
          ? db
              .prepare(`UPDATE pages SET rev = rev + 1, seq = ${newSeq}, data = ? WHERE user_id = ? AND kind = ? AND page = ? AND rev = ? AND ${alive}`)
              .bind(s.userId, JSON.stringify(merged), s.userId, item.kind, item.page, row.rev, s.userId, epoch)
          : db
              .prepare(`INSERT INTO pages (user_id, kind, page, rev, seq, data) SELECT ?, ?, ?, 1, ${newSeq}, ? WHERE ${alive} ON CONFLICT (user_id, kind, page) DO NOTHING`)
              .bind(s.userId, item.kind, item.page, s.userId, JSON.stringify(merged), s.userId, epoch)
        planned.push({ item, rev: (row?.rev ?? 0) + 1, stmt, merged })
      }
      pending = []
      if (planned.length === 0) break
      // One seq increment for the whole batch; the page statements read the new value. A statement whose
      // `rev` guard fails (a competing write landed after our read) changes nothing and is retried.
      const bump = db.prepare('UPDATE users SET seq = seq + 1 WHERE id = ? AND epoch = ? AND deleted = 0').bind(s.userId, epoch)
      const res = await db.batch([bump, ...planned.map((p) => p.stmt)])
      if (res[0]!.changes === 0) {
        const now2 = await loadUser(db, s.userId)
        return now2 ? epochChanged(now2.epoch) : errorResponse('unauthorized')
      }
      planned.forEach((p, i) => {
        if (res[i + 1]!.changes > 0) {
          const mergedCanon = canon(p.merged)
          results[p.item.index] = {
            kind: p.item.kind, page: p.item.page, status: 'ok', rev: p.rev,
            ...(mergedCanon === p.item.incomingCanon ? {} : { data: p.merged }),
          }
          changed.add(p.item.kind)
        } else pending.push(p.item)
      })
    }
    for (const item of pending) {
      results[item.index] = { kind: item.kind, page: item.page, status: 'rejected', rev: item.baseRev, errors: ['conflict: try again'] }
    }

    const after = (await loadUser(db, s.userId)) ?? user
    if (changed.size > 0) await runAfterPush({ env, db, userId: s.userId, kinds: [...changed], now })
    const out: PushResponse = { pages: results as PushResult[], seq: after.seq, epoch: after.epoch }
    return json(out)
  } catch {
    console.warn('sync: push db error')
    return unavailable()
  }
}

// ---------------------------------------------------------------- reset

async function reset(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  let body: Record<string, unknown> | null = null
  try { body = asObject(JSON.parse(await request.text())) } catch { /* bad json */ }
  if (!body || body.confirm !== true) return errorResponse('bad_request', 'confirm: true is required')
  try {
    await db.batch([
      db.prepare('DELETE FROM pages WHERE user_id = ?').bind(s.userId),
      db.prepare('UPDATE users SET epoch = epoch + 1 WHERE id = ?').bind(s.userId),
    ])
    const user = await loadUser(db, s.userId)
    if (!user) return errorResponse('unauthorized')
    return json({ ok: true, epoch: user.epoch, seq: user.seq })
  } catch {
    console.warn('sync: reset db error')
    return unavailable()
  }
}

/** Handles /api/sync/*. */
export const syncRoutes: RouteHandler = async (c) => {
  const { path, request } = c
  if (!path.startsWith('/api/sync/')) return null
  const m = request.method
  if (path === '/api/sync/pull' && m === 'GET') return pull(c)
  if (path === '/api/sync/push' && m === 'POST') return push(c)
  if (path === '/api/sync/reset' && m === 'POST') return reset(c)
  return errorResponse('not_found')
}
