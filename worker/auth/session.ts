// Sessions: a random 32-byte token in an HttpOnly cookie; only its SHA-256 is stored.
import { SESSION_TTL_MS } from '../../shared'
import type { Db, Stmt } from '../db'
import type { Env } from '../env'
import { errorResponse } from '../http'
import { randomToken, sha256Hex } from './crypto'

export const SESSION_COOKIE = 'tcs'
const DAY_MS = 24 * 60 * 60 * 1000
/** The cookie (and the stored expiry) is renewed when the last renewal is older than this. */
export const REFRESH_AFTER_MS = 7 * DAY_MS
/** last_used is written at most this often. */
export const TOUCH_AFTER_MS = DAY_MS

export interface Session {
  userId: string
  /** Internal id of this session (the token hash). Never sent to clients. */
  sessionId: string
  /** The client device id this session was created for. */
  deviceId: string | null
}

/** Set-Cookie value for a session token (Max-Age 0 clears it). Secure is omitted only when ENVIRONMENT is "dev". */
export function sessionCookie(env: Pick<Env, 'ENVIRONMENT'>, token: string, maxAgeSeconds = SESSION_TTL_MS / 1000): string {
  const secure = env.ENVIRONMENT === 'dev' ? '' : '; Secure'
  return `${SESSION_COOKIE}=${token}; HttpOnly${secure}; SameSite=Strict; Path=/api; Max-Age=${maxAgeSeconds}`
}
export const clearCookie = (env: Pick<Env, 'ENVIRONMENT'>) => sessionCookie(env, '', 0)

export function readSessionToken(request: Request): string | null {
  const header = request.headers.get('Cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) {
      const v = part.slice(i + 1).trim()
      return /^[A-Za-z0-9_-]{20,100}$/.test(v) ? v : null
    }
  }
  return null
}

// Cookie renewals decided while authenticating a request; the router attaches them to the response.
const pendingCookies = new WeakMap<Request, string>()

/** Adds a pending renewal cookie (if requireSession queued one for this request) to the response. */
export function withPendingCookie(request: Request, res: Response): Response {
  const cookie = pendingCookies.get(request)
  if (!cookie) return res
  pendingCookies.delete(request)
  const out = new Response(res.body, res)
  out.headers.append('Set-Cookie', cookie)
  return out
}

/**
 * Retention clock: records activity on the account (at most once a day, since callers only reach this when the
 * session's last_used is a day old or it is a new sign-in) and clears any "account will be deleted" warning.
 */
function markActive(db: Db, userId: string, now: number) {
  return db.prepare('UPDATE users SET last_active = ?, warned_at = NULL WHERE id = ?').bind(now, userId)
}

/**
 * Runs the statements in one transaction together with the retention clock. If that fails (typically because the
 * database has not had the retention migration applied yet), the statements run without it: being active is
 * bookkeeping, and a learner must never be locked out of signing in or syncing because of it.
 */
async function batchWithActive(db: Db, stmts: Stmt[], userId: string, now: number) {
  try {
    await db.batch([...stmts, markActive(db, userId, now)])
  } catch (e) {
    console.error(`auth: retention clock not recorded: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}`)
    await db.batch(stmts)
  }
}

/** Creates a session for the device (replacing that device's old one) and returns its token and Set-Cookie value. */
export async function createSession(
  db: Db,
  env: Pick<Env, 'ENVIRONMENT'>,
  userId: string,
  deviceId: string,
  label: string | null,
  now: number,
): Promise<{ token: string; cookie: string }> {
  const token = randomToken()
  const hash = await sha256Hex(token)
  await batchWithActive(db, [
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND device = ?').bind(userId, deviceId),
    db
      .prepare('INSERT INTO sessions (token_hash, user_id, device, label, created, last_used, expires) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(hash, userId, deviceId, label, now, now, now + SESSION_TTL_MS),
  ], userId, now)
  return { token, cookie: sessionCookie(env, token) }
}

/**
 * Authenticates a request by its session cookie. Returns the session, or a 401 Response.
 * Expired sessions are rejected and deleted. Applies sliding renewal: the stored expiry and cookie are
 * renewed when the last renewal is 7+ days old, last_used is written at most once a day. A renewal cookie is
 * queued and attached to the response by the router (see withPendingCookie).
 */
export async function requireSession(request: Request, env: Env, db: Db, now: number): Promise<Session | Response> {
  const unauthorized = () => errorResponse('unauthorized')
  const token = readSessionToken(request)
  if (!token) return unauthorized()
  const hash = await sha256Hex(token)
  const row = await db
    .prepare('SELECT user_id, device, last_used, expires FROM sessions WHERE token_hash = ?')
    .bind(hash)
    .first<{ user_id: string; device: string | null; last_used: number; expires: number }>()
  if (!row) return unauthorized()
  if (row.expires <= now) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run()
    return unauthorized()
  }
  const lastRenewed = row.expires - SESSION_TTL_MS
  if (now - lastRenewed >= REFRESH_AFTER_MS) {
    await batchWithActive(db, [db.prepare('UPDATE sessions SET expires = ?, last_used = ? WHERE token_hash = ?').bind(now + SESSION_TTL_MS, now, hash)], row.user_id, now)
    pendingCookies.set(request, sessionCookie(env, token))
  } else if (now - row.last_used >= TOUCH_AFTER_MS) {
    await batchWithActive(db, [db.prepare('UPDATE sessions SET last_used = ? WHERE token_hash = ?').bind(now, hash)], row.user_id, now)
  }
  return { userId: row.user_id, sessionId: hash, deviceId: row.device }
}

export const isResponse = (x: Session | Response): x is Response => x instanceof Response
