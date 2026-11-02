import { pagesToBackup, type PageKind } from '../../shared'
import { logEvent, nowMs } from '../auth/clock'
import { BAD_CODE_MESSAGE, checkCode, issueAndSend, spendCode } from '../auth/otp'
import { roleOfEmail } from '../auth/roles'
import { purgeFocusData } from '../board/focus'
import { clearCookie, isResponse, requireSession } from '../auth/session'
import { deleteCodeEmail } from '../email/templates'
import { errorResponse, json } from '../http'
import { clientIp, failClosed, readJson } from './auth'
import type { RouteContext, RouteHandler } from './types'

/** a***@gmail.com: first letter of the local part, the rest hidden. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}***@${domain}`
}

const deleteKey = (email: string) => 'del:' + email

async function me({ request, env, db }: RouteContext): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const user = await db.prepare('SELECT email, created FROM users WHERE id = ?').bind(s.userId).first<{ email: string; created: number }>()
  if (!user) return errorResponse('unauthorized')
  const rows = await db
    .prepare('SELECT device, label, last_used FROM sessions WHERE user_id = ? AND device IS NOT NULL ORDER BY last_used DESC')
    .bind(s.userId)
    .all<{ device: string; label: string | null; last_used: number }>()
  return json({
    id: s.userId,
    email: maskEmail(user.email),
    createdAt: user.created,
    role: await roleOfEmail(env, db, user.email),
    devices: rows.results.map((r) => ({ id: r.device, label: r.label ?? '', lastUsed: r.last_used, current: r.device === s.deviceId })),
  })
}

/** GET /api/account/export: the user's synced pages rebuilt as an app backup file (format 5). */
async function exportData({ request, env, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  try {
    const rows = await db.prepare('SELECT kind, data FROM pages WHERE user_id = ? ORDER BY kind, page').bind(s.userId).all<{ kind: PageKind; data: string }>()
    const backup = pagesToBackup(rows.results.map((r) => ({ kind: r.kind, data: JSON.parse(r.data) as unknown })), new Date(now))
    const name = `tctrainer-progress-${new Date(now).toISOString().slice(0, 10)}.json`
    return json(backup, 200, { 'Content-Disposition': `attachment; filename="${name}"` })
  } catch {
    return errorResponse('unavailable')
  }
}

async function revoke(c: RouteContext, deviceId: string): Promise<Response> {
  const { request, env, ctx, db } = c
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const res = await db.prepare('DELETE FROM sessions WHERE user_id = ? AND device = ?').bind(s.userId, deviceId).run()
  if (res.changes === 0) return errorResponse('not_found')
  ctx.waitUntil(logEvent('revoke-device', 'ok', s.userId))
  return json({ ok: true }, 200, deviceId === s.deviceId ? { 'Set-Cookie': clearCookie(env) } : undefined)
}

async function deleteStart({ request, env, ctx, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const user = await db.prepare('SELECT email FROM users WHERE id = ?').bind(s.userId).first<{ email: string }>()
  if (!user) return errorResponse('unauthorized')
  try {
    const code = await issueAndSend({
      env, ctx, db, now, email: user.email, otpKey: deleteKey(user.email), ip: clientIp(request),
      confirm13: true, message: deleteCodeEmail,
    })
    return json({ ok: true }, 200, env.ENVIRONMENT === 'dev' && code ? { 'X-Dev-Code': code } : undefined)
  } catch (e) {
    return failClosed(e, ctx)
  }
}

async function deleteAccount({ request, env, ctx, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const body = await readJson(request)
  const code = typeof body?.code === 'string' ? body.code.trim() : ''
  const user = await db.prepare('SELECT email FROM users WHERE id = ?').bind(s.userId).first<{ email: string }>()
  if (!user) return errorResponse('unauthorized')
  try {
    const key = deleteKey(user.email)
    const check = await checkCode(db, env, key, /^\d{6}$/.test(code) ? code : '000000', now)
    if (!/^\d{6}$/.test(code) || !check.ok) return errorResponse('bad_code', BAD_CODE_MESSAGE)
    if (!(await spendCode(db, key, check.codeHash))) return errorResponse('bad_code', BAD_CODE_MESSAGE)
  } catch (e) {
    return failClosed(e, ctx)
  }
  // Explicit deletes (not relying on foreign-key cascades being enforced), children first, in one transaction.
  const id = s.userId
  await purgeFocusData(db, id)
  await db.batch([
    db.prepare('DELETE FROM weekly_scores WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM memberships WHERE user_id = ? OR group_id IN (SELECT id FROM groups WHERE owner_id = ?)').bind(id, id),
    db.prepare('DELETE FROM groups WHERE owner_id = ?').bind(id),
    db.prepare('DELETE FROM profiles WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM pages WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM otp WHERE email IN (?, ?)').bind(user.email, deleteKey(user.email)),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ])
  ctx.waitUntil(logEvent('delete-account', 'ok', id))
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(env) })
}

/** Handles /api/account and /api/account/*. */
export const accountRoutes: RouteHandler = async (c) => {
  const { path, request } = c
  const m = request.method
  if (path === '/api/account' && m === 'DELETE') return deleteAccount(c)
  if (!path.startsWith('/api/account/')) return null
  if (path === '/api/account/me' && m === 'GET') return me(c)
  if (path === '/api/account/delete/start' && m === 'POST') return deleteStart(c)
  if (path === '/api/account/export' && m === 'GET') return exportData(c)
  const dev = /^\/api\/account\/devices\/([^/]+)\/revoke$/.exec(path)
  if (dev && m === 'POST') return revoke(c, decodeURIComponent(dev[1]!))
  return errorResponse('not_implemented', 'not implemented')
}
