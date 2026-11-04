// Teacher access requests (an in-app queue instead of email).
//   GET  /api/teacher/request                      my status: none | pending | declined | approved
//   POST /api/teacher/request {note?}              ask for teacher (admin) access; signed in, not already an admin
//   GET  /api/admin/teacher-requests               super admin only: the pending requests, oldest first
//   POST /api/admin/teacher-requests/:id/approve   super admin only: grants admin through admin_grants (idempotent)
//   POST /api/admin/teacher-requests/:id/decline   super admin only: idempotent; never undoes an approval
//
// Privacy tradeoff: the super admin has to know WHO is asking, so the list returns the requester's full email, their
// nickname, the note and the date, and only to the super admin (every other role gets 403). Emails and notes are never
// logged and never returned to anyone else; the requester only ever sees their own status and own note. The row is
// deleted with the account (ON DELETE CASCADE) and the note is capped at 300 characters of plain text.
import { logEvent, nowMs } from '../auth/clock'
import { hit } from '../auth/otp'
import { canCreateGroups, roleOfUser } from '../auth/roles'
import { isResponse, requireSession } from '../auth/session'
import { generateNickname, validateNote } from '../board/names'
import { errorResponse, json } from '../http'
import { requireSuper, MAX_ADMINS } from './admin'
import { readJson } from './auth'
import type { RouteContext, RouteHandler } from './types'

const DAY = 24 * 3600_000
/** Requests one account may send per day (counted when a new request is written). */
export const REQUESTS_PER_DAY = 3
/** Most requests waiting at once; a runaway queue is refused rather than stored. */
export const MAX_PENDING = 200
/** Most requests one listing returns. */
export const MAX_LIST = 100
const NO_STORE = { 'Cache-Control': 'no-store' }
const ID = /^[A-Za-z0-9_-]{1,64}$/

interface Row { user_id: string; note: string | null; status: 'pending' | 'approved' | 'declined'; created: number }

const mine = (db: RouteContext['db'], userId: string) =>
  db.prepare('SELECT user_id, note, status, created FROM teacher_requests WHERE user_id = ?').bind(userId).first<Row>()

async function status(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  // Someone who can already create groups is "approved", whatever the table says (and the table may not have a row).
  if (canCreateGroups(await roleOfUser(env, db, s.userId))) return json({ status: 'approved' }, 200, NO_STORE)
  const r = await mine(db, s.userId)
  // A row that says "approved" for someone who is no longer an admin is history: they may ask again.
  if (!r || r.status === 'approved') return json({ status: 'none' }, 200, NO_STORE)
  return json({ status: r.status, created: r.created, note: r.note ?? '' }, 200, NO_STORE)
}

async function ask(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  if (canCreateGroups(await roleOfUser(env, db, s.userId))) return json({ status: 'approved' }, 200, NO_STORE)
  const body = await readJson(request)
  const note = validateNote(body?.note)
  if (!note.ok) {
    return errorResponse('bad_request', note.reason === 'length' ? 'Keep the note to 300 characters' : note.reason === 'blocked' ? 'That note cannot be used' : 'Use letters, numbers and simple punctuation in the note')
  }
  const have = await mine(db, s.userId)
  // Asking again while one is open changes nothing and costs no allowance.
  if (have?.status === 'pending') return json({ status: 'pending', created: have.created, note: have.note ?? '' }, 200, NO_STORE)
  const dayStart = Math.floor(now / DAY) * DAY
  if ((await hit(db, `teacher-req:${s.userId}:${dayStart}`, dayStart)) > REQUESTS_PER_DAY) {
    return errorResponse('rate_limited', 'Too many requests today. Please try again tomorrow')
  }
  const waiting = (await db.prepare("SELECT COUNT(*) AS n FROM teacher_requests WHERE status = 'pending'").first<{ n: number }>())?.n ?? 0
  if (waiting >= MAX_PENDING) return errorResponse('rate_limited', 'Too many requests are waiting. Please try again later')
  await db
    .prepare(
      "INSERT INTO teacher_requests (user_id, note, status, created) VALUES (?, ?, 'pending', ?) " +
        "ON CONFLICT(user_id) DO UPDATE SET note = excluded.note, status = 'pending', created = excluded.created, decided_by = NULL, decided_at = NULL",
    )
    .bind(s.userId, note.value || null, now)
    .run()
  await logEvent('teacher-request', 201, s.userId)
  return json({ status: 'pending', created: now, note: note.value }, 201, NO_STORE)
}

async function list(c: RouteContext): Promise<Response> {
  const a = await requireSuper(c, nowMs(c.env))
  if (a instanceof Response) return a
  const rows = await c.db
    .prepare(
      `SELECT t.user_id, t.note, t.created, u.email, p.nickname, p.custom_nick
       FROM teacher_requests t JOIN users u ON u.id = t.user_id LEFT JOIN profiles p ON p.user_id = t.user_id
       WHERE t.status = 'pending' ORDER BY t.created, t.user_id LIMIT ?`,
    )
    .bind(MAX_LIST)
    .all<{ user_id: string; note: string | null; created: number; email: string; nickname: string | null; custom_nick: string | null }>()
  return json(
    {
      requests: rows.results.map((r) => ({
        id: r.user_id,
        email: r.email,
        nickname: r.custom_nick ?? r.nickname ?? generateNickname(r.user_id),
        note: r.note ?? '',
        created: r.created,
      })),
    },
    200,
    NO_STORE,
  )
}

async function approve(c: RouteContext, id: string): Promise<Response> {
  const { env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const r = await db.prepare('SELECT t.status, u.email FROM teacher_requests t JOIN users u ON u.id = t.user_id WHERE t.user_id = ?').bind(id).first<{ status: string; email: string }>()
  if (!r) return errorResponse('not_found')
  const role = await roleOfUser(env, db, id)
  if (!canCreateGroups(role)) {
    const n = (await db.prepare('SELECT COUNT(*) AS n FROM admin_grants').first<{ n: number }>())?.n ?? 0
    if (n >= MAX_ADMINS) return errorResponse('conflict', `You can have up to ${MAX_ADMINS} admins`)
  }
  // Already an admin (or the owner): only the request is closed, no second grant. Otherwise grant, then close, together.
  const close = db.prepare("UPDATE teacher_requests SET status = 'approved', decided_by = ?, decided_at = ? WHERE user_id = ? AND status != 'approved'").bind(a.email, now, id)
  if (canCreateGroups(role)) await close.run()
  else await db.batch([db.prepare('INSERT OR IGNORE INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(r.email, a.email, now), close])
  await logEvent('teacher-approve', 200)
  return json({ ok: true, status: 'approved', email: r.email }, 200, NO_STORE)
}

async function decline(c: RouteContext, id: string): Promise<Response> {
  const { env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const r = await db.prepare('SELECT status FROM teacher_requests WHERE user_id = ?').bind(id).first<{ status: string }>()
  if (!r) return errorResponse('not_found')
  // A decision already made stays: declining a declined request is a no-op, and an approval is never undone here
  // (remove the admin in Admins instead).
  if (r.status === 'approved') return errorResponse('conflict', 'This request was already approved')
  if (r.status === 'pending') {
    await db.prepare("UPDATE teacher_requests SET status = 'declined', decided_by = ?, decided_at = ? WHERE user_id = ? AND status = 'pending'").bind(a.email, now, id).run()
    await logEvent('teacher-decline', 200)
  }
  return json({ ok: true, status: 'declined' }, 200, NO_STORE)
}

export const teacherRoutes: RouteHandler = async (c) => {
  const m = c.request.method
  if (c.path === '/api/teacher/request') return m === 'GET' ? status(c) : m === 'POST' ? ask(c) : null
  if (c.path === '/api/admin/teacher-requests') return m === 'GET' ? list(c) : null
  const d = /^\/api\/admin\/teacher-requests\/([^/]+)\/(approve|decline)$/.exec(c.path)
  if (!d || m !== 'POST') return null
  if (!ID.test(d[1]!)) return errorResponse('bad_request')
  return d[2] === 'approve' ? approve(c, d[1]!) : decline(c, d[1]!)
}
