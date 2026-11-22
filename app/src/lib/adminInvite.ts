// One-time admin invite links: `<SITE_URL>/#admin-invite=<TOKEN>` (worker/routes/adminInvites.ts). Like group links
// (lib/invite.ts) the token lives in the URL fragment, which browsers never send to the server. It is read once on load,
// removed from the address bar straight away, and kept in sessionStorage (then memory) only until it is accepted, refused
// or dismissed, so it survives signing in within this tab. Nothing here logs the token.
// Also the small client for the owner's invite list and for redeeming (same conventions as lib/admins.ts).
import { useSyncExternalStore } from 'react'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared'

export const ADMIN_INVITE_KEY = 'tctrainer.adminInvite'
export const ADMIN_INVITE_PARAM = 'admin-invite'
/** A pending admin invite is forgotten after a day (the link itself works for 7 days and can be opened again). */
export const ADMIN_INVITE_MAX_AGE_MS = 86_400_000
/** The Worker's tokens: 32 random bytes as base64url (43 characters). */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export const validAdminToken = (raw: unknown): string | null => (typeof raw === 'string' && TOKEN_RE.test(raw) ? raw : null)

export type HashAdminInvite = { kind: 'none' } | { kind: 'garbage'; rest: string } | { kind: 'token'; token: string; rest: string }

/**
 * Reads `#admin-invite=TOKEN` (alone or among other `&` parameters). `rest` is the fragment without it (other
 * parameters, such as `join=`, are left for their own readers).
 */
export function parseAdminInviteHash(hash: string): HashAdminInvite {
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  if (!body) return { kind: 'none' }
  let value: string | null = null
  const keep: string[] = []
  for (const part of body.split('&')) {
    const eq = part.indexOf('=')
    if (eq >= 0 && part.slice(0, eq) === ADMIN_INVITE_PARAM) {
      try { value = decodeURIComponent(part.slice(eq + 1)) } catch { value = '' }
    } else if (part) keep.push(part)
  }
  if (value === null) return { kind: 'none' }
  const rest = keep.join('&')
  const token = validAdminToken(value)
  return token ? { kind: 'token', token, rest } : { kind: 'garbage', rest }
}

// ---- storage (sessionStorage, then memory: every access may throw) ----------------------------------------------

interface Stored { token: string; at: number }
let memory: Stored | null = null
const listeners = new Set<() => void>()
let snapshot: string | null | undefined

function parseStored(raw: string | null, now: number): Stored | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Partial<Stored> | null
    const token = validAdminToken(o?.token)
    if (!token || typeof o?.at !== 'number' || now - o.at > ADMIN_INVITE_MAX_AGE_MS || o.at > now + 60_000) return null
    return { token, at: o.at }
  } catch { return null }
}

/** The token waiting to be accepted, or null. */
export function readPendingAdminInvite(now = Date.now()): string | null {
  try { const s = parseStored(sessionStorage.getItem(ADMIN_INVITE_KEY), now); if (s) return s.token } catch { /* storage unavailable */ }
  return parseStored(memory ? JSON.stringify(memory) : null, now)?.token ?? null
}

const notify = (token: string | null) => { snapshot = token; for (const l of listeners) l() }

export function savePendingAdminInvite(token: string, now = Date.now()): void {
  const t = validAdminToken(token)
  if (!t) return
  memory = { token: t, at: now }
  try { sessionStorage.setItem(ADMIN_INVITE_KEY, JSON.stringify(memory)) } catch { /* memory only */ }
  notify(t)
}

/** After accepting, "Not now", or a link that did not work. */
export function clearPendingAdminInvite(): void {
  memory = null
  try { sessionStorage.removeItem(ADMIN_INVITE_KEY) } catch { /* ignore */ }
  notify(null)
}

/** Looks at the address bar: a fragment with `admin-invite=` loses it at once (valid or not); a valid token is kept. */
export function captureAdminInvite(loc: Location = window.location, hist: History = window.history, now = Date.now()): HashAdminInvite {
  const found = parseAdminInviteHash(loc.hash)
  if (found.kind === 'none') return found
  try { hist.replaceState(hist.state, '', loc.pathname + loc.search + (found.rest ? '#' + found.rest : '')) } catch { /* ignore */ }
  if (found.kind === 'token') savePendingAdminInvite(found.token, now)
  return found
}

/** Call once at startup (main.tsx), before the app renders and before the group invite reader. */
export function startAdminInvites(): void {
  captureAdminInvite()
  window.addEventListener('hashchange', () => { captureAdminInvite() })
}

const getSnapshot = (): string | null => {
  if (snapshot === undefined) snapshot = readPendingAdminInvite()
  return snapshot
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** The pending admin invite token, or null. */
export function usePendingAdminInvite(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

export function resetAdminInviteForTests(): void {
  memory = null
  snapshot = undefined
  listeners.clear()
}

// ---- server ---------------------------------------------------------------------------------------------------

export type InviteStatus = 'unused' | 'used' | 'expired' | 'revoked'
export interface AdminInvite {
  id: string
  created: number
  expires: number
  status: InviteStatus
  usedAt: number | null
  usedBy: { email: string; nickname: string } | null
}
export type InviteFailure = 'network' | 'forbidden' | 'unauthorised' | 'bad_invite' | 'rate' | 'full' | 'unavailable' | 'not_found' | 'used' | 'other'
export type InviteResult<T> = { ok: true; data: T } | { ok: false; kind: InviteFailure }

export function mapInviteFailure(status: number, path: string): InviteFailure {
  if (status === 401) return 'unauthorised'
  if (status === 403) return 'forbidden'
  if (status === 400) return 'bad_invite'
  if (status === 404) return 'not_found'
  // 409: revoking an invite that was used; creating (too many waiting) or redeeming (too many admins): full.
  if (status === 409) return /\/api\/super\/admin-invites\/[^/]+$/.test(path) ? 'used' : 'full'
  if (status === 429) return 'rate'
  if (status === 503) return 'unavailable'
  return 'other'
}

async function call<T>(method: string, path: string, body?: unknown): Promise<InviteResult<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const headers: Record<string, string> = {}
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(path, { method, headers, credentials: 'same-origin', signal: ctl.signal, body: body === undefined ? undefined : JSON.stringify(body) })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty body */ }
    return res.ok ? { ok: true, data: data as T } : { ok: false, kind: mapInviteFailure(res.status, path) }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

const STATUSES: InviteStatus[] = ['unused', 'used', 'expired', 'revoked']
const toInvite = (x: Partial<AdminInvite> | null): AdminInvite | null => {
  if (!x || typeof x.id !== 'string') return null
  const u = x.usedBy
  return {
    id: x.id,
    created: Number(x.created) || 0,
    expires: Number(x.expires) || 0,
    status: STATUSES.includes(x.status as InviteStatus) ? (x.status as InviteStatus) : 'expired',
    usedAt: typeof x.usedAt === 'number' ? x.usedAt : null,
    usedBy: u && typeof u.email === 'string' ? { email: u.email, nickname: String(u.nickname ?? '') } : null,
  }
}

export async function listAdminInvites(): Promise<InviteResult<AdminInvite[]>> {
  const res = await call<{ invites?: unknown[] }>('GET', '/api/super/admin-invites')
  if (!res.ok) return res
  const list = Array.isArray(res.data?.invites) ? res.data.invites : []
  return { ok: true, data: list.map((x) => toInvite(x as Partial<AdminInvite>)).filter((x): x is AdminInvite => x !== null) }
}

/** A new invite. The link is shown once: the server keeps only a hash of it. */
export async function createAdminInvite(): Promise<InviteResult<{ invite: AdminInvite; link: string }>> {
  const res = await call<{ invite?: Partial<AdminInvite>; link?: string }>('POST', '/api/super/admin-invites')
  if (!res.ok) return res
  const invite = toInvite(res.data?.invite ?? null)
  const link = typeof res.data?.link === 'string' ? res.data.link : ''
  if (!invite || parseAdminInviteHash(link.slice(Math.max(0, link.indexOf('#')))).kind !== 'token') return { ok: false, kind: 'other' }
  return { ok: true, data: { invite, link } }
}

export const revokeAdminInvite = (id: string) => call<{ ok: true }>('DELETE', `/api/super/admin-invites/${encodeURIComponent(id)}`)

export async function redeemAdminInvite(token: string): Promise<InviteResult<{ status: 'granted' | 'already' }>> {
  const res = await call<{ status?: string }>('POST', '/api/admin-invites/redeem', { token })
  if (!res.ok) return res
  return { ok: true, data: { status: res.data?.status === 'already' ? 'already' : 'granted' } }
}
