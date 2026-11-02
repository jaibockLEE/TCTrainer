import type { AuthVerifyResponse } from '../../shared'
import { nowMs, logEvent } from '../auth/clock'
import { AuthConfigError } from '../auth/crypto'
import { BAD_CODE_MESSAGE, checkCode, cleanup, issueAndSend, normaliseEmail, spendCode } from '../auth/otp'
import { clearCookie, createSession, isResponse, readSessionToken, requireSession } from '../auth/session'
import { sha256Hex } from '../auth/crypto'
import { loginCodeEmail } from '../email/templates'
import { errorResponse, json } from '../http'
import type { RouteContext, RouteHandler } from './types'

const MAX_BODY = 4096
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY) return null
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export const clientIp = (request: Request) => request.headers.get('CF-Connecting-IP') || 'unknown'

/** Maps a missing/short AUTH_SECRET to a 503 (fail closed) and logs the deployment problem once per request. */
export async function failClosed(e: unknown, ctx: ExecutionContext): Promise<Response> {
  if (e instanceof AuthConfigError) {
    ctx.waitUntil(logEvent('config-error', 'auth-secret'))
    return errorResponse('unavailable', 'Sign-in is not available right now')
  }
  throw e
}

const badCode = () => errorResponse('bad_code', BAD_CODE_MESSAGE)

async function start({ request, env, ctx, db }: RouteContext): Promise<Response> {
  const body = await readJson(request)
  if (!body) return errorResponse('bad_request')
  const now = nowMs(env)
  const email = normaliseEmail(body.email)
  try {
    const code = await issueAndSend({
      env, ctx, db, now, email, otpKey: email ?? '', ip: clientIp(request),
      confirm13: body.confirm13 === true, message: loginCodeEmail,
    })
    ctx.waitUntil(cleanup(db, now).catch(() => {}))
    return json({ ok: true }, 200, env.ENVIRONMENT === 'dev' && code ? { 'X-Dev-Code': code } : undefined)
  } catch (e) {
    return failClosed(e, ctx)
  }
}

async function verify({ request, env, ctx, db }: RouteContext): Promise<Response> {
  const body = await readJson(request)
  if (!body) return errorResponse('bad_request')
  const now = nowMs(env)
  const email = normaliseEmail(body.email)
  const code = typeof body.code === 'string' ? body.code.trim() : ''
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId : ''
  if (!DEVICE_ID.test(deviceId)) return errorResponse('bad_request', 'A device id is required')
  const label = typeof body.label === 'string' ? body.label.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || null : null
  try {
    if (!email || !/^\d{6}$/.test(code)) {
      await checkCode(db, env, email ?? '', '000000', now) // same work, always fails (also validates AUTH_SECRET)
      return badCode()
    }
    const check = await checkCode(db, env, email, code, now)
    if (!check.ok) return badCode()
    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>()
    // The tick travels with /start, or (fallback) with this verify; it only counts together with a live, correct code.
    if (!existing && !check.confirm13 && body.confirm13 !== true) {
      // Valid code for a new account without the age tick: the code stays live; the app asks, then verifies the same code again.
      return errorResponse('age_required', 'Please confirm you are 13 or older to create an account')
    }
    if (!(await spendCode(db, email, check.codeHash))) return badCode()
    let userId = existing?.id
    if (!userId) {
      userId = crypto.randomUUID()
      await db.prepare('INSERT OR IGNORE INTO users (id, email, created, age_confirmed) VALUES (?, ?, ?, 1)').bind(userId, email, now).run()
      userId = (await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>())!.id
    }
    const { cookie } = await createSession(db, env, userId, deviceId, label, now)
    ctx.waitUntil(logEvent('sign-in', existing ? 'existing' : 'new', userId))
    const res: AuthVerifyResponse & { isNew: boolean } = { ok: true, user: { id: userId, email }, isNew: !existing }
    return json(res, 200, { 'Set-Cookie': cookie })
  } catch (e) {
    return failClosed(e, ctx)
  }
}

async function logout({ request, env, ctx, db }: RouteContext): Promise<Response> {
  const token = readSessionToken(request)
  if (token) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run()
    ctx.waitUntil(logEvent('logout', 'ok'))
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(env) })
}

async function logoutAll({ request, env, ctx, db }: RouteContext): Promise<Response> {
  const s = await requireSession(request, env, db, nowMs(env))
  if (isResponse(s)) return s
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(s.userId).run()
  ctx.waitUntil(logEvent('logout-all', 'ok', s.userId))
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(env) })
}

/** Handles /api/auth/*. */
export const authRoutes: RouteHandler = async (c) => {
  const { path, request } = c
  if (!path.startsWith('/api/auth/')) return null
  if (request.method !== 'POST') return null
  switch (path) {
    case '/api/auth/start': return start(c)
    case '/api/auth/verify': return verify(c)
    case '/api/auth/logout': return logout(c)
    case '/api/auth/logout-all': return logoutAll(c)
    default: return null
  }
}
