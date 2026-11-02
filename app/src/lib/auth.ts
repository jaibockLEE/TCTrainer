// Optional-account client: feature config, device id, a small typed API client for /api/auth/* and /api/account/*,
// and an external store behind useAuth(). The session is an HttpOnly cookie (never readable here), so this module
// stores NO token. The only thing kept in localStorage is a tiny marker ("signed in as a***@x.com since ...") so that
// after a reload a 401 shows the "Sign in again" banner instead of silently looking signed out. Local study data
// (IndexedDB) is never touched by signing in or out.
import { useEffect, useSyncExternalStore } from 'react'
import { CSRF_HEADER, CSRF_HEADER_VALUE, type ConfigResponse } from '@shared'
import { stopSync } from './sync'

// The sync status store and its chip text live with the engine; re-exported so the account UI imports one module.
export { useSyncStatus, describeStatus } from './sync'
export type { SyncStatus } from './sync'

// ---- types --------------------------------------------------------------------------------------

/** Why a call failed. 'rate' = 429, 'unavailable' = 503 (sign-in switched off or misconfigured). */
export type ApiFailure = 'network' | 'rate' | 'unavailable' | 'bad_code' | 'age_required' | 'unauthorised' | 'other'
export type ApiResult<T> = { ok: true; data: T } | { ok: false; kind: ApiFailure }

export interface Device { id: string; label: string; lastUsed: number; current: boolean }
export type Role = 'user' | 'admin' | 'super'
export interface Me { /** The server's user id (opaque). Missing on servers that predate it. */ id?: string; email: string; createdAt: number; devices: Device[]; role?: Role }
export type AuthStatus = 'loading' | 'signed-out' | 'signed-in' | 'expired'
export interface AuthState {
  config: ConfigResponse
  status: AuthStatus
  /** Masked (a***@x.com); the full address is never kept after sign-in. */
  email?: string
  /** The server's user id, kept in memory only (the sync engine keeps its own copy in syncState). */
  userId?: string
  devices?: Device[]
  /** The server's answer about this account: only the owner sees the Admins section. Missing on older servers. */
  role?: Role
  /** True while a store action (sign out, revoke, delete, refresh) is running. */
  busy: boolean
  /** Failure of the last store action, cleared when the next one starts. */
  error: ApiFailure | null
}
export interface AuthMarker { signedIn: true; emailMasked: string; since: number }

export const CONFIG_OFF: ConfigResponse = { accounts: false, leaderboard: false }
export const MARKER_KEY = 'tctrainer.auth'
export const DEVICE_KEY = 'tctrainer.deviceId'
const CONFIG_TIMEOUT_MS = 4000
const API_TIMEOUT_MS = 15000
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/

// ---- safe storage -------------------------------------------------------------------------------

const memory = new Map<string, string>()
function storeGet(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return memory.get(key) ?? null }
}
function storeSet(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private mode or quota: keep in memory for this session */ }
  memory.set(key, value)
}
function storeRemove(key: string) {
  try { localStorage.removeItem(key) } catch { /* ignore */ }
  memory.delete(key)
}

// ---- config -------------------------------------------------------------------------------------

let configPromise: Promise<ConfigResponse> | null = null

export const CONFIG_KEY = 'tctrainer.config'
export const CONFIG_CACHE_MAX_AGE_MS = 30 * 86_400_000

/** The last config the server really answered, if it is younger than 30 days. Used only when the server cannot be reached. */
export function readCachedConfig(now = Date.now()): ConfigResponse | null {
  try {
    const raw = storeGet(CONFIG_KEY)
    if (!raw) return null
    const c = JSON.parse(raw) as { accounts?: unknown; leaderboard?: unknown; at?: unknown } | null
    if (c && typeof c.at === 'number' && now - c.at >= 0 && now - c.at < CONFIG_CACHE_MAX_AGE_MS) {
      return { accounts: c.accounts === true, leaderboard: c.leaderboard === true }
    }
  } catch { /* corrupt cache: ignore */ }
  return null
}

/**
 * Which optional features the server has switched on. Cached for the session. Never throws.
 * An answer from the server (200, or a 4xx such as 404) is authoritative and replaces the stored copy. When the server
 * cannot be reached (offline, timeout, 5xx, unreadable body) the last real answer is used if it is under 30 days old,
 * so a cold start without a connection keeps the Account section and the Friends tab; with no usable copy: off.
 */
export function fetchConfig(): Promise<ConfigResponse> {
  configPromise ??= (async () => {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), CONFIG_TIMEOUT_MS)
    const remember = (c: ConfigResponse) => { storeSet(CONFIG_KEY, JSON.stringify({ ...c, at: Date.now() })); return c }
    try {
      const res = await fetch('/api/config', { credentials: 'same-origin', signal: ctl.signal })
      if (res.status >= 400 && res.status < 500) return remember(CONFIG_OFF)
      if (!res.ok) return readCachedConfig() ?? CONFIG_OFF
      const j: unknown = await res.json()
      const o = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>
      return remember({ accounts: o.accounts === true, leaderboard: o.leaderboard === true })
    } catch {
      return readCachedConfig() ?? CONFIG_OFF
    } finally {
      clearTimeout(timer)
    }
  })()
  return configPromise
}

// ---- device id and label ------------------------------------------------------------------------

function randomId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A random id that names this browser to the server (for the device list). Generated once, then kept. */
export function getDeviceId(): string {
  const saved = storeGet(DEVICE_KEY)
  if (saved && DEVICE_ID.test(saved)) return saved
  const id = randomId()
  storeSet(DEVICE_KEY, id)
  return id
}

/** A friendly device name for the list, e.g. "iPhone, Safari". Contains nothing identifying. */
export function deviceLabel(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Device'
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS|HeadlessChrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : ''
  return browser ? `${os}, ${browser}` : os
}

// ---- marker -------------------------------------------------------------------------------------

export function readMarker(): AuthMarker | null {
  try {
    const raw = storeGet(MARKER_KEY)
    if (!raw) return null
    const m = JSON.parse(raw) as Partial<AuthMarker> | null
    if (m && m.signedIn === true && typeof m.emailMasked === 'string' && typeof m.since === 'number') {
      return { signedIn: true, emailMasked: m.emailMasked, since: m.since }
    }
  } catch { /* corrupt marker: treat as none */ }
  return null
}
export const writeMarker = (emailMasked: string, since = Date.now()) =>
  storeSet(MARKER_KEY, JSON.stringify({ signedIn: true, emailMasked, since } satisfies AuthMarker))
export const clearMarker = () => storeRemove(MARKER_KEY)

/** a***@gmail.com: first letter of the local part, the rest hidden (same shape the server returns from /me). */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}***@${domain}`
}

/**
 * What to show once /api/account/me has answered (or failed). A 401 with a marker means the session ended
 * on its own, so say so; a 401 without one is just "not signed in". Offline with a marker keeps the learner
 * looking signed in (their data is on the device either way).
 */
export function statusFromMe(marker: AuthMarker | null, res: ApiResult<Me>): { status: AuthStatus; email?: string; userId?: string; devices?: Device[]; role?: Role } {
  if (res.ok) return { status: 'signed-in', email: res.data.email, userId: res.data.id, devices: res.data.devices, role: res.data.role }
  if (res.kind === 'unauthorised') return marker ? { status: 'expired', email: marker.emailMasked } : { status: 'signed-out' }
  if (marker && (res.kind === 'network' || res.kind === 'rate' || res.kind === 'unavailable' || res.kind === 'other')) return { status: 'signed-in', email: marker.emailMasked }
  return { status: 'signed-out' }
}

// ---- API client ---------------------------------------------------------------------------------

/** Maps an HTTP response to a failure kind. Exported for tests. */
export function mapFailure(status: number, body: unknown): ApiFailure {
  const code = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  if (code === 'bad_code') return 'bad_code'
  if (code === 'age_required') return 'age_required'
  if (status === 401) return 'unauthorised'
  if (status === 429) return 'rate'
  if (status === 503) return 'unavailable'
  return 'other'
}

async function api<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), API_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = {}
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(path, {
      method, headers, credentials: 'same-origin', signal: ctl.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty or non-JSON body */ }
    if (!res.ok) return { ok: false, kind: mapFailure(res.status, data) }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

/** Asks the server to email a sign-in code. Always "ok" for any address (it never says whether an account exists). */
export const requestCode = (email: string, confirm13 = false) =>
  api<{ ok: true }>('POST', '/api/auth/start', confirm13 ? { email, confirm13: true } : { email })

export interface VerifyData { ok: true; user: { id: string; email: string }; isNew: boolean }
/** Checks the code. On success the cookie is set by the server and the store becomes signed-in. */
export async function verifyCode(email: string, code: string, confirm13 = false): Promise<ApiResult<VerifyData>> {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const body = { email, code, deviceId: getDeviceId(), label: deviceLabel(ua), ...(confirm13 ? { confirm13: true } : {}) }
  const res = await api<VerifyData>('POST', '/api/auth/verify', body)
  if (res.ok) {
    const masked = maskEmail(res.data.user.email)
    writeMarker(masked)
    setState({ status: 'signed-in', email: masked, userId: res.data.user.id, devices: undefined, error: null })
    void refresh()
  }
  return res
}

export async function getMe(): Promise<ApiResult<Me>> {
  const res = await api<Me>('GET', '/api/account/me')
  if (!res.ok) return res
  const d = res.data as Partial<Me> | null
  if (!d || typeof d.email !== 'string') return { ok: false, kind: 'other' }
  return { ok: true, data: { id: typeof d.id === 'string' ? d.id : undefined, email: d.email, createdAt: Number(d.createdAt) || 0, devices: Array.isArray(d.devices) ? d.devices : [], role: d.role === 'super' || d.role === 'admin' || d.role === 'user' ? d.role : undefined } }
}

export function startDelete() {
  return guard(api<{ ok: true }>('POST', '/api/account/delete/start'))
}
export async function confirmDelete(code: string) {
  const res = await guard(api<{ ok: true }>('DELETE', '/api/account', { code }))
  if (res.ok) endSession()
  return res
}

/** An authed call that came back 401 means the session ended: show the banner. */
async function guard<T>(p: Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const res = await p
  if (!res.ok && res.kind === 'unauthorised' && state.status === 'signed-in') { stopSync(); setState({ status: 'expired' }) }
  return res
}

// ---- store --------------------------------------------------------------------------------------

let state: AuthState = { config: CONFIG_OFF, status: 'loading', busy: false, error: null }
const listeners = new Set<() => void>()
function setState(patch: Partial<AuthState>) {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}
export const getAuthState = () => state
export function subscribeAuth(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }
/** For the sync engine: true when the server accepted this browser's session at last check. */
export const isSignedIn = () => state.status === 'signed-in'

/** Back to "signed out" without touching any study data. */
function endSession() {
  stopSync()
  clearMarker()
  setState({ status: 'signed-out', email: undefined, userId: undefined, devices: undefined, role: undefined, error: null })
}

/** Called by other modules (the sync engine) when any call comes back 401. */
export function markExpired() {
  if (state.status === 'signed-in') { stopSync(); setState({ status: 'expired' }) }
}
/** "Dismiss" on the expired banner: forget the marker and look signed out. */
export function dismissExpired() { endSession() }

let started: Promise<void> | null = null
/** Loads the config and, when accounts are on, the session. Runs once; safe to call from many components. */
export function initAuth(): Promise<void> {
  started ??= (async () => {
    const config = await fetchConfig()
    if (!config.accounts) { setState({ config, status: 'signed-out' }); return }
    setState({ config })
    const res = await getMe()
    setState({ ...statusFromMe(readMarker(), res), error: null })
    if (res.ok) writeMarker(res.data.email, readMarker()?.since)
    else if (res.kind === 'unauthorised' && !readMarker()) clearMarker()
  })()
  return started
}

/** Re-reads /me (device list, expiry). */
export async function refresh(): Promise<void> {
  const res = await getMe()
  if (res.ok || state.status !== 'loading') setState({ ...statusFromMe(readMarker(), res), error: null })
}

async function action<T>(run: () => Promise<ApiResult<T>>, onOk: () => void | Promise<void>): Promise<ApiResult<T>> {
  setState({ busy: true, error: null })
  const res = await guard(run())
  if (res.ok) await onOk()
  setState({ busy: false, error: res.ok ? null : res.kind === 'unauthorised' ? null : res.kind })
  return res
}

/** Ends this browser's session. If the server says there was none, that counts too. */
export async function signOut() {
  const res = await action(() => api<{ ok: true }>('POST', '/api/auth/logout'), endSession)
  if (!res.ok && res.kind === 'unauthorised') endSession()
  return res
}
export async function signOutAll() {
  const res = await action(() => api<{ ok: true }>('POST', '/api/auth/logout-all'), endSession)
  if (!res.ok && res.kind === 'unauthorised') endSession()
  return res
}
export async function revokeDevice(id: string) {
  const current = state.devices?.find((d) => d.id === id)?.current === true
  return action(
    () => api<{ ok: true }>('POST', `/api/account/devices/${encodeURIComponent(id)}/revoke`),
    () => (current ? endSession() : refresh()),
  )
}

/** Runs initAuth() on mount and returns the live state. */
export function useAuth(): AuthState {
  useEffect(() => { void initAuth() }, [])
  return useSyncExternalStore(subscribeAuth, getAuthState, getAuthState)
}

/** Test helper: forget cached config/state. */
export function resetAuthForTests() {
  configPromise = null
  started = null
  memory.clear()
  state = { config: CONFIG_OFF, status: 'loading', busy: false, error: null }
  listeners.clear()
}
