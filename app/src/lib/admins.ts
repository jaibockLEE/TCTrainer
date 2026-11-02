// Owner-only client for /api/admin/admins: who may create Friends groups. Same conventions as leaderboard.ts
// (same-origin cookie, X-TCT header on non-GET, timeout, a result that never throws).
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared'

export interface AdminEntry { email: string; signedUp: boolean; since: number }
export interface AdminList { superAdmin: string; admins: AdminEntry[]; limit: number }
export type AdminFailure = 'network' | 'forbidden' | 'unauthorised' | 'bad_request' | 'full' | 'other'
export type AdminResult<T> = { ok: true; data: T } | { ok: false; kind: AdminFailure }

export function adminFailureCopy(kind: AdminFailure): string {
  switch (kind) {
    case 'network': return "Couldn't reach the server. Check your connection and try again."
    case 'forbidden': return 'Only the owner can change who is an admin.'
    case 'unauthorised': return 'Your session ended. Sign in again.'
    case 'bad_request': return 'That email address does not look right.'
    case 'full': return 'That is the most admins you can have.'
    default: return 'Something went wrong. Please try again.'
  }
}

export function mapAdminFailure(status: number): AdminFailure {
  if (status === 401) return 'unauthorised'
  if (status === 403) return 'forbidden'
  if (status === 400) return 'bad_request'
  if (status === 409) return 'full'
  return 'other'
}

async function call<T>(method: string, body?: unknown): Promise<AdminResult<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const headers: Record<string, string> = {}
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch('/api/admin/admins', { method, headers, credentials: 'same-origin', signal: ctl.signal, body: body === undefined ? undefined : JSON.stringify(body) })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty body */ }
    return res.ok ? { ok: true, data: data as T } : { ok: false, kind: mapAdminFailure(res.status) }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

export async function listAdmins(): Promise<AdminResult<AdminList>> {
  const res = await call<Partial<AdminList>>('GET')
  if (!res.ok) return res
  const d = res.data
  const admins = Array.isArray(d.admins)
    ? d.admins.filter((a): a is AdminEntry => !!a && typeof a.email === 'string').map((a) => ({ email: a.email, signedUp: a.signedUp === true, since: Number(a.since) || 0 }))
    : []
  return { ok: true, data: { superAdmin: String(d.superAdmin ?? ''), admins, limit: Number(d.limit) || 100 } }
}
export const addAdmin = (email: string) => call<{ ok: true; signedUp?: boolean }>('POST', { email })
export const removeAdmin = (email: string) => call<{ ok: true }>('DELETE', { email })
