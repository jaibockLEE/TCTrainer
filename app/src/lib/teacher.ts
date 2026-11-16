// Teacher access: the client for /api/teacher/request (a signed-in person asks) and /api/admin/teacher-requests (the owner decides),
// plus the small "open the For teachers page" hand-off from the intro. Same conventions as admins.ts and leaderboard.ts:
// same-origin cookie, X-TCT header on writes, a timeout, and a result that never throws.
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared'
import { TEACHER_ACCESS } from './labels'
import { dateLocale } from './l10n/friends'

export type RequestStatus = 'none' | 'pending' | 'declined' | 'approved'
export interface MyRequest { status: RequestStatus; created?: number; note?: string }
export interface TeacherRequest { id: string; email: string; nickname: string; note: string; created: number }

export type TeacherFailure = 'network' | 'unauthorised' | 'forbidden' | 'bad_request' | 'rate' | 'not_found' | 'conflict' | 'other'
export type TeacherResult<T> = { ok: true; data: T } | { ok: false; kind: TeacherFailure }

/** Longest note the server accepts (characters). */
export const MAX_NOTE = 300

export function mapTeacherFailure(status: number): TeacherFailure {
  if (status === 401) return 'unauthorised'
  if (status === 403) return 'forbidden'
  if (status === 400) return 'bad_request'
  if (status === 404) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 429) return 'rate'
  return 'other'
}

/** Calm text for a failure of asking (the person's side). */
export function askFailureCopy(kind: TeacherFailure): string {
  switch (kind) {
    case 'network': return TEACHER_ACCESS.network
    case 'bad_request': return TEACHER_ACCESS.noteBad
    case 'rate': return TEACHER_ACCESS.rate
    default: return TEACHER_ACCESS.failed
  }
}

/** Calm text for a failure of listing or deciding (the owner's side). */
export function decideFailureCopy(kind: TeacherFailure): string {
  switch (kind) {
    case 'network': return TEACHER_ACCESS.network
    case 'conflict': return TEACHER_ACCESS.adminsFull
    case 'not_found': return TEACHER_ACCESS.alreadyDecided
    default: return TEACHER_ACCESS.actionFailed
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<TeacherResult<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const headers: Record<string, string> = {}
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(path, { method, headers, credentials: 'same-origin', signal: ctl.signal, body: body === undefined ? undefined : JSON.stringify(body) })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty body */ }
    return res.ok ? { ok: true, data: data as T } : { ok: false, kind: mapTeacherFailure(res.status) }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

const STATUSES: readonly RequestStatus[] = ['none', 'pending', 'declined', 'approved']

export function asMyRequest(d: unknown): MyRequest | null {
  if (!d || typeof d !== 'object') return null
  const o = d as Record<string, unknown>
  if (!STATUSES.includes(o.status as RequestStatus)) return null
  return { status: o.status as RequestStatus, created: typeof o.created === 'number' ? o.created : undefined, note: typeof o.note === 'string' ? o.note : undefined }
}

export function asRequestList(d: unknown): TeacherRequest[] | null {
  const list = (d as { requests?: unknown } | null)?.requests
  if (!Array.isArray(list)) return null
  return list
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as Record<string, unknown>).id === 'string' && typeof (r as Record<string, unknown>).email === 'string')
    .map((r) => ({ id: String(r.id), email: String(r.email), nickname: typeof r.nickname === 'string' ? r.nickname : '', note: typeof r.note === 'string' ? r.note : '', created: Number(r.created) || 0 }))
}

export async function getMyRequest(): Promise<TeacherResult<MyRequest>> {
  const res = await call<unknown>('GET', '/api/teacher/request')
  if (!res.ok) return res
  const mine = asMyRequest(res.data)
  return mine ? { ok: true, data: mine } : { ok: false, kind: 'other' }
}

export async function sendRequest(note: string): Promise<TeacherResult<MyRequest>> {
  const trimmed = note.trim()
  const res = await call<unknown>('POST', '/api/teacher/request', trimmed ? { note: trimmed } : {})
  if (!res.ok) return res
  const mine = asMyRequest(res.data)
  return mine ? { ok: true, data: mine } : { ok: false, kind: 'other' }
}

/** Owner only. */
export async function listTeacherRequests(): Promise<TeacherResult<TeacherRequest[]>> {
  const res = await call<unknown>('GET', '/api/admin/teacher-requests')
  if (!res.ok) return res
  const list = asRequestList(res.data)
  return list ? { ok: true, data: list } : { ok: false, kind: 'other' }
}

/** Owner only. Idempotent on the server. */
export const approveRequest = (id: string) => call<{ ok: true }>('POST', `/api/admin/teacher-requests/${encodeURIComponent(id)}/approve`)
export const declineRequest = (id: string) => call<{ ok: true }>('POST', `/api/admin/teacher-requests/${encodeURIComponent(id)}/decline`)

/** Which of the card's states to show. 'hidden' = say nothing (still loading, or the server cannot answer). */
export type CardState = 'hidden' | 'none' | 'pending' | 'declined' | 'approved'
export function cardState(canCreateGroups: boolean, mine: MyRequest | null): CardState {
  // An admin sees the teacher view instead of this card, whatever the request says.
  if (canCreateGroups) return 'hidden'
  if (!mine) return 'hidden'
  return mine.status
}

/** "3 Nov 2026" in the reader's language; empty for a missing date. */
export function formatWhen(ms: number): string {
  if (!ms) return ''
  try { return new Date(ms).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }) } catch { return '' }
}

// ---- the intro's "Teaching a class?" link opens the For teachers page once the app shows ---------------------------------
const WANT_KEY = 'tctrainer.openTeachers'
export function requestTeachersPage(): void { try { sessionStorage.setItem(WANT_KEY, '1') } catch { /* ignore */ } }
export function takeTeachersRequest(): boolean {
  try { const v = sessionStorage.getItem(WANT_KEY) === '1'; sessionStorage.removeItem(WANT_KEY); return v } catch { return false }
}
