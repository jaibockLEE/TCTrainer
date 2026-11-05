// Super admin only: GET /api/admin/users?query=&sort=newest|active&page=1 lists every registered user, 50 per page.
//
// Privacy tradeoff (decided by the owner): the owner runs the service and needs to see who is registered, so this answers
// with full emails, but ONLY to the super admin (everyone else gets 403, signed-out 401), with `Cache-Control: no-store`,
// and neither the search text nor any email is ever logged. Read-only: nothing here changes any data.
//
// D1 cost: one COUNT and one page of at most PAGE_SIZE users, then a fixed number of batched reads keyed by those ids
// (sessions_user, memberships_user, profiles/teacher_requests primary keys, weekly_scores primary key). "newest" orders
// by rowid (registration order; no index and no migration needed), "active" by users.last_active (indexed). A text
// search scans the users table once (a few thousand rows at most for this app).
import { nowMs } from '../auth/clock'
import { superAdminEmail, type Role } from '../auth/roles'
import { generateAvatar, generateNickname } from '../board/names'
import { currentWeek } from '../board/scores'
import { standingOf, type BoardStanding } from '../board/visibility'
import type { Db } from '../db'
import { json } from '../http'
import { requireSuper } from './admin'
import type { RouteContext } from './types'

export const USERS_PAGE_SIZE = 50
const MAX_PAGE = 2000
const MAX_QUERY = 80
const DAY = 24 * 3600_000

interface UserRow { id: string; email: string; created: number; last_active: number; nickname: string | null; custom_nick: string | null; emoji: string | null }
interface MemberRow { user_id: string; group_id: string; name: string; role: string; n: number; flagged: number | null; scored: number | null }

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',')
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c)

export type UserBoardStatus = 'listed' | 'hidden_flagged' | 'no_group'

/** Summary across a user's groups: listed if any group lists them, hidden only when every group hides them. */
export function overallStatus(groups: readonly { standing: BoardStanding }[]): UserBoardStatus {
  if (groups.length === 0) return 'no_group'
  return groups.some((g) => g.standing !== 'hidden_flagged') ? 'listed' : 'hidden_flagged'
}

/** Whole days between two instants (never negative). */
const ageDays = (from: number, to: number) => Math.max(0, Math.floor((to - from) / DAY))

export async function listUsers(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const q = new URL(request.url).searchParams
  const query = (q.get('query') ?? '').trim().toLowerCase().slice(0, MAX_QUERY)
  const sort = q.get('sort') === 'active' ? 'active' : 'newest'
  const pageNum = Math.floor(Number(q.get('page') ?? '1'))
  const page = Number.isFinite(pageNum) ? Math.min(MAX_PAGE, Math.max(1, pageNum)) : 1

  const like = `%${escapeLike(query)}%`
  const where = query
    ? "WHERE (u.email LIKE ? ESCAPE '\\' OR p.nickname LIKE ? ESCAPE '\\' OR p.custom_nick LIKE ? ESCAPE '\\')"
    : ''
  const whereArgs = query ? [like, like, like] : []
  const from = 'FROM users u LEFT JOIN profiles p ON p.user_id = u.id'
  const total = (await db.prepare(`SELECT COUNT(*) AS n ${from} ${where}`).bind(...whereArgs).first<{ n: number }>())?.n ?? 0
  const order = sort === 'active' ? 'u.last_active DESC, u.rowid DESC' : 'u.rowid DESC'
  const rows = await db
    .prepare(
      `SELECT u.id, u.email, u.created, u.last_active, p.nickname, p.custom_nick, p.emoji ${from} ${where}
       ORDER BY ${order} LIMIT ? OFFSET ?`,
    )
    .bind(...whereArgs, USERS_PAGE_SIZE, (page - 1) * USERS_PAGE_SIZE)
    .all<UserRow>()
  const users = rows.results

  const details = await detailFor(db, users, now, superAdminEmail(env) ?? '')
  const out = users.map((u) => {
    const d = details(u)
    return {
      id: u.id,
      email: u.email,
      nickname: u.custom_nick ?? u.nickname ?? generateNickname(u.id),
      avatar: u.emoji ?? generateAvatar(u.id),
      created: u.created,
      lastActive: u.last_active,
      accountAgeDays: ageDays(u.created, now),
      ...d,
    }
  })
  return json({ users: out, page, pageSize: USERS_PAGE_SIZE, total, sort, query })
}

/** Batched lookups for one page of users; returns a function that reads each user's extras. */
async function detailFor(db: Db, users: readonly UserRow[], now: number, superAddr: string) {
  const ids = users.map((u) => u.id)
  const sessions = new Map<string, number>()
  const members = new Map<string, MemberRow[]>()
  const requests = new Map<string, { status: string; created: number }>()
  const grants = new Set<string>()
  if (ids.length) {
    const marks = placeholders(ids.length)
    const s = await db
      .prepare(`SELECT user_id, COUNT(*) AS n FROM sessions WHERE user_id IN (${marks}) AND expires > ? GROUP BY user_id`)
      .bind(...ids, now)
      .all<{ user_id: string; n: number }>()
    for (const r of s.results) sessions.set(r.user_id, r.n)

    const week = currentWeek(now)
    const m = await db
      .prepare(
        `SELECT m.user_id, m.group_id, g.name, m.role, (SELECT COUNT(*) FROM memberships x WHERE x.group_id = m.group_id) AS n,
                s.flagged, (s.user_id IS NOT NULL) AS scored
         FROM memberships m JOIN groups g ON g.id = m.group_id
         LEFT JOIN weekly_scores s ON s.user_id = m.user_id AND s.week = ?
         WHERE m.user_id IN (${marks}) ORDER BY m.joined, m.group_id`,
      )
      .bind(week, ...ids)
      .all<MemberRow>()
    for (const r of m.results) members.set(r.user_id, [...(members.get(r.user_id) ?? []), r])

    try {
      const t = await db
        .prepare(`SELECT user_id, status, created FROM teacher_requests WHERE user_id IN (${marks})`)
        .bind(...ids)
        .all<{ user_id: string; status: string; created: number }>()
      for (const r of t.results) requests.set(r.user_id, { status: r.status, created: r.created })
    } catch {
      // migration 0008 not applied: no request status to show
    }
    try {
      const g = await db
        .prepare(`SELECT email FROM admin_grants WHERE email IN (${marks})`)
        .bind(...users.map((u) => u.email.toLowerCase()))
        .all<{ email: string }>()
      for (const r of g.results) grants.add(r.email)
    } catch {
      // migration 0004 not applied: everyone is a plain user
    }
  }
  const profiled = new Set(users.filter((u) => u.nickname !== null).map((u) => u.id))
  return (u: UserRow) => {
    const role: Role = roleFromGrants(u.email, grants, superAddr)
    const groups = (members.get(u.id) ?? []).map((g) => ({
      id: g.group_id,
      name: g.name,
      role: g.role === 'owner' ? 'owner' : g.role === 'admin' ? 'admin' : 'member',
      memberCount: g.n,
      standing: standingOf({ flagged: g.flagged, hasScore: g.scored === 1, hasProfile: profiled.has(u.id) }),
    }))
    return {
      role,
      deviceCount: sessions.get(u.id) ?? 0,
      groups,
      boardStatus: overallStatus(groups),
      teacherRequest: requests.get(u.id) ?? null,
    }
  }
}

// roleOfEmail costs a query per user; the page already read the grants, so the role is derived from them (same rule).
function roleFromGrants(email: string, grants: ReadonlySet<string>, superAddr: string): Role {
  const e = email.trim().toLowerCase()
  if (superAddr && e === superAddr) return 'super'
  return grants.has(e) ? 'admin' : 'user'
}
