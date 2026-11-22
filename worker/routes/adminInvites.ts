// One-time admin invite links: the owner makes a link, whoever opens it (signed in) becomes an admin, once.
//   POST   /api/super/admin-invites          super admin only: a new invite; answers the link ONCE (only a hash is kept)
//   GET    /api/super/admin-invites          super admin only: the latest invites with their status (never a token)
//   DELETE /api/super/admin-invites/:id      super admin only: revoke an unused invite
//   POST   /api/admin-invites/redeem {token} any signed-in account: become an admin (single use)
//
// What an invite grants is exactly what "Add admin" or approving a teacher request grants: a row in admin_grants for the
// account's email (granted_by = the owner's email), and a pending teacher request is closed as approved, like approve().
// Decisions:
//  - An invite expires INVITE_TTL_MS (7 days) after it is made. The link is `${SITE_URL}/#admin-invite=<token>`: the token
//    is in the fragment, so it is never sent to the server in a page request, never in logs or Referer headers, and it
//    survives the old host's redirect (like group links, `#join=`).
//  - The token is 32 random bytes (256 bits, base64url). Only HMAC-SHA256(token) keyed by AUTH_SECRET is stored.
//  - Someone who is already an admin (or the owner) gets a friendly no-op ({status:'already'}) and the invite is NOT
//    used up, so it can still go to the person it was meant for. This answer does not depend on the token, so it tells
//    nothing about whether a token is valid.
//  - A wrong, used, expired or revoked token all get the same answer (bad_code, one message): no oracle. Attempts are
//    rate limited per account and per address (counted before the token is looked at).
//  - Nothing secret is logged: no token, no hash, no email (logEvent only takes a short hash of the user id).
import { logEvent, nowMs } from '../auth/clock'
import { hmacHex, randomToken } from '../auth/crypto'
import { hit } from '../auth/otp'
import { canCreateGroups, roleOfUser } from '../auth/roles'
import { isResponse, requireSession } from '../auth/session'
import { generateNickname } from '../board/names'
import { errorResponse, json } from '../http'
import { ipRateKey } from '../ip'
import { MAX_ADMINS, requireSuper } from './admin'
import { clientIp, readJson } from './auth'
import type { RouteContext, RouteHandler } from './types'

const HOUR = 3600_000
const DAY = 24 * HOUR
/** How long a new invite link works. */
export const INVITE_TTL_MS = 7 * DAY
/** Invites the owner may make per UTC day. */
export const CREATES_PER_DAY = 20
/** Most invites that can be waiting (unused, not revoked, not expired) at once. */
export const MAX_LIVE = 50
/** Most invites one listing returns (newest first). */
export const MAX_LIST = 100
/** Redeem attempts per account per hour, and per address (IPv6 per /64) per hour. */
export const REDEEMS_PER_ACCOUNT_HOUR = 10
export const REDEEMS_PER_IP_HOUR = 30
/** The one answer for every token that does not work. */
export const BAD_INVITE = 'This invite link does not work'
const NO_STORE = { 'Cache-Control': 'no-store' }
const ID = /^[A-Za-z0-9_-]{1,64}$/
/** randomToken(32): 43 base64url characters. Anything else cannot be one of ours. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/
const HMAC_CONTEXT = 'admin-invite'

export type InviteStatus = 'unused' | 'used' | 'expired' | 'revoked'

/** The status of an invite at `now`: used and revoked are final; otherwise it is unused until it expires. */
export function inviteStatus(r: { used_at: number | null; revoked_at: number | null; expires_at: number }, now: number): InviteStatus {
  if (r.used_at !== null) return 'used'
  if (r.revoked_at !== null) return 'revoked'
  return r.expires_at <= now ? 'expired' : 'unused'
}

export const tokenHash = (env: RouteContext['env'], token: string) => hmacHex(env, token, HMAC_CONTEXT)

/** The link the owner shares. SITE_URL is the canonical origin (wrangler.jsonc). */
export const inviteLinkFor = (siteUrl: string, token: string) => `${siteUrl.replace(/\/+$/, '')}/#admin-invite=${token}`

async function create(c: RouteContext): Promise<Response> {
  const { env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const dayStart = Math.floor(now / DAY) * DAY
  if ((await hit(db, `admin-invite:create:${dayStart}`, dayStart)) > CREATES_PER_DAY) {
    return errorResponse('rate_limited', 'You have made a lot of invites today. Please try again tomorrow')
  }
  const live = (await db.prepare('SELECT COUNT(*) AS n FROM admin_invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ?').bind(now).first<{ n: number }>())?.n ?? 0
  if (live >= MAX_LIVE) return errorResponse('conflict', `Up to ${MAX_LIVE} invites can wait at once. Revoke some first`)
  const token = randomToken(32)
  const id = randomToken(12)
  const expires = now + INVITE_TTL_MS
  await db
    .prepare('INSERT INTO admin_invites (id, token_hash, created_at, created_by, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, await tokenHash(env, token), now, a.email, expires)
    .run()
  await logEvent('admin-invite-create', 201)
  return json({ invite: { id, created: now, expires, status: 'unused' as InviteStatus }, link: inviteLinkFor(env.SITE_URL, token) }, 201, NO_STORE)
}

async function list(c: RouteContext): Promise<Response> {
  const { env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const rows = await db
    .prepare(
      `SELECT i.id, i.created_at, i.expires_at, i.used_at, i.used_by, i.revoked_at, u.email, p.nickname, p.custom_nick
       FROM admin_invites i LEFT JOIN users u ON u.id = i.used_by LEFT JOIN profiles p ON p.user_id = i.used_by
       ORDER BY i.created_at DESC, i.id LIMIT ?`,
    )
    .bind(MAX_LIST)
    .all<{ id: string; created_at: number; expires_at: number; used_at: number | null; used_by: string | null; revoked_at: number | null; email: string | null; nickname: string | null; custom_nick: string | null }>()
  return json(
    {
      ttlDays: INVITE_TTL_MS / DAY,
      invites: rows.results.map((r) => ({
        id: r.id,
        created: r.created_at,
        expires: r.expires_at,
        status: inviteStatus(r, now),
        usedAt: r.used_at,
        revokedAt: r.revoked_at,
        // Who used it: their email and nickname, for the owner only. null when the account has since been deleted.
        usedBy: r.used_by && r.email ? { email: r.email, nickname: r.custom_nick ?? r.nickname ?? generateNickname(r.used_by) } : null,
      })),
    },
    200,
    NO_STORE,
  )
}

async function revoke(c: RouteContext, id: string): Promise<Response> {
  const { env, db } = c
  const now = nowMs(env)
  const a = await requireSuper(c, now)
  if (a instanceof Response) return a
  const done = await db.prepare('UPDATE admin_invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL').bind(now, id).run()
  if (done.changes === 1) {
    await logEvent('admin-invite-revoke', 200)
    return json({ ok: true, status: 'revoked' }, 200, NO_STORE)
  }
  const r = await db.prepare('SELECT used_at, revoked_at FROM admin_invites WHERE id = ?').bind(id).first<{ used_at: number | null; revoked_at: number | null }>()
  if (!r) return errorResponse('not_found')
  // Revoking a used invite would not take the admin role away (remove the admin in Admins instead), so it is refused.
  if (r.used_at !== null) return errorResponse('conflict', 'This invite was already used')
  return json({ ok: true, status: 'revoked' }, 200, NO_STORE) // already revoked: idempotent
}

async function redeem(c: RouteContext): Promise<Response> {
  const { request, env, db } = c
  const now = nowMs(env)
  const s = await requireSession(request, env, db, now)
  if (isResponse(s)) return s
  // Every attempt counts, before anything about the token is looked at.
  const hourStart = Math.floor(now / HOUR) * HOUR
  const ipId = (await hmacHex(env, ipRateKey(clientIp(request)), 'ip')).slice(0, 24)
  const byIp = await hit(db, `admin-invite:redeem:ip:${ipId}:${hourStart}`, hourStart)
  const byAccount = await hit(db, `admin-invite:redeem:u:${s.userId}:${hourStart}`, hourStart)
  if (byIp > REDEEMS_PER_IP_HOUR || byAccount > REDEEMS_PER_ACCOUNT_HOUR) return errorResponse('rate_limited', 'Too many tries. Please wait an hour and try again')

  const role = await roleOfUser(env, db, s.userId)
  if (canCreateGroups(role)) return json({ ok: true, status: 'already', role }, 200, NO_STORE)

  const body = await readJson(request)
  const token = typeof body?.token === 'string' ? body.token : ''
  if (!TOKEN.test(token)) {
    await logEvent('admin-invite-redeem', 'bad', s.userId)
    return errorResponse('bad_code', BAD_INVITE)
  }
  const user = await db.prepare('SELECT email FROM users WHERE id = ?').bind(s.userId).first<{ email: string }>()
  if (!user) return errorResponse('unauthorized')
  const n = (await db.prepare('SELECT COUNT(*) AS n FROM admin_grants').first<{ n: number }>())?.n ?? 0
  if (n >= MAX_ADMINS) return errorResponse('conflict', `There can be up to ${MAX_ADMINS} admins. Ask the owner to make room`)

  const hash = await tokenHash(env, token)
  // One transaction: the single-use UPDATE, then the same grant as "Add admin" / approving a teacher request, and closing a
  // pending teacher request like approve(). The last two only happen when THIS update used the invite (matched on used_by
  // and used_at), so two redeems at once give one admin grant and one generic error.
  const used = "SELECT 1 FROM admin_invites WHERE token_hash = ? AND used_by = ? AND used_at = ?"
  const [upd] = await db.batch([
    db.prepare('UPDATE admin_invites SET used_at = ?, used_by = ? WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?').bind(now, s.userId, hash, now),
    db.prepare(`INSERT OR IGNORE INTO admin_grants (email, granted_by, created) SELECT ?, created_by, ? FROM admin_invites WHERE token_hash = ? AND used_by = ? AND used_at = ?`).bind(user.email, now, hash, s.userId, now),
    db.prepare(`UPDATE teacher_requests SET status = 'approved', decided_by = (SELECT created_by FROM admin_invites WHERE token_hash = ?), decided_at = ? WHERE user_id = ? AND status = 'pending' AND EXISTS (${used})`).bind(hash, now, s.userId, hash, s.userId, now),
  ])
  if (upd?.changes !== 1) {
    await logEvent('admin-invite-redeem', 'bad', s.userId)
    return errorResponse('bad_code', BAD_INVITE)
  }
  await logEvent('admin-invite-redeem', 200, s.userId)
  return json({ ok: true, status: 'granted', role: 'admin' }, 200, NO_STORE)
}

export const adminInviteRoutes: RouteHandler = async (c) => {
  const m = c.request.method
  if (c.path === '/api/admin-invites/redeem') return m === 'POST' ? redeem(c) : null
  if (c.path === '/api/super/admin-invites') return m === 'GET' ? list(c) : m === 'POST' ? create(c) : null
  const d = /^\/api\/super\/admin-invites\/([^/]+)$/.exec(c.path)
  if (!d || m !== 'DELETE') return null
  if (!ID.test(d[1]!)) return errorResponse('bad_request')
  return revoke(c, d[1]!)
}
