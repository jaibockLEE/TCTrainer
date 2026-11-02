// One-time sign-in codes: issuing (with rate limits), sending, and checking.
import { CODE_MAX_ATTEMPTS, CODE_TTL_MS, MAX_EMAIL_LENGTH } from '../../shared'
import type { Db } from '../db'
import { EmailConfigError, makeSender, type EmailMessage } from '../email'
import type { Env } from '../env'
import { hmacHex, randomCode, timingSafeEqual, AuthConfigError } from './crypto'
import { logEvent } from './clock'

export const EMAIL_PER_HOUR = 5
export const IP_PER_HOUR = 20
export const DEFAULT_DAILY_SEND_LIMIT = 80
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** The constant message for every failed verification. */
export const BAD_CODE_MESSAGE = 'That code did not work or has expired'

/** Trims, lowercases, caps the length and checks simple syntax. Returns null when it is not an email address. */
export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const e = raw.trim().toLowerCase()
  if (e.length < 3 || e.length > MAX_EMAIL_LENGTH) return null
  if (!/^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/.test(e)) return null
  const [local, domain] = e.split('@') as [string, string]
  if (local.length > 64 || domain.startsWith('.') || domain.includes('..')) return null
  return e
}

/** True when there is no allowlist, or the email is on it (ALLOWLIST_EMAILS, comma separated). */
export function allowlistAllows(env: Pick<Env, 'ALLOWLIST_EMAILS'>, email: string): boolean {
  const list = (env.ALLOWLIST_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return list.length === 0 || list.includes(email)
}

/** Bumps a counter in the rate table and returns the new count. */
export async function hit(db: Db, key: string, windowStart: number): Promise<number> {
  const row = await db
    .prepare('INSERT INTO rate (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count')
    .bind(key, windowStart)
    .first<{ count: number }>()
  return row?.count ?? 1
}

/** Gives one use back to a counter (a send that failed must not eat the learner's allowance). Never goes below 0. */
export async function refund(db: Db, key: string): Promise<void> {
  await db.prepare('UPDATE rate SET count = MAX(count - 1, 0) WHERE key = ?').bind(key).run()
}

/** Removes rate counters and expired codes/sessions that are long past. Cheap; run in ctx.waitUntil. */
export async function cleanup(db: Db, now: number): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM rate WHERE window_start < ?').bind(now - 2 * DAY_MS),
    db.prepare('DELETE FROM otp WHERE expires < ?').bind(now - DAY_MS),
    db.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
  ])
}

export interface IssueOptions {
  env: Env
  ctx: ExecutionContext
  db: Db
  now: number
  /** The otp table key and HMAC context: the email for sign-in, "del:<email>" for account deletion. */
  otpKey: string
  /** Where the code is sent (null = invalid address: same work, nothing sent). */
  email: string | null
  ip: string
  confirm13: boolean
  /** Builds the message (login or deletion). */
  message: (to: string, code: string) => EmailMessage
}

/**
 * Applies the limits and, when allowed, stores a fresh code (replacing any live one) and queues the email
 * in ctx.waitUntil. Returns the code ONLY for the caller to expose as X-Dev-Code in the dev environment;
 * returns null when nothing was sent. The caller answers identically either way.
 * Throws AuthConfigError when AUTH_SECRET is not usable.
 */
export async function issueAndSend(o: IssueOptions): Promise<string | null> {
  const { env, ctx, db, now } = o
  const hour = Math.floor(now / HOUR_MS)
  // Same amount of work for every outcome: both counters are always touched, a dummy HMAC stands in for invalid input.
  const ipKey = 'otp:ip:' + (await hmacHex(env, o.ip, 'ip')).slice(0, 24) + ':' + hour
  const ipCount = await hit(db, ipKey, hour * HOUR_MS)
  const emailId = (await hmacHex(env, o.email ?? '-invalid-', 'email')).slice(0, 24)
  const emailKey = 'otp:email:' + emailId + ':' + hour
  const emailCount = await hit(db, emailKey, hour * HOUR_MS)
  if (o.email === null) return null
  if (ipCount > IP_PER_HOUR || emailCount > EMAIL_PER_HOUR) return null
  if (!allowlistAllows(env, o.email)) return null

  const day = Math.floor(now / DAY_MS)
  const limit = Number.parseInt(env.DAILY_SEND_LIMIT ?? '', 10)
  const ceiling = Number.isFinite(limit) && limit >= 0 ? limit : DEFAULT_DAILY_SEND_LIMIT
  const dayKey = 'otp:day:' + day
  if ((await hit(db, dayKey, day * DAY_MS)) > ceiling) {
    ctx.waitUntil(logEvent('send-ceiling', 'reached'))
    return null
  }

  const code = randomCode()
  const codeHash = await hmacHex(env, code, o.otpKey)
  await db
    .prepare(
      'INSERT INTO otp (email, code_hash, expires, attempts, created, confirm13) VALUES (?, ?, ?, 0, ?, ?) ' +
        'ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires = excluded.expires, attempts = 0, created = excluded.created, confirm13 = excluded.confirm13',
    )
    .bind(o.otpKey, codeHash, now + CODE_TTL_MS, now, o.confirm13 ? 1 : 0)
    .run()

  const to = o.email
  // The email never left: hand back this request's share of every counter so a provider problem on our side
  // does not use up the learner's allowance for the hour.
  const refundAll = () => Promise.all([ipKey, emailKey, dayKey].map((k) => refund(db, k))).then(() => undefined, () => undefined)
  ctx.waitUntil(
    (async () => {
      try {
        const res = await makeSender(env).send(o.message(to, code))
        await logEvent('send', res.ok ? 'ok' : res.retryable ? 'failed-retryable' : 'failed')
        if (!res.ok) await refundAll()
      } catch (e) {
        await logEvent('send', e instanceof EmailConfigError ? 'email-config-error' : 'error')
        await refundAll()
      }
    })(),
  )
  return code
}

export type CodeCheck = { ok: false } | { ok: true; confirm13: boolean; codeHash: string }

/**
 * Checks a submitted code. Every call on a live code counts as an attempt; after CODE_MAX_ATTEMPTS the
 * code is burned. Does NOT consume a correct code: call spendCode afterwards.
 */
export async function checkCode(db: Db, env: Env, otpKey: string, code: string, now: number): Promise<CodeCheck> {
  const submitted = await hmacHex(env, code, otpKey)
  const row = await db
    .prepare('UPDATE otp SET attempts = attempts + 1 WHERE email = ? AND expires > ? AND attempts < ? RETURNING code_hash, attempts, confirm13')
    .bind(otpKey, now, CODE_MAX_ATTEMPTS)
    .first<{ code_hash: string; attempts: number; confirm13: number }>()
  if (!row) return { ok: false }
  if (timingSafeEqual(submitted, row.code_hash)) return { ok: true, confirm13: row.confirm13 === 1, codeHash: row.code_hash }
  if (row.attempts >= CODE_MAX_ATTEMPTS) await db.prepare('DELETE FROM otp WHERE email = ?').bind(otpKey).run()
  return { ok: false }
}

/** Single use: deletes the code row. True only for the one caller that actually removed it. */
export async function spendCode(db: Db, otpKey: string, codeHash: string): Promise<boolean> {
  return (await db.prepare('DELETE FROM otp WHERE email = ? AND code_hash = ?').bind(otpKey, codeHash).run()).changes === 1
}

export { AuthConfigError }
