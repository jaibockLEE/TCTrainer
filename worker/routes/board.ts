// The leaderboard: opt-in, small private groups joined by a code, no global board, no demotion.
// Nobody's email or user id is ever returned; other members are identified by an opaque per-group `key`.
import { logEvent, nowMs } from '../auth/clock'
import { hmacHex, randomToken, sha256Hex } from '../auth/crypto'
import { hit } from '../auth/otp'
import { canCreateGroups, roleOfUser, type Role } from '../auth/roles'
import { isResponse, requireSession } from '../auth/session'
import { AVATARS, customNamesAllowed, generateAvatar, generateNickname, isAvatar, validateGroupName, validateName } from '../board/names'
import { decryptCode, encryptCode } from '../board/vault'
import { addDaysStr, currentWeek, isMonday, recomputeWeeklyScores } from '../board/scores'
import type { Db, Stmt } from '../db'
import { errorResponse, json } from '../http'
import { readJson } from './auth'
import type { RouteContext, RouteHandler } from './types'

/** Members per group. */
export const MEMBER_CAP = 60
/** Groups one user can be in (created or joined). */
export const MAX_GROUPS = 5
/** Rows shown at the top of a board. */
export const TOP_N = 10
/** Join attempts per user per hour. */
export const JOIN_TRIES_PER_HOUR = 10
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
    .prepare('INSERT OR IGNORE INTO profiles (user_id, nickname, emoji, opted_in, hide_rank, flagged, updated) VALUES (?, ?, ?, 0, 0, 0, ?)')
    .bind(userId, generateNickname(userId), generateAvatar(userId), now)
    .run()
  return (await sel())!
}

const profileJson = (p: ProfileRow, env: RouteContext['env']) => ({
  visible: p.opted_in === 1,
  showRank: p.hide_rank === 0,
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

interface GroupAccess {
  id: string
  name: string
  role: 'owner' | 'member'
}

/** The group as seen by a user: 404 when it does not exist, 403 when they are not a member. */
async function accessGroup(db: Db, groupId: string, userId: string): Promise<GroupAccess | Response> {
  if (!ID.test(groupId)) return errorResponse('not_found')
  const g = await db.prepare('SELECT id, name FROM groups WHERE id = ?').bind(groupId).first<{ id: string; name: string }>()
  if (!g) return errorResponse('not_found')
  const m = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first<{ role: string }>()
  if (!m) return errorResponse('forbidden')
  return { id: g.id, name: g.name, role: m.role === 'owner' ? 'owner' : 'member' }
}

const groupJson = (g: GroupAccess, memberCount: number) => ({ id: g.id, name: g.name, role: g.role, memberCount })

const MANAGE_DENIED = 'Only group admins can manage this group'

/**
 * Who may use the owner-only tools (rotate code, member list, remove member, clear report). The CURRENT role is
 * derived at request time; being recorded as the group owner (groups.owner_id / memberships.role) is never enough.
 *  - super: any group.
 *  - admin: a group they own, or any group whose owner is no longer an admin or super (a demoted owner leaves the
 *    group orphaned; any current admin may take care of it, so it is never stranded).
 *  - user: never, even if they created the group while they were an admin.
 * Membership is not required (an admin can tidy an orphaned group without joining it).
 */
export function mayManage(role: Role, ownerRole: Role, ownerId: string, userId: string): boolean {
  if (role === 'super') return true
  if (role !== 'admin') return false
  return ownerId === userId || ownerRole === 'user'
}

async function manageGroup(env: RouteContext['env'], db: Db, groupId: string, userId: string): Promise<{ id: string; name: string } | Response> {
  if (!ID.test(groupId)) return errorResponse('not_found')
  const g = await db.prepare('SELECT id, name, owner_id FROM groups WHERE id = ?').bind(groupId).first<{ id: string; name: string; owner_id: string }>()
  if (!g) return errorResponse('not_found')
  const role = await roleOfUser(env, db, userId)
  if (role === 'user') return errorResponse('forbidden', MANAGE_DENIED)
  const ownerRole = role === 'super' || g.owner_id === userId ? role : await roleOfUser(env, db, g.owner_id)
  return mayManage(role, ownerRole, g.owner_id, userId) ? { id: g.id, name: g.name } : errorResponse('forbidden', MANAGE_DENIED)
}

interface MemberRow {
  user_id: string
  role: string
  joined: number
  nickname: string | null
  emoji: string | null
  opted_in: number | null
  hide_rank: number | null
  custom_nick: string | null
  xp: number | null
  active_days: number | null
  flagged: number | null
}

async function loadMembers(db: Db, groupId: string, week: string): Promise<MemberRow[]> {
  const r = await db
    .prepare(
      `SELECT m.user_id, m.role, m.joined, p.nickname, p.emoji, p.opted_in, p.hide_rank, p.custom_nick, s.xp, s.active_days, s.flagged
       FROM memberships m
       LEFT JOIN profiles p ON p.user_id = m.user_id
       LEFT JOIN weekly_scores s ON s.user_id = m.user_id AND s.week = ?
       WHERE m.group_id = ? ORDER BY m.joined, m.user_id`,
    )
    .bind(week, groupId)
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
  const next = await db
    .prepare('SELECT user_id FROM memberships WHERE group_id = ? ORDER BY joined, user_id LIMIT 1')
    .bind(groupId)
    .first<{ user_id: string }>()
  if (!next) {
    await db.prepare('DELETE FROM groups WHERE id = ?').bind(groupId).run()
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
  const groups = await db
    .prepare(
      `SELECT g.id, g.name, g.owner_id, m.role, (SELECT COUNT(*) FROM memberships x WHERE x.group_id = g.id) AS n
       FROM memberships m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ? ORDER BY m.joined`,
    )
    .bind(s.userId)
    .all<{ id: string; name: string; owner_id: string; role: string; n: number }>()
  const week = currentWeek(now)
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
      groups.results.map(async (g) => ({
        id: g.id,
        name: g.name,
        role: g.role === 'owner' ? 'owner' : 'member',
        memberCount: g.n,
        // the owner tools are offered by CURRENT role, not by the recorded owner (see mayManage)
        canManage: mayManage(role, g.owner_id === s.userId ? role : await roleOfUser(env, db, g.owner_id), g.owner_id, s.userId),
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
  let visible = p.opted_in === 1
  let hideRank = p.hide_rank === 1
  let custom = p.custom_nick
  let avatar = p.emoji
  if ('visible' in body) {
    if (typeof body.visible !== 'boolean') return errorResponse('bad_request', 'visible must be true or false')
    visible = body.visible
  }
  if ('showRank' in body) {
    if (typeof body.showRank !== 'boolean') return errorResponse('bad_request', 'showRank must be true or false')
    hideRank = !body.showRank
  }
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
    .prepare('UPDATE profiles SET opted_in = ?, hide_rank = ?, custom_nick = ?, emoji = ?, updated = ? WHERE user_id = ?')
    .bind(visible ? 1 : 0, hideRank ? 1 : 0, custom, avatar, now, s.userId)
    .run()
  return json({ profile: profileJson({ ...p, opted_in: visible ? 1 : 0, hide_rank: hideRank ? 1 : 0, custom_nick: custom, emoji: avatar }, env) })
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
  const raw = typeof body?.code === 'string' ? body.code.toUpperCase().replace(/[\s-]/g, '') : ''
  const valid = raw.length === CODE_LENGTH_GROUP && [...raw].every((c) => CODE_ALPHABET.includes(c))
  const g = valid
    ? await db.prepare('SELECT id, name FROM groups WHERE code_hash = ?').bind(await codeHash(env, raw)).first<{ id: string; name: string }>()
    : null
  if (!g) return errorResponse('bad_code', BAD_JOIN)
  const already = await db.prepare('SELECT role FROM memberships WHERE group_id = ? AND user_id = ?').bind(g.id, s.userId).first<{ role: string }>()
  if (already) {
    return json({ group: groupJson({ id: g.id, name: g.name, role: already.role === 'owner' ? 'owner' : 'member' }, await memberCount(db, g.id)) })
  }
  if ((await groupCountOf(db, s.userId)) >= MAX_GROUPS) return errorResponse('conflict', `You can be in up to ${MAX_GROUPS} groups`)
  await ensureProfile(db, s.userId, now)
  const ins = await db
    .prepare(
      `INSERT INTO memberships (group_id, user_id, joined, role)
       SELECT ?, ?, ?, 'member' WHERE (SELECT COUNT(*) FROM memberships WHERE group_id = ?) < ?`,
    )
    .bind(g.id, s.userId, now, g.id, MEMBER_CAP)
    .run()
  if (ins.changes === 0) return errorResponse('conflict', 'This group is full')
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
      role: m.role === 'owner' ? 'owner' : 'member',
      reported: reported.has(m.user_id),
      isMe: m.user_id === s.userId,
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
  await db.batch([
    db.prepare('DELETE FROM memberships WHERE group_id = ? AND user_id = ?').bind(a.id, target),
    db.prepare('DELETE FROM reports WHERE group_id = ? AND (target_id = ? OR reporter_id = ?)').bind(a.id, target, target),
  ])
  return json({ ok: true })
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
  await db.batch(stmts)
  return json({ ok: true })
}

// ---------------------------------------------------------------- the board

type View = 'xp' | 'steady'

interface Entry {
  uid: string
  key: string
  nickname: string
  avatar: string
  xp: number
  activeDays: number
  visible: boolean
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
  const view: View = q.get('view') === 'steady' ? 'steady' : 'xp'
  if (q.get('view') !== null && q.get('view') !== 'xp' && q.get('view') !== 'steady') return errorResponse('bad_request', 'Unknown view')
  const cur = currentWeek(now)
  const week = q.get('week') ?? cur
  if (!isMonday(week) || week > cur || week < addDaysStr(cur, -7 * MAX_WEEKS_BACK)) return errorResponse('bad_request', 'Pick a Monday up to 8 weeks back')
  const a = await accessGroup(db, groupId, s.userId)
  if (a instanceof Response) return a

  const [members, reported] = await Promise.all([loadMembers(db, a.id, week), reportedIn(db, a.id)])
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
      xp: m.xp ?? 0,
      activeDays: m.active_days ?? 0,
      visible: m.opted_in === 1,
      flagged: m.flagged === 1,
      isMe: m.user_id === s.userId,
      rank: 0,
    })
  }
  const meEntry = entries.find((e) => e.isMe)!
  const meProfile = members.find((m) => m.user_id === s.userId)!
  const showRank = meProfile.hide_rank !== 1

  // Others appear only when they opted in and are not flagged; I appear to myself when I opted in (flagged or not).
  const listed = entries.filter((e) => e.visible && (e.isMe || !e.flagged))
  const cmp = (x: Entry, y: Entry) =>
    view === 'steady' ? y.activeDays - x.activeDays || y.xp - x.xp : y.xp - x.xp || y.activeDays - x.activeDays
  listed.sort((x, y) => cmp(x, y) || (x.uid < y.uid ? -1 : 1))
  listed.forEach((e, i) => {
    e.rank = i > 0 && cmp(listed[i - 1]!, e) === 0 ? listed[i - 1]!.rank : i + 1
  })

  const row = (e: Entry, withRank: boolean) => ({
    ...(withRank ? { rank: e.rank } : {}),
    key: e.key,
    nickname: e.nickname,
    avatar: e.avatar,
    xp: e.xp,
    activeDays: e.activeDays,
    isMe: e.isMe,
  })

  let rows: ReturnType<typeof row>[]
  if (!showRank) {
    // "Hide my rank": I see only my own score, with no position and no one to compare with.
    rows = meEntry.visible ? [row(meEntry, false)] : []
  } else {
    const meIdx = listed.indexOf(meEntry)
    const pick = new Set<number>()
    for (let i = 0; i < Math.min(TOP_N, listed.length); i++) pick.add(i)
    if (meIdx >= TOP_N) {
      pick.add(meIdx - 1)
      pick.add(meIdx)
      if (meIdx + 1 < listed.length) pick.add(meIdx + 1)
    }
    rows = [...pick].sort((x, y) => x - y).map((i) => row(listed[i]!, true))
  }

  const body = {
    group: { id: a.id, name: a.name, memberCount: members.length },
    week,
    view,
    generatedAt: now,
    rows,
    me: {
      key: meEntry.key,
      nickname: meEntry.nickname,
      avatar: meEntry.avatar,
      xp: meEntry.xp,
      activeDays: meEntry.activeDays,
      visible: meEntry.visible,
      showRank,
      ...(showRank && meEntry.visible ? { rank: meEntry.rank } : {}),
    },
  }
  return json(body, 200, { 'Cache-Control': 'private, max-age=60' })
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
  const g = /^\/api\/board\/groups\/([^/]+)\/(leave|rotate-code|invite|report|members)$/.exec(path)
  if (g) {
    const [, id, action] = g as unknown as [string, string, string]
    if (action === 'leave' && m === 'POST') return leave(c, id)
    if (action === 'rotate-code' && m === 'POST') return rotateCode(c, id)
    if (action === 'invite' && m === 'GET') return revealInvite(c, id)
    if (action === 'report' && m === 'POST') return report(c, id)
    if (action === 'members' && m === 'GET') return listMembers(c, id)
    return null
  }
  const mem = /^\/api\/board\/groups\/([^/]+)\/members\/([^/]+)(\/clear-report)?$/.exec(path)
  if (mem) {
    const [, id, key, clear] = mem as unknown as [string, string, string, string | undefined]
    if (clear && m === 'POST') return clearReport(c, id, key)
    if (!clear && m === 'DELETE') return removeMember(c, id, key)
  }
  return null
}
