// The leaderboard: small private groups joined by a code, no global board, no demotion. Every member of a group is
// shown to that group (nickname, emoji, weekly XP, rank); the legacy profiles.opted_in / hide_rank columns are ignored.
// Nobody's email or user id is ever returned; other members are identified by an opaque per-group `key`.
import { logEvent, nowMs } from '../auth/clock'
import { hmacHex, randomToken, sha256Hex } from '../auth/crypto'
import { hit } from '../auth/otp'
import { canCreateGroups, roleOfUser, superAdminEmail, type Role } from '../auth/roles'
import { isResponse, requireSession } from '../auth/session'
import { AVATARS, customNamesAllowed, generateAvatar, generateNickname, isAvatar, validateGroupName, validateName } from '../board/names'
import { effectiveFocus, focusStartWeek, loadFocusRows, parseFocusBody, purgeFocusData, saveFocus, upcomingFocus, type EffectiveFocus } from '../board/focus'
import { decryptCode, encryptCode } from '../board/vault'
import { isUnderReview } from '../board/visibility'
import { addDaysStr, currentWeek, viewerWeek, isMonday, recomputeWeeklyScores } from '../board/scores'
import type { Db, Stmt } from '../db'
import { errorResponse, json } from '../http'
import { readJson } from './auth'
import type { RouteContext, RouteHandler } from './types'

/** Members per group. */
export const MEMBER_CAP = 60
/** Groups one user can be in (created or joined). */
export const MAX_GROUPS = 5
/** Join attempts per user per hour. */
export const JOIN_TRIES_PER_HOUR = 10
/** Admin renames per user per hour. */
export const RENAME_PER_HOUR = 30
/** How many weeks back a board can be viewed. */
export const MAX_WEEKS_BACK = 8
/** Unambiguous uppercase alphabet (no 0/O, 1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH_GROUP = 8
const HOUR = 3600_000

const BAD_JOIN = 'That code did not work'

// ---------------------------------------------------------------- helpers

const ID = /^[A-Za-z0-9_-]{8,64}$/
const KEY = /^[0-9a-f]{16}$/

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH_GROUP * 2))
  let out = ''
  for (const b of bytes) {
    if (b < 248) out += CODE_ALPHABET[b % CODE_ALPHABET.length] // 248 = 8 * 31: unbiased
    if (out.length === CODE_LENGTH_GROUP) break
  }
  return out.length === CODE_LENGTH_GROUP ? out : newCode()
}

const NO_STORE = { 'Cache-Control': 'no-store' }

/** The encrypted copy for the admin's re-copyable invite link; null (never an error) when it cannot be made. */
async function codeEnc(env: RouteContext['env'], groupId: string, code: string): Promise<string | null> {
  try {
    return await encryptCode(env, groupId, code)
  } catch {
    return null
  }
}

async function codeHash(env: RouteContext['env'], code: string): Promise<string> {
  try {
    return await hmacHex(env, 'group-code:' + code)
  } catch {
    return sha256Hex('group-code:' + code)
  }
}

const handleOf = async (groupId: string, userId: string) => (await sha256Hex(`${groupId}:${userId}`)).slice(0, 16)

interface ProfileRow {
  user_id: string
  nickname: string
  emoji: string
  opted_in: number
  hide_rank: number
  custom_nick: string | null
}

async function ensureProfile(db: Db, userId: string, now: number): Promise<ProfileRow> {
  const sel = () =>
    db.prepare('SELECT user_id, nickname, emoji, opted_in, hide_rank, custom_nick FROM profiles WHERE user_id = ?').bind(userId).first<ProfileRow>()
  const row = await sel()
  if (row) return row
  await db
    .prepare('INSERT OR IGNORE INTO profiles (user_id, nickname, emoji, opted_in, hide_rank, flagged, updated) VALUES (?, ?, ?, 1, 0, 0, ?)')
    .bind(userId, generateNickname(userId), generateAvatar(userId), now)
    .run()
  return (await sel())!
}

const profileJson = (p: ProfileRow, env: RouteContext['env']) => ({
  nickname: p.custom_nick ?? p.nickname,
  defaultNickname: p.nickname,
  customNickname: p.custom_nick !== null,
  avatar: p.emoji,
  customNamesAllowed: customNamesAllowed(env),
})

async function memberCount(db: Db, groupId: string): Promise<number> {
  return (await db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE group_id = ?').bind(groupId).first<{ n: number }>())?.n ?? 0
}

async function groupCountOf(db: Db, userId: string): Promise<number> {
  return (await db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?').bind(userId).first<{ n: number }>())?.n ?? 0
}

/** A member's role inside one group. 'owner' (the creator, or whoever inherited the group) is always also an admin. */
export type GroupRole = 'owner' | 'admin' | 'member'
const groupRoleOf = (r: string | null | undefined): GroupRole => (r === 'owner' ? 'owner' : r === 'admin' ? 'admin' : 'member')

interface GroupAccess {
  id: string
  name: string
  role: GroupRole
}

/** The group as seen by a user: 404 when it does not exist, 403 when they are not a member. */
async function accessGroup(db: Db, groupId: string, userId: string): Promise<GroupAccess | Response> {
  if (!ID.test(groupId)) return errorResponse('not_found')
  const g = await db.prepare('SELECT id, name FROM groups WHERE id = ?').bind(groupId).first<{ id: string; name: string }>()
  if (!g) return errorResponse('not_found')
  const m = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first<{ role: string }>()
  if (!m) return errorResponse('forbidden')
  return { id: g.id, name: g.name, role: groupRoleOf(m.role) }
}

const groupJson = (g: GroupAccess, memberCount: number) => ({ id: g.id, name: g.name, role: g.role, memberCount })

const MANAGE_DENIED = 'Only group admins can manage this group'

/**
 * Who may use the group-admin tools (rotate/reveal the invite link, member list, remove member, make/remove admin,
 * clear report, edit the weekly focus). Derived at request time:
 *  - super: any group.
 *  - a member whose role IN THAT GROUP is 'owner' or 'admin'. This is independent of the global admin role: it is
 *    granted per group (by the owner, another group admin or the super admin) and revoking someone's GLOBAL admin
 *    only removes their ability to CREATE groups (canCreateGroups), not their admin rights in groups they already run.
 *  - everyone else: never (a global admin who is not an admin of the group has no rights over it).
 * The owner is always a group admin and cannot be demoted; if a group somehow has no admin left only the super admin
 * can manage it.
 */
export function mayManage(role: Role, membershipRole: string | null | undefined): boolean {
  return role === 'super' || membershipRole === 'owner' || membershipRole === 'admin'
}

/** Whether the user's CURRENT roles may manage this group (see mayManage). */
async function mayManageGroup(env: RouteContext['env'], db: Db, groupId: string, userId: string): Promise<boolean> {
  const role = await roleOfUser(env, db, userId)
  if (role === 'super') return true
  const m = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first<{ role: string }>()
  return mayManage(role, m?.role)
}

async function manageGroup(env: RouteContext['env'], db: Db, groupId: string, userId: string): Promise<{ id: string; name: string } | Response> {
  if (!ID.test(groupId)) return errorResponse('not_found')
  const g = await db.prepare('SELECT id, name FROM groups WHERE id = ?').bind(groupId).first<{ id: string; name: string }>()
  if (!g) return errorResponse('not_found')
  return (await mayManageGroup(env, db, g.id, userId)) ? g : errorResponse('forbidden', MANAGE_DENIED)
}

interface MemberRow {
  user_id: string
  role: string
  joined: number
  nickname: string | null
  emoji: string | null
  custom_nick: string | null
  xp: number | null
  active_days: number | null
  flagged: number | null
  /** The account's email, lower-cased: only used to recognise the super admin, never returned. */
  email: string | null
  /** XP in the focus chapters that week (only selected for the focus view). */
  fx?: number | null
}

/** Members of a group with their weekly score for `week`; with `focus` lessons also their XP in those lessons that week. */
async function loadMembers(db: Db, groupId: string, week: string, focus: readonly string[] = []): Promise<MemberRow[]> {
  const fxSql = focus.length
    ? `, (SELECT COALESCE(SUM(l.xp), 0) FROM user_lesson_weeks l WHERE l.user_id = m.user_id AND l.week = ? AND l.lesson_id IN (${focus.map(() => '?').join(',')})) AS fx`
    : ''
  const r = await db
    .prepare(
      `SELECT m.user_id, m.role, m.joined, lower(u.email) AS email, p.nickname, p.emoji, p.custom_nick, s.xp, s.active_days, s.flagged${fxSql}
       FROM memberships m
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN profiles p ON p.user_id = m.user_id
       LEFT JOIN weekly_scores s ON s.user_id = m.user_id AND s.week = ?
       WHERE m.group_id = ? ORDER BY m.joined, m.user_id`,
    )
    .bind(...(focus.length ? [week, ...focus] : []), week, groupId)
    .all<MemberRow>()
  return r.results
}

async function reportedIn(db: Db, groupId: string): Promise<Set<string>> {
  const r = await db.prepare('SELECT DISTINCT target_id FROM reports WHERE group_id = ?').bind(groupId).all<{ target_id: string }>()
  return new Set(r.results.map((x) => x.target_id))
}

const displayName = (m: MemberRow, reported: boolean): string => {
  const base = m.nickname ?? generateNickname(m.user_id)
  return reported ? base : m.custom_nick ?? base
}

/** Removes a user from a group; ownership passes to the longest-standing member, and an empty group is deleted. */
async function leaveGroup(db: Db, groupId: string, userId: string): Promise<void> {
  const m = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first<{ role: string }>()
  if (!m) return
  await db.batch([
    db.prepare('DELETE FROM memberships WHERE group_id = ? AND user_id = ?').bind(groupId, userId),
    db.prepare('DELETE FROM reports WHERE group_id = ? AND (target_id = ? OR reporter_id = ?)').bind(groupId, userId, userId),
  ])
  if (m.role !== 'owner') return
  // ownership passes to an existing group admin first, else to the longest-standing member
  const next = await db
    .prepare("SELECT user_id FROM memberships WHERE group_id = ? ORDER BY (role = 'admin') DESC, joined, user_id LIMIT 1")
    .bind(groupId)
    .first<{ user_id: string }>()
  if (!next) {
    await db.batch([db.prepare('DELETE FROM group_focus WHERE group_id = ?').bind(groupId), db.prepare('DELETE FROM groups WHERE id = ?').bind(groupId)])
    return
  }
  await db.batch([
    db.prepare("UPDATE memberships SET role = 'owner' WHERE group_id = ? AND user_id = ?").bind(groupId, next.user_id),
    db.prepare('UPDATE groups SET owner_id = ? WHERE id = ?').bind(next.user_id, groupId),
  ])
}

// ---------------------------------------------------------------- handlers

async function getMe({ request, env, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const profile = await ensureProfile(db, s.userId, now)
  const role = await roleOfUser(env, db, s.userId)
  const viewerToday = new URL(request.url).searchParams.get('today')
  const groups = await db
    .prepare(
      `SELECT g.id, g.name, g.owner_id, m.role, (SELECT COUNT(*) FROM memberships x WHERE x.group_id = g.id) AS n
       FROM memberships m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ? ORDER BY m.joined`,
    )
    .bind(s.userId)
    .all<{ id: string; name: string; owner_id: string; role: string; n: number }>()
  const week = viewerWeek(now, viewerToday)
  const focusRows = await loadFocusRows(db, groups.results.map((g) => g.id))
  const score = await db
    .prepare('SELECT xp, active_days FROM weekly_scores WHERE user_id = ? AND week = ?')
    .bind(s.userId, week)
    .first<{ xp: number; active_days: number }>()
  return json({
    role,
    canCreateGroups: canCreateGroups(role),
    profile: profileJson(profile, env),
    avatars: AVATARS,
    groups: await Promise.all(
      groups.results.map((g) => ({
        id: g.id,
        name: g.name,
        role: groupRoleOf(g.role),
        memberCount: g.n,
        focus: focusJson(effectiveFocus(focusRows.get(g.id) ?? [], week)),
        // the admin tools are offered to the group's admins (and the super admin), see mayManage
        canManage: mayManage(role, g.role),
      })),
    ),
    week: { start: week, xp: score?.xp ?? 0, activeDays: score?.active_days ?? 0 },
    limits: { maxGroups: MAX_GROUPS, memberCap: MEMBER_CAP },
  })
}

async function putProfile({ request, env, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const body = await readJson(request)
  if (!body) return errorResponse('bad_request')
  const p = await ensureProfile(db, s.userId, now)
  let custom = p.custom_nick
  let avatar = p.emoji
  if ('avatar' in body && body.avatar !== undefined) {
    if (!isAvatar(body.avatar)) return errorResponse('bad_request', 'Pick one of the offered avatars')
    avatar = body.avatar
  }
  if ('nickname' in body && body.nickname !== undefined) {
    if (body.nickname === null || body.nickname === '') custom = null
    else {
      if (!customNamesAllowed(env)) return errorResponse('bad_request', 'Custom names are not enabled')
      const v = validateName(body.nickname)
      if (!v.ok) return errorResponse('bad_request', 'That name cannot be used')
      custom = v.value
    }
  }
  await db
    .prepare('UPDATE profiles SET custom_nick = ?, emoji = ?, updated = ? WHERE user_id = ?')
    .bind(custom, avatar, now, s.userId)
    .run()
  return json({ profile: profileJson({ ...p, custom_nick: custom, emoji: avatar }, env) })
}

async function createGroup({ request, env, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  if (!canCreateGroups(await roleOfUser(env, db, s.userId))) {
    return errorResponse('forbidden', 'Only group admins can create groups. Ask your teacher for a code and use Join with a code')
  }
  const body = await readJson(request)
  if (!body) return errorResponse('bad_request')
  const name = validateGroupName(body.name)
  if (!name.ok) return errorResponse('bad_request', 'That group name cannot be used')
  if ((await groupCountOf(db, s.userId)) >= MAX_GROUPS) return errorResponse('conflict', `You can be in up to ${MAX_GROUPS} groups`)
  await ensureProfile(db, s.userId, now)
  // Members are always shown to their group: keep the legacy column in step.
  await db.prepare('UPDATE profiles SET opted_in = 1, updated = ? WHERE user_id = ?').bind(now, s.userId).run()
  const id = randomToken(16)
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newCode()
    try {
      await db.batch([
        db.prepare('INSERT INTO groups (id, name, code_hash, code_enc, owner_id, xp_ranking, created) VALUES (?, ?, ?, ?, ?, 1, ?)').bind(id, name.value, await codeHash(env, code), await codeEnc(env, id, code), s.userId, now),
        db.prepare("INSERT INTO memberships (group_id, user_id, joined, role) VALUES (?, ?, ?, 'owner')").bind(id, s.userId, now),
      ])
    } catch {
      continue // a (very unlikely) duplicate code: try another
    }
    await recomputeWeeklyScores(db, s.userId, now)
    await logEvent('board-group-create', 201, s.userId)
    return json({ group: { id, name: name.value, role: 'owner', memberCount: 1 }, code }, 201, NO_STORE)
  }
  return errorResponse('unavailable')
}

async function joinGroup({ request, env, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const hourStart = Math.floor(now / HOUR) * HOUR
  const tries = await hit(db, `board-join:${s.userId}:${hourStart}`, hourStart)
  if (tries > JOIN_TRIES_PER_HOUR) return errorResponse('rate_limited', 'Too many tries. Please wait a while and try again')
  const body = await readJson(request)
  // Optional nickname/avatar chosen at join: validated up front so an invalid one makes the whole join fail (nothing is written).
  let joinNick: string | null = null
  let joinAvatar: string | null = null
  if (body && body.nickname !== undefined && body.nickname !== null && body.nickname !== '') {
    if (!customNamesAllowed(env)) return errorResponse('bad_request', 'Custom names are not enabled')
    const v = validateName(body.nickname)
    if (!v.ok) return errorResponse('bad_request', 'That name cannot be used')
    joinNick = v.value
  }
  if (body && body.avatar !== undefined && body.avatar !== null) {
    if (!isAvatar(body.avatar)) return errorResponse('bad_request', 'Pick one of the offered avatars')
    joinAvatar = body.avatar
  }
  const raw = typeof body?.code === 'string' ? body.code.toUpperCase().replace(/[\s-]/g, '') : ''
  const valid = raw.length === CODE_LENGTH_GROUP && [...raw].every((c) => CODE_ALPHABET.includes(c))
  const g = valid
    ? await db.prepare('SELECT id, name FROM groups WHERE code_hash = ?').bind(await codeHash(env, raw)).first<{ id: string; name: string }>()
    : null
  if (!g) return errorResponse('bad_code', BAD_JOIN)
  const already = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(g.id, s.userId).first<{ role: string }>()
  if (already) {
    return json({ group: groupJson({ id: g.id, name: g.name, role: groupRoleOf(already.role) }, await memberCount(db, g.id)) })
  }
  if ((await groupCountOf(db, s.userId)) >= MAX_GROUPS) return errorResponse('conflict', `You can be in up to ${MAX_GROUPS} groups`)
  // Members are always shown to their group. Re-joining a group never changes anything.
  await ensureProfile(db, s.userId, now)
  const ins = await db
    .prepare(
      `INSERT INTO memberships (group_id, user_id, joined, role)
       SELECT ?, ?, ?, 'member' WHERE (SELECT COUNT(*) FROM memberships WHERE group_id = ?) < ?`,
    )
    .bind(g.id, s.userId, now, g.id, MEMBER_CAP)
    .run()
  if (ins.changes === 0) return errorResponse('conflict', 'This group is full')
  await db
    .prepare('UPDATE profiles SET opted_in = 1, custom_nick = COALESCE(?, custom_nick), emoji = COALESCE(?, emoji), updated = ? WHERE user_id = ?')
    .bind(joinNick, joinAvatar, now, s.userId)
    .run()
  await recomputeWeeklyScores(db, s.userId, now)
  return json({ group: groupJson({ id: g.id, name: g.name, role: 'member' }, await memberCount(db, g.id)) })
}

async function leave({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const a = await accessGroup(db, groupId, s.userId)
  if (a instanceof Response) return a
  await leaveGroup(db, a.id, s.userId)
  return json({ ok: true })
}

async function rotateCode({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newCode()
    try {
      // the hash and the encrypted copy change together, so an old link can never be revealed again
      await db.prepare('UPDATE groups SET code_hash = ?, code_enc = ? WHERE id = ?').bind(await codeHash(env, code), await codeEnc(env, a.id, code), a.id).run()
      return json({ code }, 200, NO_STORE)
    } catch {
      // duplicate code: try another
    }
  }
  return errorResponse('unavailable')
}

/**
 * Admin-only (mayManage, same as rotate): the current join code again, so the invite link can be copied any time.
 * `available: false` for groups made before invite links existed (no encrypted copy) or if it cannot be decrypted;
 * the admin rotates the code once to get a shareable link. Never cached; never logged.
 */
async function revealInvite({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  const row = await db.prepare('SELECT code_enc FROM groups WHERE id = ?').bind(a.id).first<{ code_enc: string | null }>()
  const code = await decryptCode(env, a.id, row?.code_enc ?? null)
  return json(code ? { available: true, code } : { available: false }, 200, NO_STORE)
}

/** Owner-only member list: keys, nicknames and whether a nickname has been reported. No ids, no scores. */
async function listMembers({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  const [members, reported] = await Promise.all([loadMembers(db, a.id, currentWeek(now)), reportedIn(db, a.id)])
  const out = []
  for (const m of members) {
    out.push({
      key: await handleOf(a.id, m.user_id),
      nickname: displayName(m, reported.has(m.user_id)),
      avatar: m.emoji ?? generateAvatar(m.user_id),
      role: groupRoleOf(m.role),
      reported: reported.has(m.user_id),
      isMe: m.user_id === s.userId,
      // Information for admins only (never changes who is listed): this week's score failed the plausibility checks. Never for the owner.
      underReview: isUnderReview(m.flagged, !!m.email && m.email === superAdminEmail(env)),
    })
  }
  return json({ members: out })
}

/** Finds a member of the group by the opaque key; null when there is none. */
async function memberByKey(db: Db, groupId: string, key: string): Promise<string | null> {
  if (!KEY.test(key)) return null
  const r = await db.prepare('SELECT user_id FROM memberships WHERE group_id = ?').bind(groupId).all<{ user_id: string }>()
  for (const m of r.results) if ((await handleOf(groupId, m.user_id)) === key) return m.user_id
  return null
}

async function removeMember({ request, env, db }: RouteContext, groupId: string, key: string): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  const target = await memberByKey(db, a.id, key)
  if (!target) return errorResponse('not_found')
  if (target === s.userId) return errorResponse('bad_request', 'Use leave to leave your own group')
  const t = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(a.id, target).first<{ role: string }>()
  if (t?.role === 'owner' && (await roleOfUser(env, db, s.userId)) !== 'super') {
    return errorResponse('forbidden', 'Only the owner or the super admin can remove the group owner')
  }
  await leaveGroup(db, a.id, target) // also hands ownership on when the owner is removed
  return json({ ok: true })
}

/**
 * POST /api/board/groups/:id/members/:key/role {role: 'admin' | 'member'}. Group admins (and the super admin) make or
 * remove admins of THIS group. The owner is always an admin and cannot be changed; the last admin can never be demoted.
 */
async function setMemberRole({ request, env, db }: RouteContext, groupId: string, key: string): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  const body = await readJson(request)
  const want = body?.role
  if (want !== 'admin' && want !== 'member') return errorResponse('bad_request', "role must be 'admin' or 'member'")
  const target = await memberByKey(db, a.id, key)
  if (!target) return errorResponse('not_found')
  const t = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(a.id, target).first<{ role: string }>()
  if (t?.role === 'owner') return errorResponse('conflict', 'The group owner is always an admin')
  if (want === 'member') {
    const others = await db
      .prepare("SELECT COUNT(*) AS n FROM memberships WHERE group_id = ? AND user_id <> ? AND role IN ('owner', 'admin')")
      .bind(a.id, target)
      .first<{ n: number }>()
    if ((others?.n ?? 0) < 1) return errorResponse('conflict', 'A group needs at least one admin')
  }
  await db.prepare('UPDATE memberships SET role = ? WHERE group_id = ? AND user_id = ?').bind(want, a.id, target).run()
  await logEvent('board-group-role', 200, s.userId)
  return json({ ok: true, role: want })
}

/**
 * PUT /api/board/groups/:id/members/:key/nickname {nickname}. A group admin (mayManage; the super admin anywhere) sets a
 * member's nickname (profiles.custom_nick, so it shows everywhere). Same validator as the profile route (length,
 * characters, blocklist, staff impersonation). No lock: the member can change it again themselves. Never returns ids/emails.
 */
async function setMemberNickname({ request, env, db }: RouteContext, groupId: string, key: string): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  const hourStart = Math.floor(now / HOUR) * HOUR
  if ((await hit(db, `board-rename:${s.userId}:${hourStart}`, hourStart)) > RENAME_PER_HOUR) {
    return errorResponse('rate_limited', 'Too many renames. Please wait a while and try again')
  }
  const target = await memberByKey(db, a.id, key)
  if (!target) return errorResponse('not_found')
  if (!customNamesAllowed(env)) return errorResponse('bad_request', 'Custom names are not enabled')
  const body = await readJson(request)
  const v = validateName(body?.nickname)
  if (!v.ok) return errorResponse('bad_request', 'That name cannot be used')
  await ensureProfile(db, target, now)
  await db.prepare('UPDATE profiles SET custom_nick = ?, updated = ? WHERE user_id = ?').bind(v.value, now, target).run()
  await logEvent('board-member-rename', 200, s.userId)
  return json({ ok: true, nickname: v.value })
}

async function clearReport({ request, env, db }: RouteContext, groupId: string, key: string): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const a = await manageGroup(env, db, groupId, s.userId)
  if (a instanceof Response) return a
  const target = await memberByKey(db, a.id, key)
  if (!target) return errorResponse('not_found')
  await db.prepare('DELETE FROM reports WHERE group_id = ? AND target_id = ?').bind(a.id, target).run()
  return json({ ok: true })
}

async function report({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const a = await accessGroup(db, groupId, s.userId)
  if (a instanceof Response) return a
  const body = await readJson(request)
  const target = typeof body?.key === 'string' ? await memberByKey(db, a.id, body.key) : null
  if (!target) return errorResponse('not_found')
  if (target === s.userId) return errorResponse('bad_request', 'You cannot report yourself')
  await db
    .prepare('INSERT OR IGNORE INTO reports (group_id, target_id, reporter_id, created) VALUES (?, ?, ?, ?)')
    .bind(a.id, target, s.userId, now)
    .run()
  return json({ ok: true })
}

async function deleteMyData({ request, env, db }: RouteContext): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  const mine = await db.prepare('SELECT group_id FROM memberships WHERE user_id = ?').bind(s.userId).all<{ group_id: string }>()
  for (const g of mine.results) await leaveGroup(db, g.group_id, s.userId)
  const stmts: Stmt[] = [
    db.prepare('DELETE FROM reports WHERE reporter_id = ? OR target_id = ?').bind(s.userId, s.userId),
    db.prepare('DELETE FROM weekly_scores WHERE user_id = ?').bind(s.userId),
    db.prepare('DELETE FROM profiles WHERE user_id = ?').bind(s.userId),
  ]
  await purgeFocusData(db, s.userId)
  await db.batch(stmts)
  return json({ ok: true })
}

// ---------------------------------------------------------------- the board

type View = 'xp' | 'steady' | 'focus'

/** What members may see of a focus setting: the lessons only while it is switched on. */
const focusJson = (f: EffectiveFocus) => ({ enabled: f.enabled, lessons: f.enabled ? f.lessons : [] })

interface Entry {
  uid: string
  key: string
  nickname: string
  avatar: string
  xp: number
  activeDays: number
  flagged: boolean
  isMe: boolean
  rank: number
}

async function getBoard({ request, env, db }: RouteContext): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const q = new URL(request.url).searchParams
  const groupId = q.get('group') ?? ''
  const view: View = q.get('view') === 'steady' ? 'steady' : q.get('view') === 'focus' ? 'focus' : 'xp'
  if (q.get('view') !== null && q.get('view') !== 'xp' && q.get('view') !== 'steady' && q.get('view') !== 'focus') return errorResponse('bad_request', 'Unknown view')
  const cur = viewerWeek(now, q.get('today'))
  const week = q.get('week') ?? cur
  if (!isMonday(week) || week > cur || week < addDaysStr(cur, -7 * MAX_WEEKS_BACK)) return errorResponse('bad_request', 'Pick a Monday up to 8 weeks back')
  const a = await accessGroup(db, groupId, s.userId)
  if (a instanceof Response) return a

  // Focus view: the chapters in force for THAT week (history is kept). Nothing in force: an empty board, never an error.
  const focus = view === 'focus' ? effectiveFocus((await loadFocusRows(db, [a.id])).get(a.id) ?? [], week) : null
  if (focus && !focus.enabled) return json(emptyFocusBoard(a, week, now, await memberCount(db, a.id)), 200, { 'Cache-Control': 'private, no-cache' })
  const [members, reported] = await Promise.all([loadMembers(db, a.id, week, focus?.lessons ?? []), reportedIn(db, a.id)])
  const seen = new Map<string, number>()
  const entries: Entry[] = []
  for (const m of members) {
    let nickname = displayName(m, reported.has(m.user_id))
    const n = (seen.get(nickname) ?? 0) + 1
    seen.set(nickname, n)
    if (n > 1) nickname = `${nickname} ${n}`
    entries.push({
      uid: m.user_id,
      key: await handleOf(a.id, m.user_id),
      nickname,
      avatar: m.emoji ?? generateAvatar(m.user_id),
      // Focus view: the XP earned in the focus chapters only (never more than the week's XP: both come from the same clamps).
      xp: view === 'focus' ? Math.min(m.fx ?? 0, m.xp ?? 0) : m.xp ?? 0,
      activeDays: view === 'focus' ? 0 : m.active_days ?? 0,
      flagged: m.flagged === 1,
      isMe: m.user_id === s.userId,
      rank: 0,
    })
  }
  const meEntry = entries.find((e) => e.isMe)!

  // Every member is listed with a rank. Nobody is hidden: the plausibility flag is information for admins only (see board/visibility.ts
  // for the anti-cheat tradeoff: a flagged score is ranked as stored; the daily and weekly clamps still bound it).
  const listed = entries
  const cmp = (x: Entry, y: Entry) =>
    view === 'steady' ? y.activeDays - x.activeDays || y.xp - x.xp : view === 'focus' ? y.xp - x.xp : y.xp - x.xp || y.activeDays - x.activeDays
  listed.sort((x, y) => cmp(x, y) || (x.uid < y.uid ? -1 : 1))
  listed.forEach((e, i) => {
    e.rank = i > 0 && cmp(listed[i - 1]!, e) === 0 ? listed[i - 1]!.rank : i + 1
  })

  const row = (e: Entry) => ({
    rank: e.rank,
    key: e.key,
    nickname: e.nickname,
    avatar: e.avatar,
    xp: e.xp,
    ...(view === 'focus' ? {} : { activeDays: e.activeDays }),
    isMe: e.isMe,
  })

  // Every listed member is sent (a group holds at most MEMBER_CAP, so this stays small): nobody is cut off below a top-N.
  const rows = listed.map(row)

  const body = {
    group: { id: a.id, name: a.name, memberCount: members.length, shownCount: listed.length },
    week,
    view,
    generatedAt: now,
    ...(focus ? { focus: focusJson(focus) } : {}),
    rows,
    me: {
      key: meEntry.key,
      nickname: meEntry.nickname,
      avatar: meEntry.avatar,
      xp: meEntry.xp,
      ...(view === 'focus' ? {} : { activeDays: meEntry.activeDays }),
      rank: meEntry.rank,
    },
  }
  return json(body, 200, { 'Cache-Control': 'private, no-cache' })
}

/** The focus view of a group with no focus in force that week: nothing to rank, nothing about anybody. */
function emptyFocusBoard(a: GroupAccess, week: string, now: number, members: number) {
  return {
    group: { id: a.id, name: a.name, memberCount: members, shownCount: 0 },
    week,
    view: 'focus' as const,
    generatedAt: now,
    focus: { enabled: false, lessons: [] as string[] },
    rows: [],
    me: { key: '', nickname: '', avatar: '', xp: 0 },
  }
}

// ---------------------------------------------------------------- focus settings

/**
 * GET /api/board/groups/:id/focus. Members see the setting in force this week (lessons only while it is on). Admins who
 * may manage the group (members or not) also see whether they can edit, the saved list even when it is switched off, and
 * any change saved for next week.
 */
async function getFocus({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const g = await focusAccess(env, db, groupId, s.userId)
  if (g instanceof Response) return g
  return json(await focusBody(db, g.id, g.canManage, now))
}

async function putFocus({ request, env, db }: RouteContext, groupId: string): Promise<Response> {
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  const g = await manageGroup(env, db, groupId, s.userId)
  if (g instanceof Response) return g
  const body = await readJson(request)
  if (!body) return errorResponse('bad_request')
  const p = parseFocusBody(body)
  if (!p.ok) return errorResponse('bad_request', p.message)
  const cur = currentWeek(now)
  await saveFocus(db, g.id, focusStartWeek(cur, p.from), p.enabled, p.lessons, cur, now)
  await logEvent('board-focus-save', 200, s.userId)
  return json(await focusBody(db, g.id, true, now))
}

/** A member of the group, or somebody who may manage it (404 for a missing group, 403 for everyone else). */
async function focusAccess(env: RouteContext['env'], db: Db, groupId: string, userId: string): Promise<{ id: string; canManage: boolean } | Response> {
  if (!ID.test(groupId)) return errorResponse('not_found')
  const g = await db.prepare('SELECT id FROM groups WHERE id = ?').bind(groupId).first<{ id: string }>()
  if (!g) return errorResponse('not_found')
  const member = await db.prepare('SELECT 1 AS x FROM memberships WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first()
  const canManage = await mayManageGroup(env, db, g.id, userId)
  if (!member && !canManage) return errorResponse('forbidden')
  return { id: g.id, canManage }
}

async function focusBody(db: Db, groupId: string, canManage: boolean, now: number) {
  const week = currentWeek(now)
  const rows = (await loadFocusRows(db, [groupId])).get(groupId) ?? []
  const cur = effectiveFocus(rows, week)
  const next = upcomingFocus(rows, week)
  return {
    week,
    canManage,
    focus: canManage ? { enabled: cur.enabled, lessons: cur.lessons, from: cur.from } : focusJson(cur),
    ...(canManage && next ? { upcoming: { enabled: next.enabled, lessons: next.lessons, from: next.from } } : {}),
  }
}

// ---------------------------------------------------------------- routing

export const boardRoutes: RouteHandler = async (c) => {
  const { path, request } = c
  const m = request.method
  if (path === '/api/board') return m === 'GET' ? getBoard(c) : null
  if (!path.startsWith('/api/board/')) return null
  if (path === '/api/board/me') return m === 'GET' ? getMe(c) : m === 'DELETE' ? deleteMyData(c) : null
  if (path === '/api/board/profile') return m === 'PUT' ? putProfile(c) : null
  if (path === '/api/board/groups') return m === 'POST' ? createGroup(c) : null
  if (path === '/api/board/join') return m === 'POST' ? joinGroup(c) : null
  const g = /^\/api\/board\/groups\/([^/]+)\/(leave|rotate-code|invite|report|members|focus)$/.exec(path)
  if (g) {
    const [, id, action] = g as unknown as [string, string, string]
    if (action === 'focus') return m === 'GET' ? getFocus(c, id) : m === 'PUT' ? putFocus(c, id) : null
    if (action === 'leave' && m === 'POST') return leave(c, id)
    if (action === 'rotate-code' && m === 'POST') return rotateCode(c, id)
    if (action === 'invite' && m === 'GET') return revealInvite(c, id)
    if (action === 'report' && m === 'POST') return report(c, id)
    if (action === 'members' && m === 'GET') return listMembers(c, id)
    return null
  }
  const mem = /^\/api\/board\/groups\/([^/]+)\/members\/([^/]+)(\/clear-report|\/role|\/nickname)?$/.exec(path)
  if (mem) {
    const [, id, key, clear] = mem as unknown as [string, string, string, string | undefined]
    if (clear === '/clear-report' && m === 'POST') return clearReport(c, id, key)
    if (clear === '/role' && m === 'POST') return setMemberRole(c, id, key)
    if (clear === '/nickname' && m === 'PUT') return setMemberNickname(c, id, key)
    if (!clear && m === 'DELETE') return removeMember(c, id, key)
  }
  return null
}
