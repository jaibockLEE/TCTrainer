// Client for user feedback: POST /api/feedback (anyone) and the owner's inbox under /api/admin/feedback (super admin only).
// Same conventions as admins.ts / leaderboard.ts: same-origin cookie (so a signed-in learner's account is attached by the
// server, never by us), the X-TCT header on every non-GET, a timeout, and results that never throw.
// Only the category, the cleaned message, the build id and the interface language are sent: no other device details.
import { tr } from './i18n'
import {
  CSRF_HEADER, CSRF_HEADER_VALUE, checkFeedbackMessage, cleanFeedback, feedbackLength, FEEDBACK_MAX_CHARS, FEEDBACK_MIN_CHARS,
  isFeedbackCategory, validAppVersion, validLang, type FeedbackCategory,
} from '@shared'

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  bug: tr("Something isn't working", '有東西不能用'),
  idea: tr('An idea', '一個點子'),
  content: tr('Lesson content', '課程內容'),
  other: tr('Other', '其他'),
}

export type FeedbackFailure = 'offline' | 'rate_limited' | 'unavailable' | 'invalid' | 'other'
export type FeedbackResult = { ok: true } | { ok: false; kind: FeedbackFailure }

export function feedbackFailureCopy(kind: FeedbackFailure): string {
  switch (kind) {
    case 'offline': return tr("You're offline. Check your connection and try again.", '你現在離線。請檢查網路連線，再試一次。')
    case 'rate_limited': return tr("You've sent a lot of feedback today. Please try again tomorrow.", '你今天已經送出很多意見了，請明天再試。')
    case 'unavailable': return tr("Feedback isn't available right now. Please try again later.", '現在無法送出意見，請稍後再試。')
    case 'invalid': return tr(`Please write between ${FEEDBACK_MIN_CHARS} and ${FEEDBACK_MAX_CHARS} characters.`, `請寫 ${FEEDBACK_MIN_CHARS} 到 ${FEEDBACK_MAX_CHARS} 個字。`)
    default: return tr("Something went wrong and your feedback wasn't sent. Please try again.", '發生問題，意見沒有送出。請再試一次。')
  }
}

export function mapFeedbackStatus(status: number): FeedbackFailure {
  if (status === 429) return 'rate_limited'
  if (status === 503 || status === 404) return 'unavailable'
  if (status === 400 || status === 413) return 'invalid'
  return 'other'
}

/** What the live counter and the Send button need: the length the server will measure, and whether it is in range. */
export function draftState(text: string): { length: number; tooShort: boolean; tooLong: boolean; ready: boolean } {
  const length = feedbackLength(cleanFeedback(text))
  const tooShort = length < FEEDBACK_MIN_CHARS
  const tooLong = length > FEEDBACK_MAX_CHARS
  return { length, tooShort, tooLong, ready: !tooShort && !tooLong }
}

/** The app's build id (shown in About), when it is a valid version string. */
export function currentAppVersion(): string | undefined {
  const id = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : ''
  return validAppVersion(id) ? id : undefined
}

/** The interface language, when it is a plain language tag. */
export function currentLang(): string | undefined {
  const l = typeof navigator !== 'undefined' ? navigator.language : ''
  return validLang(l) ? l : undefined
}

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

export async function sendFeedback(input: { category: FeedbackCategory; message: string; appVersion?: string; lang?: string; website?: string }): Promise<FeedbackResult> {
  if (!isFeedbackCategory(input.category)) return { ok: false, kind: 'invalid' }
  const m = checkFeedbackMessage(input.message)
  if (!m.ok) return { ok: false, kind: 'invalid' }
  if (isOffline()) return { ok: false, kind: 'offline' }
  const body: Record<string, string> = { category: input.category, message: m.message }
  if (input.appVersion && validAppVersion(input.appVersion)) body.appVersion = input.appVersion
  if (input.lang && validLang(input.lang)) body.lang = input.lang
  if (input.website) body.website = input.website.slice(0, 200)
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: ctl.signal,
      body: JSON.stringify(body),
    })
    return res.ok ? { ok: true } : { ok: false, kind: mapFeedbackStatus(res.status) }
  } catch {
    return { ok: false, kind: isOffline() ? 'offline' : 'other' }
  } finally {
    clearTimeout(timer)
  }
}

// ---- The owner's inbox ----

export interface FeedbackItem {
  id: string
  created: number
  category: FeedbackCategory
  message: string
  signedIn: boolean
  userAgent: string
  appVersion: string
  lang: string
  read: boolean
}
export interface FeedbackPage { items: FeedbackItem[]; page: number; pageSize: number; total: number; unread: number }
export type InboxFailure = 'network' | 'forbidden' | 'unauthorised' | 'unavailable' | 'not_found' | 'other'
export type InboxResult<T> = { ok: true; data: T } | { ok: false; kind: InboxFailure }

export function inboxFailureCopy(kind: InboxFailure): string {
  switch (kind) {
    case 'network': return "Couldn't reach the server. Check your connection and try again."
    case 'forbidden': return 'Only the owner can read feedback.'
    case 'unauthorised': return 'Your session ended. Sign in again.'
    case 'unavailable': return "Feedback isn't available right now."
    case 'not_found': return 'That feedback is no longer there.'
    default: return 'Something went wrong. Please try again.'
  }
}

const mapInbox = (s: number): InboxFailure => (s === 401 ? 'unauthorised' : s === 403 ? 'forbidden' : s === 503 ? 'unavailable' : s === 404 ? 'not_found' : 'other')
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

function asItem(v: unknown): FeedbackItem | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.message !== 'string') return null
  return {
    id: v.id, created: Number(v.created) || 0, category: isFeedbackCategory(v.category) ? v.category : 'other', message: v.message,
    signedIn: v.signedIn === true, userAgent: String(v.userAgent ?? ''), appVersion: String(v.appVersion ?? ''), lang: String(v.lang ?? ''), read: v.read === true,
  }
}

export function asFeedbackPage(d: unknown): FeedbackPage | null {
  if (!isObj(d) || !Array.isArray(d.items)) return null
  return {
    items: d.items.map(asItem).filter((i): i is FeedbackItem => i !== null),
    page: Number(d.page) || 1, pageSize: Number(d.pageSize) || 50, total: Number(d.total) || 0, unread: Number(d.unread) || 0,
  }
}

async function inbox(method: string, path: string, body?: unknown): Promise<InboxResult<unknown>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const headers: Record<string, string> = {}
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(path, { method, headers, credentials: 'same-origin', cache: 'no-store', signal: ctl.signal, body: body === undefined ? undefined : JSON.stringify(body) })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty body */ }
    return res.ok ? { ok: true, data } : { ok: false, kind: mapInbox(res.status) }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

export async function listFeedback(page: number, unreadOnly: boolean): Promise<InboxResult<FeedbackPage>> {
  const q = new URLSearchParams({ page: String(page) })
  if (unreadOnly) q.set('filter', 'unread')
  const res = await inbox('GET', `/api/admin/feedback?${q}`)
  if (!res.ok) return res
  const data = asFeedbackPage(res.data)
  return data ? { ok: true, data } : { ok: false, kind: 'other' }
}
export const markFeedbackRead = (id: string, read: boolean) => inbox('POST', `/api/admin/feedback/${encodeURIComponent(id)}/read`, { read })
export const deleteFeedback = (id: string) => inbox('DELETE', `/api/admin/feedback/${encodeURIComponent(id)}`)
