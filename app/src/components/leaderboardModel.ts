// Pure logic behind the Friends screen (no React, no network), so it can be unit-tested.
import { ADJECTIVES, ANIMALS, AVATARS, isProfane } from '@shared'
import type { BoardData, BoardFailure, BoardMe, BoardRow, BoardView } from '../lib/leaderboard'

export const CODE_LENGTH = 8
export const TOP_N = 10
export const WEEKS_BACK = 8
const DAY = 86_400_000

/** Calm, constant copy for every failure. Nothing here blames the learner. */
export function failureCopy(kind: BoardFailure | null): string {
  switch (kind) {
    case null: return ''
    case 'network': return "Couldn't reach the server. Check your connection and try again."
    case 'rate': return 'Too many tries, wait a little and try again.'
    case 'unavailable': return "Friends isn't available right now. Please try again later."
    case 'unauthorised': return 'Your session ended. Sign in again to use Friends.'
    case 'bad_code': return 'That code did not work. Check it and try again.'
    case 'full': return 'That group is full.'
    case 'limit': return 'You are already in as many groups as you can be in.'
    case 'off': return "Friends isn't switched on."
    case 'forbidden': return "You can't do that in this group."
    case 'bad_request': return 'That was not accepted. Try a different name.'
    default: return 'Something went wrong. Please try again.'
  }
}

/** Join codes are forgiving: any case, spaces and dashes are dropped, 8 characters at most. */
export function normaliseCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH)
}
export const codeComplete = (s: string) => normaliseCode(s).length === CODE_LENGTH
/** "ABCD EFGH" for reading a code aloud or copying it by eye. */
export const showCode = (c: string) => (c.length > 4 ? `${c.slice(0, 4)} ${c.slice(4)}` : c)

/** Whole-name checks that mirror the server's shape rules loosely; the server has the final say. */
export function cleanName(s: string): string {
  return s.normalize('NFKC').replace(/\s+/gu, ' ').trim()
}
export function nameProblem(s: string, max: number): string {
  const v = cleanName(s)
  const n = Array.from(v).length
  if (n < 2) return 'Use at least 2 characters.'
  if (n > max) return `Use ${max} characters or fewer.`
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*$/u.test(v)) return 'Use letters, numbers and spaces only.'
  // The same word checker the Worker uses (authoritative there); it also catches staff-like words on the server.
  if (isProfane(v)) return 'Please pick a different name.'
  return ''
}

/** The nickname field's starting text: the learner's own nickname, never the made-up one (they pick their own). */
export const ownNickStart = (p: { nickname: string; customNickname?: boolean } | undefined): string => (p?.customNickname ? p.nickname : '')

/** What to send as the avatar when joining: only an offered emoji that differs from the current one. */
export function joinAvatar(me: BoardMe | null, draft: string | null): string | undefined {
  if (!me || draft === null || draft === me.profile.avatar || !AVATARS.includes(draft)) return undefined
  return draft
}

/**
 * Roving-tabindex keyboard model of the emoji radio group: arrows move (and select) the next/previous option and wrap,
 * Home/End jump to the ends. Returns the new index, or null for keys it does not handle.
 */
export function avatarKeyTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null
  switch (key) {
    case 'ArrowRight': case 'ArrowDown': return (index + 1) % count
    case 'ArrowLeft': case 'ArrowUp': return (index - 1 + count) % count
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}

/** A new made-up nickname and emoji, different from the current pair. `rand` is injectable for tests. */
export function suggestPair(current: { nickname: string; avatar: string }, rand: () => number = Math.random): { nickname: string; avatar: string } {
  const pick = <T,>(l: readonly T[]): T => l[Math.min(l.length - 1, Math.floor(rand() * l.length))]!
  for (let i = 0; i < 20; i++) {
    const nickname = `${pick(ADJECTIVES)} ${pick(ANIMALS)}`
    const avatar = pick(AVATARS)
    if (nickname !== current.nickname || avatar !== current.avatar) return { nickname, avatar }
  }
  return { nickname: current.nickname, avatar: current.avatar }
}

/** Nicknames: 2 to 20 characters (the server's rule). */
export const NICKNAME_MAX = 20
export const nicknameProblem = (s: string): string => nameProblem(s, NICKNAME_MAX)

/**
 * What to send as the nickname when joining: nothing when custom names are off or the learner kept the nickname they
 * chose earlier, else the cleaned text.
 */
export function joinNickname(me: BoardMe | null, draft: string | null): string | undefined {
  if (!me?.profile.customNamesAllowed || draft === null) return undefined
  const v = cleanName(draft)
  // A learner who has not chosen a nickname yet always sends theirs (the made-up one is never kept for a group).
  if (!v || (me.profile.customNickname && v === me.profile.nickname)) return undefined
  return v
}

// ---- weeks --------------------------------------------------------------------------------------

const ymd = (d: Date) => d.toISOString().slice(0, 10)
/**
 * The Monday (YYYY-MM-DD) of the week this learner is in by their own calendar: the server uses the same week when the
 * app sends its local date (worker/board/scores.ts viewerWeek). (The name is kept from when weeks turned over in UTC.)
 */
export function currentWeekUtc(now: number): string {
  const d = new Date(now)
  const dow = (d.getDay() + 6) % 7
  return ymd(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - dow * DAY))
}
export function addDays(date: string, n: number): string {
  return ymd(new Date(Date.parse(date + 'T00:00:00Z') + n * DAY))
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "27 Oct" */
export function shortDate(date: string): string {
  const d = new Date(Date.parse(date + 'T00:00:00Z'))
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

export interface WeekChoice { start: string | null; label: string }
/** This week, last week, then earlier weeks up to 8 back. `start: null` means "the server's current week". */
export function weekChoices(now: number): WeekChoice[] {
  const cur = currentWeekUtc(now)
  const out: WeekChoice[] = [{ start: null, label: 'This week' }]
  for (let i = 1; i <= WEEKS_BACK; i++) {
    const start = addDays(cur, -7 * i)
    out.push({ start, label: i === 1 ? 'Last week' : `Week of ${shortDate(start)}` })
  }
  return out
}
export function isCurrentWeek(week: string | null, now: number): boolean {
  return week === null || week === currentWeekUtc(now)
}

// ---- times --------------------------------------------------------------------------------------

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago". */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.floor(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}
/** The "as of" label under the table; offline it reads "Last updated 3 hours ago". */
export function asOfText(generatedAt: number, now: number, offline: boolean): string {
  if (!generatedAt) return ''
  return offline ? `Last updated ${agoText(generatedAt, now)}` : `As of ${agoText(generatedAt, now)}`
}

// ---- board rows ---------------------------------------------------------------------------------

export type Segment = { type: 'row'; row: BoardRow } | { type: 'gap' }

/**
 * Top rows, then (when the learner is further down) a separator and their neighbours. The server sends the top
 * 10 plus the row above, the row itself and the row below. A separator is only drawn when those are not simply the
 * next ranks, so "11th place" is not cut off from the top 10 by a pointless gap.
 */
export function segmentRows(rows: BoardRow[]): Segment[] {
  const out: Segment[] = []
  rows.forEach((row, i) => {
    if (i === TOP_N) {
      const prev = rows[i - 1]!
      const contiguous = row.rank !== undefined && prev.rank !== undefined && row.rank === prev.rank + 1
      if (!contiguous) out.push({ type: 'gap' })
    }
    out.push({ type: 'row', row })
  })
  return out
}

/** Rank as text, only when the server sent one. */
export const rankText = (r: { rank?: number }): string => (r.rank === undefined ? '' : String(r.rank))
export const daysText = (n: number) => `${n} of 7`
export const metricOf = (r: BoardRow, view: BoardView) => (view === 'steady' ? r.activeDays : r.xp)
export const xpText = (n: number) => `${n.toLocaleString('en-US')} XP`

export function weekHeadline(week: string, now: number): string {
  if (isCurrentWeek(week, now)) return 'This week'
  return week === addDays(currentWeekUtc(now), -7) ? 'Last week' : `Week of ${shortDate(week)}`
}

/** Rows sorted for display are already ordered by the server; this only confirms there is something to draw. */
export const hasRows = (b: BoardData | null) => !!b && b.rows.length > 0

// ---- screens ------------------------------------------------------------------------------------

export type Screen = 'loading' | 'unavailable' | 'groups' | 'board'
/** Which screen the learner is on, from what /me says. */
export function screenFor(me: BoardMe | null, ready: boolean): Screen {
  if (!me) return ready ? 'unavailable' : 'loading'
  if (me.groups.length === 0) return 'groups'
  return 'board'
}
export const canAddGroup = (me: BoardMe) => me.groups.length < me.limits.maxGroups

/** The "Friends" tab shows only with the flag on AND a signed-in learner. */
export function showFriendsTab(leaderboardFlag: boolean, status: string): boolean {
  return leaderboardFlag && status === 'signed-in'
}

// ---- being shown to the group ----------------------------------------------------------------------

/** Said plainly before a join (no tick box): who sees what. The email is never shown. */
export function joinNotice(nickname = '', avatar = ''): string {
  const who = [nickname, avatar].filter(Boolean).join(' ')
  return `Members of this group will see your nickname${who ? ` (${who})` : ''}, emoji and weekly XP and rank. Your email is never shown.`
}

/** "5 members" */
export const membersLine = (memberCount: number): string => `${memberCount} ${memberCount === 1 ? 'member' : 'members'}`

// ---- group admin tools -----------------------------------------------------------------------------

export type MemberAction = 'clear-report' | 'rename' | 'make-admin' | 'remove-admin' | 'remove'
/**
 * What an admin may do to a member from the expanded row. The owner is always an admin (no role actions, but can be
 * renamed); nobody removes themselves here (they use Leave group); an admin can step down from their own row.
 * `canRename`: custom names are on; nobody renames themselves here (they use their own profile).
 */
export function memberActions(m: { role: 'owner' | 'admin' | 'member'; isMe: boolean; reported: boolean }, canRename = false): MemberAction[] {
  const out: MemberAction[] = []
  if (m.role === 'owner') return canRename && !m.isMe ? ['rename'] : out
  if (m.reported && !m.isMe) out.push('clear-report')
  if (canRename && !m.isMe) out.push('rename')
  out.push(m.role === 'admin' ? 'remove-admin' : 'make-admin')
  if (!m.isMe) out.push('remove')
  return out
}
export const roleLabel = (r: 'owner' | 'admin' | 'member'): string => (r === 'owner' ? 'Owner' : r === 'admin' ? 'Admin' : 'Member')

/** Groups the signed-in person administers: any group they can manage (the super admin: all, via the admin listing). */
export const canAdmin = (me: BoardMe): boolean => me.role === 'admin' || me.role === 'super' || me.groups.some((g) => g.canManage)
/** The selected group when it is still in the list, else the first. */
export const pickManaged = <T extends { id: string }>(groups: readonly T[], wanted: string | null): T | null => groups.find((g) => g.id === wanted) ?? groups[0] ?? null

// ---- Friends sub-pages (Admin tools and Super admin tools) ------------------------------------------

/** The pages inside a group's Admin tools. */
export type AdminSub = 'members' | 'lessons' | 'invite'
/** Which page of the Friends tab is open: nothing (the board), Admin tools (and one of its pages), or Super admin tools. */
export type FriendsRoute = { kind: 'admin'; sub: AdminSub | null } | { kind: 'super' } | null

/** History depth of a route: 0 the board, 1 a page, 2 a page opened from Admin tools. */
export const routeDepth = (r: FriendsRoute): number => (!r ? 0 : r.kind === 'admin' && r.sub ? 2 : 1)
/** The route after the browser went back to `level`. */
export const routeAtLevel = (r: FriendsRoute, level: number): FriendsRoute =>
  level <= 0 ? null : r && r.kind === 'admin' && level === 1 ? { kind: 'admin', sub: null } : r
/** The route one level up (the in-app Back button and Escape). */
export const routeUp = (r: FriendsRoute): FriendsRoute => routeAtLevel(r, routeDepth(r) - 1)

/** "7 of 60 places used" for the Members row. */
export const placesLine = (used: number, cap: number): string => `${used} of ${cap} places used`
