// Super-admin only: who may create groups. GET/POST/DELETE /api/admin/admins.
// Admins and the super admin: GET /api/admin/groups lists the groups they may manage (super: all of them).
import { nowMs } from '../auth/clock'
import { normaliseEmail } from '../auth/otp'
import { roleOfEmail, roleOfUser, superAdminEmail, type Role } from '../auth/roles'
import { isResponse, requireSession } from '../auth/session'
import { errorResponse, json } from '../http'
import { readJson } from './auth'
import { mayManage } from './board'
import type { RouteContext, RouteHandler } from './types'

/** Most admin grants kept at once. */
export const MAX_ADMINS = 100
const NOT_ALLOWED = 'Only the owner can change who is an admin'

/** A signed-in super admin, or an error response (401 when signed out, 403 for everyone else). */
async function requireSuper({ request, env, db }: RouteContext, now: number): Promise<{ email: string } | Response> {
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  if ((await roleOfUser(env, db, s.userId)) !== 'super') return errorResponse('forbidden', NOT_ALLOWED)
  return { email: superAdminEmail(env)! }
}

async function list(c: RouteContext): Promise<Response> {
  const { env, db } = c
  const a = await requireSuper(c, nowMs(env))
  if (a instanceof Response) return a
  const rows = await db
    .prepare('SELECT g.email, g.created, (SELECT COUNT(*) FROM users u WHERE u.email = g.email) AS signed FROM admin_grants g ORDER BY g.created, g.email')
    .all<{ email: string; created: number; signed: number }>()
  return json({
    superAdmin: a.email,
    admins: rows.results.map((r) => ({ email: r.email, signedUp: r.signed > 0, since: r.created })),
    limit: MAX_ADMINS,
  })
}

/** Most groups one listing returns (newest first). */
export const MAX_GROUP_LIST = 500

/**
 * The groups the caller may manage right now: the super admin sees every group; an admin sees the groups they own and
 * any group whose owner is no longer an admin (see mayManage). A plain user is refused. Counts only: no member
 * identities, emails or join codes (codes are stored hashed and cannot be shown again, only rotated).
 */
async function groups(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const role = await roleOfUser(env, db, s.userId)
  if (role === 'user') return errorResponse('forbidden', 'Only group admins can manage groups')
  const rows = await db
    .prepare(
      `SELECT g.id, g.name, g.owner_id, g.created, u.email AS owner_email, p.nickname AS owner_nick,
              (SELECT COUNT(*) FROM memberships m WHERE m.group_id = g.id) AS n
       FROM groups g LEFT JOIN users u ON u.id = g.owner_id LEFT JOIN profiles p ON p.user_id = g.owner_id
       ORDER BY g.created DESC, g.id LIMIT ?`,
    )
    .bind(MAX_GROUP_LIST)
    .all<{ id: string; name: string; owner_id: string; created: number; owner_email: string | null; owner_nick: string | null; n: number }>()
  const ownerRoles = new Map<string, Role>()
  const out = []
  for (const g of rows.results) {
    let ownerRole: Role = role
    if (role !== 'super' && g.owner_id !== s.userId) {
      if (!ownerRoles.has(g.owner_id)) ownerRoles.set(g.owner_id, g.owner_email ? await roleOfEmail(env, db, g.owner_email) : 'user')
      ownerRole = ownerRoles.get(g.owner_id)!
    }
    if (!mayManage(role, ownerRole, g.owner_id, s.userId)) continue
    out.push({ id: g.id, name: g.name, memberCount: g.n, created: g.created, mine: g.owner_id === s.userId, ownerNickname: g.owner_nick ?? null })
  }
  return json({ role, groups: out })
}

async function grant(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const body = await readJson(request)
  const email = normaliseEmail(body?.email)
  if (!email) return errorResponse('bad_request', 'Enter a valid email address')
  if (email === a.email) return json({ ok: true, email, role: 'super' })
  const n = (await db.prepare('SELECT COUNT(*) AS n FROM admin_grants').first<{ n: number }>())?.n ?? 0
  const have = await db.prepare('SELECT 1 AS x FROM admin_grants WHERE email = ?').bind(email).first()
  if (!have && n >= MAX_ADMINS) return errorResponse('conflict', `You can have up to ${MAX_ADMINS} admins`)
  await db.prepare('INSERT OR IGNORE INTO admin_grants (email, granted_by, created) VALUES (?, ?, ?)').bind(email, a.email, now).run()
  const signed = await db.prepare('SELECT 1 AS x FROM users WHERE email = ?').bind(email).first()
  return json({ ok: true, email, role: 'admin', signedUp: !!signed })
}

async function revoke(c: RouteContext): Promise<Response> {
  const { request, db } = c
  const a = await requireSuper(c, nowMs(c.env))
  if (a instanceof Response) return a
  const body = await readJson(request)
  const email = normaliseEmail(body?.email)
  if (!email) return errorResponse('bad_request', 'Enter a valid email address')
  if (email === a.email) return errorResponse('bad_request', 'The owner cannot be removed')
  await db.prepare('DELETE FROM admin_grants WHERE email = ?').bind(email).run()
  return json({ ok: true })
}

export const adminRoutes: RouteHandler = async (c) => {
  const m = c.request.method
  if (c.path === '/api/admin/groups') return m === 'GET' ? groups(c) : null
  if (c.path !== '/api/admin/admins') return null
  if (m === 'GET') return list(c)
  if (m === 'POST') return grant(c)
  if (m === 'DELETE') return revoke(c)
  return null
}
