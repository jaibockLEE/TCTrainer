// User feedback.
//   POST   /api/feedback {category, message, appVersion?, lang?, website?}   anyone (signed in or not) -> {ok: true}
//   GET    /api/admin/feedback?page=1&filter=all|unread                     super admin only: newest first, 50 per page
//   POST   /api/admin/feedback/:id/read {read?: boolean}                     super admin only: mark read (or unread)
//   DELETE /api/admin/feedback/:id                                           super admin only
//
// The public route needs only the D1 database (not FEATURE_ACCOUNTS), so signed-out learners can send feedback too.
// Defences, in order (nothing a refused request should not spend):
//   method, CSRF check (Origin + X-TCT header), JSON Content-Type, Content-Length and the bytes really read capped at
//   FEEDBACK_MAX_BODY_BYTES, the per-address rate limit binding FEEDBACK_LIMIT (fails closed), strict schema
//   (shared/feedback.ts: only known keys, fixed categories, cleaned message of 10..2000 characters), honeypot (`website`:
//   answered 200, nothing stored), then daily caps in D1: per address key, per account and a global ceiling.
// Privacy: the address is stored only as an HMAC (AUTH_SECRET, purpose 'feedback') of its rate-limit bucket; the account
// is attached only from a valid session cookie, never from the body; the user agent is cut to 200 characters. The message
// is plain text bound into prepared statements and is never logged or rendered as HTML. A missing table (migration 0009
// not applied) answers 503 'unavailable'.
import {
  FEEDBACK_MAX_BODY_BYTES, parseFeedback, type FeedbackCategory,
} from '../shared'
import { nowMs } from './auth/clock'
import { hmacHex } from './auth/crypto'
import { isResponse, readSessionToken, requireSession, withPendingCookie } from './auth/session'
import { getDb } from './db'
import type { Env } from './env'
import { csrfCheck, errorResponse, json } from './http'
import { clientIp, ipRateKey } from './ip'
import { requireSuper } from './routes/admin'
import type { RouteContext, RouteHandler } from './routes/types'

const DAY = 24 * 3600_000
/** Feedback one address (IPv4, or IPv6 /64) may send per UTC day. */
export const FEEDBACK_PER_ADDRESS_PER_DAY = 10
/** Feedback one account may send per UTC day (on top of the address cap). */
export const FEEDBACK_PER_ACCOUNT_PER_DAY = 10
/** Feedback stored per UTC day from everyone together: a ceiling against a distributed flood. */
export const FEEDBACK_GLOBAL_PER_DAY = 500
export const FEEDBACK_PAGE_SIZE = 50
const MAX_PAGE = 1000
const UA_MAX = 200
const ID = /^[0-9a-f-]{36}$/
const NO_STORE = { 'Cache-Control': 'no-store' }

/** The request body as text, or 'too_large' once more than `limit` bytes arrive, or null when it is not valid UTF-8. */
export async function readCapped(request: Request, limit = FEEDBACK_MAX_BODY_BYTES): Promise<string | 'too_large' | null> {
  const declared = request.headers.get('Content-Length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) return 'too_large'
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel().catch(() => undefined)
      return 'too_large'
    }
    chunks.push(value)
  }
  const all = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { all.set(c, at); at += c.byteLength }
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(all) } catch { return null }
}

const isJsonType = (ct: string | null) => !!ct && /^application\/json\s*(;\s*charset=utf-8\s*)?$/i.test(ct.trim())

/** A user agent safe to store: printable characters only, at most 200. */
const cleanUa = (ua: string | null): string | null => {
  // eslint-disable-next-line no-control-regex
  const s = (ua ?? '').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, UA_MAX)
  return s || null
}

/** D1 / SQLite "no such table" (migration 0009 not applied yet). */
const missingTable = (e: unknown) => e instanceof Error && /no such table/i.test(e.message)

async function limited(env: Env, request: Request): Promise<boolean> {
  if (!env.FEEDBACK_LIMIT) return false
  try {
    const { success } = await env.FEEDBACK_LIMIT.limit({ key: 'feedback:' + ipRateKey(clientIp(request)) })
    return !success
  } catch {
    return true // fail closed: a broken limiter must not open the door
  }
}

export async function handleFeedback(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return errorResponse('not_found')
  const blocked = csrfCheck(request)
  if (blocked) return blocked
  const db = getDb(env)
  if (!db) return errorResponse('unavailable')
  if (!isJsonType(request.headers.get('Content-Type'))) return errorResponse('bad_request')
  const declared = request.headers.get('Content-Length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > FEEDBACK_MAX_BODY_BYTES)) return errorResponse('too_large')
  if (await limited(env, request)) return errorResponse('rate_limited')

  const text = await readCapped(request)
  if (text === 'too_large') return errorResponse('too_large')
  if (text === null) return errorResponse('bad_request')
  let body: unknown
  try { body = JSON.parse(text) } catch { return errorResponse('bad_request') }
  const fb = parseFeedback(body)
  if (!fb) return errorResponse('bad_request')
  if (fb.website) return json({ ok: true }) // honeypot: looks like success, stores nothing

  const now = nowMs(env)
  const day = Math.floor(now / DAY)
  let ipKey: string
  try {
    ipKey = (await hmacHex(env, ipRateKey(clientIp(request)), 'feedback')).slice(0, 32)
  } catch {
    console.error('feedback: AUTH_SECRET is not usable')
    return errorResponse('unavailable')
  }
  try {
    // A valid session attaches the account; a missing, expired or forged cookie simply means "signed out".
    let accountId: string | null = null
    if (readSessionToken(request)) {
      const s = await requireSession(request, env, db, now)
      if (!isResponse(s)) accountId = s.userId
    }
    const count = async (sql: string, ...args: (string | number)[]) =>
      (await db.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0
    if ((await count('SELECT COUNT(*) AS n FROM feedback WHERE ip_key = ? AND day = ?', ipKey, day)) >= FEEDBACK_PER_ADDRESS_PER_DAY) {
      return withPendingCookie(request, errorResponse('rate_limited'))
    }
    if (accountId && (await count('SELECT COUNT(*) AS n FROM feedback WHERE account_id = ? AND day = ?', accountId, day)) >= FEEDBACK_PER_ACCOUNT_PER_DAY) {
      return withPendingCookie(request, errorResponse('rate_limited'))
    }
    if ((await count('SELECT COUNT(*) AS n FROM feedback WHERE created_at >= ?', day * DAY)) >= FEEDBACK_GLOBAL_PER_DAY) {
      console.log('feedback: global daily ceiling reached')
      return withPendingCookie(request, errorResponse('rate_limited'))
    }
    await db
      .prepare(
        'INSERT INTO feedback (id, created_at, day, category, message, account_id, ip_key, user_agent, app_version, lang, read) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      )
      .bind(crypto.randomUUID(), now, day, fb.category, fb.message, accountId, ipKey, cleanUa(request.headers.get('User-Agent')), fb.appVersion ?? null, fb.lang ?? null)
      .run()
    console.log(`feedback: stored ${fb.category}${accountId ? ' signed-in' : ''}`)
    return withPendingCookie(request, json({ ok: true }))
  } catch (e) {
    // Never log the message: only whether the table is missing or the error's name.
    console.error(`feedback: failed: ${missingTable(e) ? 'table missing (apply migration 0009)' : e instanceof Error ? e.name : 'error'}`)
    return errorResponse('unavailable')
  }
}

interface Row {
  id: string; created_at: number; category: FeedbackCategory; message: string; account_id: string | null
  user_agent: string | null; app_version: string | null; lang: string | null; read: number
}

async function list(c: RouteContext): Promise<Response> {
  const a = await requireSuper(c, nowMs(c.env))
  if (a instanceof Response) return a
  const q = new URL(c.request.url).searchParams
  const unreadOnly = q.get('filter') === 'unread'
  const pageNum = Math.floor(Number(q.get('page') ?? '1'))
  const page = Number.isFinite(pageNum) ? Math.min(MAX_PAGE, Math.max(1, pageNum)) : 1
  const where = unreadOnly ? 'WHERE read = 0' : ''
  const total = (await c.db.prepare(`SELECT COUNT(*) AS n FROM feedback ${where}`).first<{ n: number }>())?.n ?? 0
  const unread = (await c.db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE read = 0').first<{ n: number }>())?.n ?? 0
  const rows = await c.db
    .prepare(
      `SELECT id, created_at, category, message, account_id, user_agent, app_version, lang, read FROM feedback ${where}
       ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
    )
    .bind(FEEDBACK_PAGE_SIZE, (page - 1) * FEEDBACK_PAGE_SIZE)
    .all<Row>()
  return json(
    {
      items: rows.results.map((r) => ({
        id: r.id, created: r.created_at, category: r.category, message: r.message, signedIn: r.account_id !== null,
        userAgent: r.user_agent ?? '', appVersion: r.app_version ?? '', lang: r.lang ?? '', read: r.read === 1,
      })),
      page, pageSize: FEEDBACK_PAGE_SIZE, total, unread,
    },
    200,
    NO_STORE,
  )
}

async function markRead(c: RouteContext, id: string): Promise<Response> {
  const a = await requireSuper(c, nowMs(c.env))
  if (a instanceof Response) return a
  let read = true
  const text = await readCapped(c.request, 256)
  if (text === 'too_large' || text === null) return errorResponse('bad_request')
  if (text.trim()) {
    let body: unknown
    try { body = JSON.parse(text) } catch { return errorResponse('bad_request') }
    const r = (body as { read?: unknown } | null)?.read
    if (r !== undefined && typeof r !== 'boolean') return errorResponse('bad_request')
    if (r === false) read = false
  }
  const res = await c.db.prepare('UPDATE feedback SET read = ? WHERE id = ?').bind(read ? 1 : 0, id).run()
  if (!res.changes) return errorResponse('not_found')
  return json({ ok: true, read }, 200, NO_STORE)
}

async function remove(c: RouteContext, id: string): Promise<Response> {
  const a = await requireSuper(c, nowMs(c.env))
  if (a instanceof Response) return a
  const res = await c.db.prepare('DELETE FROM feedback WHERE id = ?').bind(id).run()
  if (!res.changes) return errorResponse('not_found')
  return json({ ok: true }, 200, NO_STORE)
}

/** The owner's feedback inbox (part of the account routes: dark unless accounts are on). */
export const feedbackAdminRoutes: RouteHandler = async (c) => {
  const m = c.request.method
  if (c.path === '/api/admin/feedback') return m === 'GET' ? list(c) : null
  const d = /^\/api\/admin\/feedback\/([^/]+)(\/read)?$/.exec(c.path)
  if (!d) return null
  if (d[2] ? m !== 'POST' : m !== 'DELETE') return null
  if (!ID.test(d[1]!)) return errorResponse('bad_request')
  return d[2] ? markRead(c, d[1]!) : remove(c, d[1]!)
}
