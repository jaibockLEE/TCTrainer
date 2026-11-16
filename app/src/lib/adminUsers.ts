// Owner-only client for GET /api/admin/users (the "Super admin tools" page). Read-only. Same conventions as admins.ts.
import { type AdminFailure, type AdminResult, mapAdminFailure } from './admins'
import { PEOPLE } from './l10n/friends'

export type Standing = 'listed' | 'listed_no_score' | 'listed_no_profile' | 'listed_flagged'
export type OverallStatus = 'listed' | 'no_group'
export type UserSort = 'newest' | 'active'
export interface UserGroup { id: string; name: string; role: 'owner' | 'admin' | 'member'; memberCount: number; standing: Standing }
export interface UserInfo {
  id: string
  email: string
  nickname: string
  avatar: string
  created: number
  lastActive: number
  accountAgeDays: number
  role: 'user' | 'admin' | 'super'
  deviceCount: number
  groups: UserGroup[]
  boardStatus: OverallStatus
  teacherRequest: { status: 'pending' | 'approved' | 'declined'; created: number } | null
}
export interface UserPage { users: UserInfo[]; page: number; pageSize: number; total: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'
const STANDINGS = ['listed', 'listed_no_score', 'listed_no_profile', 'listed_flagged']

function asUser(u: unknown): UserInfo | null {
  if (!isObj(u) || typeof u.id !== 'string' || typeof u.email !== 'string') return null
  const groups = (Array.isArray(u.groups) ? u.groups : []).filter(isObj).map((g): UserGroup => ({
    id: String(g.id), name: String(g.name ?? ''), role: g.role === 'owner' ? 'owner' : g.role === 'admin' ? 'admin' : 'member',
    memberCount: Number(g.memberCount) || 0, standing: STANDINGS.includes(String(g.standing)) ? (g.standing as Standing) : 'listed',
  }))
  const t = isObj(u.teacherRequest) && ['pending', 'approved', 'declined'].includes(String(u.teacherRequest.status))
    ? { status: u.teacherRequest.status as 'pending' | 'approved' | 'declined', created: Number(u.teacherRequest.created) || 0 } : null
  return {
    id: u.id, email: u.email, nickname: String(u.nickname ?? ''), avatar: String(u.avatar ?? ''),
    created: Number(u.created) || 0, lastActive: Number(u.lastActive) || 0, accountAgeDays: Number(u.accountAgeDays) || 0,
    role: u.role === 'super' ? 'super' : u.role === 'admin' ? 'admin' : 'user', deviceCount: Number(u.deviceCount) || 0, groups,
    boardStatus: u.boardStatus === 'no_group' ? 'no_group' : 'listed', teacherRequest: t,
  }
}

export function asUserPage(d: unknown): UserPage | null {
  if (!isObj(d) || !Array.isArray(d.users)) return null
  return {
    users: d.users.map(asUser).filter((u): u is UserInfo => u !== null),
    page: Number(d.page) || 1, pageSize: Number(d.pageSize) || 50, total: Number(d.total) || 0,
  }
}

export async function listUsers(query: string, sort: UserSort, page: number): Promise<AdminResult<UserPage>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const q = new URLSearchParams({ sort, page: String(page) })
    if (query.trim()) q.set('query', query.trim())
    const res = await fetch(`/api/admin/users?${q}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: ctl.signal })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty body */ }
    if (!res.ok) return { ok: false, kind: mapAdminFailure(res.status) as AdminFailure }
    const p = asUserPage(data)
    return p ? { ok: true, data: p } : { ok: false, kind: 'other' }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

/** "3 days ago", "today", for the last-active line; `now` is injectable for tests. */
export function sinceText(ms: number, now: number): string {
  if (!ms) return PEOPLE.never
  const d = Math.floor((now - ms) / 86_400_000)
  if (d <= 0) return PEOPLE.today
  if (d === 1) return PEOPLE.yesterday
  if (d < 60) return PEOPLE.daysAgo(d)
  return PEOPLE.monthsAgo(Math.floor(d / 30))
}
export const ageText = (days: number): string => (days < 1 ? PEOPLE.lessThanDay : days === 1 ? PEOPLE.oneDay : days < 60 ? PEOPLE.days(days) : PEOPLE.months(Math.floor(days / 30)))
/** Pages for a total, at least 1. */
export const pageCount = (total: number, size: number): number => Math.max(1, Math.ceil(total / Math.max(1, size)))
