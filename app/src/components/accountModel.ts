// Pure logic behind AccountPanel (no React, no network), so it can be unit-tested.
import { CODE_MAX_ATTEMPTS, CODE_TTL_MS } from '@shared'
import type { ApiFailure } from '../lib/auth'
import { isZh, L, tr } from '../lib/i18n'
import { fmtDate } from '../lib/l10n/system'

export const RESEND_SECONDS = 30
export const CODE_LENGTH = 6

/** Constant, calm copy. Never says whether an address has an account. */
export const COPY = L({
  badCode: "That code didn't work or has expired.",
  wrongCode: "That code isn't right. Check the digits and try again.",
  expired: 'That code has expired. Send a new code to continue.',
  attempts: 'Too many wrong codes. Send a new code to try again.',
  age: 'Please tick the box to confirm you are 13 or older.',
  ageNeeded: 'Almost there. Please confirm you are 13 or older to create your account.',
  network: "Couldn't reach the server. Check your connection and try again.",
  rate: 'Too many tries. Please wait a little and try again.',
  unavailable: "Sign-in isn't available right now. Please try again later.",
  other: 'Something went wrong. Please try again.',
  email: 'Please enter a valid email address.',
  noEmail: 'No email yet? Check your spam folder. Codes can only be requested a few times an hour, so if you have asked several times, please wait up to an hour and try again.',
} as const, {
  badCode: '這個驗證碼無效或已過期。',
  wrongCode: '驗證碼不對。請檢查數字後再試一次。',
  expired: '這個驗證碼已過期。請重新傳送驗證碼後繼續。',
  attempts: '錯誤次數太多。請重新傳送驗證碼再試一次。',
  age: '請勾選方框，確認你已滿 13 歲。',
  ageNeeded: '快好了。請確認你已滿 13 歲，才能建立帳號。',
  network: '無法連上伺服器。請檢查網路連線後再試一次。',
  rate: '嘗試次數太多。請稍等一下再試一次。',
  unavailable: '目前無法登入。請稍後再試。',
  other: '發生了一點問題。請再試一次。',
  email: '請輸入有效的電子郵件地址。',
  noEmail: '還沒收到信嗎？請看看垃圾郵件資料夾。每小時只能索取幾次驗證碼，如果你已經要了好幾次，請等最多一小時再試。',
})

export type CodeIssue = 'expired' | 'attempts' | null

export function errorCopy(kind: ApiFailure | null, issue: CodeIssue = null): string {
  switch (kind) {
    case null: return ''
    case 'bad_code': return issue === 'expired' ? COPY.expired : issue === 'attempts' ? COPY.attempts : COPY.wrongCode
    case 'network': return COPY.network
    case 'rate': return COPY.rate
    case 'unavailable': return COPY.unavailable
    case 'unauthorised': return tr('Your session ended. Sign in again to keep syncing.', '登入已經結束。請重新登入以繼續同步。')
    default: return COPY.other
  }
}

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()) && s.trim().length <= 254
export const cleanCode = (s: string) => s.replace(/\D/g, '').slice(0, CODE_LENGTH)
export const codeComplete = (s: string) => cleanCode(s).length === CODE_LENGTH

/** Whole seconds left before "Resend code" works again (0 = ready). */
export function secondsLeft(resendAt: number | null, now: number): number {
  if (resendAt === null) return 0
  return Math.max(0, Math.ceil((resendAt - now) / 1000))
}

// ---- sign-in flow -------------------------------------------------------------------------------

export type Step = 'email' | 'code'
export interface Flow {
  step: Step
  email: string
  /** True once the learner ticked "13 or older" on the code screen (fallback): verify then carries confirm13. */
  confirm13: boolean
  /** The server said a new account needs the tick: ask for it on the code screen, never request another code. */
  needAge: boolean
  /** When the resend button becomes available (ms since epoch), or null. */
  resendAt: number | null
  /** When the current code was sent (ms since epoch), or null. Used to word "expired" calmly. */
  sentAt: number | null
  /** Verify attempts on the current code (the server burns a code after CODE_MAX_ATTEMPTS). */
  failures: number
  error: ApiFailure | null
  /** More specific wording for bad_code, worked out locally so the server's constant answer stays constant. */
  issue: CodeIssue
}
export const initialFlow: Flow = { step: 'email', email: '', confirm13: false, needAge: false, resendAt: null, sentAt: null, failures: 0, error: null, issue: null }

export type FlowEvent =
  | { type: 'codeSent'; email: string; at: number; confirm13?: boolean }
  | { type: 'sendFailed'; kind: ApiFailure }
  | { type: 'verifyFailed'; kind: ApiFailure; at?: number }
  | { type: 'ageTicked' }
  | { type: 'changeEmail' }
  | { type: 'reset' }

/**
 * Sign-in is one flow for new and existing accounts. The 13+ tick is on the email form, so the first code request
 * already carries it. If a valid code for a NEW account still answers age_required (old code in flight, tick
 * missing), the code stays live: show the tick on the code screen and verify the same code again. Never request
 * another code for that.
 */
export function flowReducer(f: Flow, e: FlowEvent): Flow {
  switch (e.type) {
    case 'codeSent':
      return { ...f, step: 'code', email: e.email, confirm13: e.confirm13 ?? f.confirm13, needAge: false, resendAt: e.at + RESEND_SECONDS * 1000, sentAt: e.at, failures: 0, error: null, issue: null }
    case 'sendFailed':
      return { ...f, error: e.kind }
    case 'ageTicked':
      return { ...f, confirm13: true, needAge: false, error: null, issue: null }
    case 'verifyFailed': {
      if (e.kind === 'age_required' && !f.confirm13) return { ...f, needAge: true, failures: f.failures + 1, error: null, issue: null }
      // age_required even though confirm13 was sent is not expected; treat as a bad code rather than looping
      const kind = e.kind === 'age_required' ? 'bad_code' : e.kind
      if (kind !== 'bad_code') return { ...f, error: kind, issue: null }
      const failures = f.failures + 1
      const expired = e.at !== undefined && f.sentAt !== null && e.at - f.sentAt >= CODE_TTL_MS
      return { ...f, failures, error: 'bad_code', issue: expired ? 'expired' : failures >= CODE_MAX_ATTEMPTS ? 'attempts' : null }
    }
    case 'changeEmail':
      return { ...initialFlow }
    case 'reset':
      return { ...initialFlow }
  }
}

// ---- delete-account flow ------------------------------------------------------------------------

export type DeleteStep = 'idle' | 'explain' | 'code'
export interface DeleteFlow { step: DeleteStep; error: ApiFailure | null }
export const initialDelete: DeleteFlow = { step: 'idle', error: null }
export type DeleteEvent = { type: 'open' } | { type: 'cancel' } | { type: 'codeSent' } | { type: 'failed'; kind: ApiFailure }
export function deleteReducer(d: DeleteFlow, e: DeleteEvent): DeleteFlow {
  switch (e.type) {
    case 'open': return { step: 'explain', error: null }
    case 'cancel': return initialDelete
    case 'codeSent': return { step: 'code', error: null }
    case 'failed': return { ...d, error: e.kind }
  }
}

// ---- device list --------------------------------------------------------------------------------

/** "Today", "Yesterday", "3 days ago", or a date. `lastUsed` is ms since epoch. */
export function lastUsedText(lastUsed: number, now: number): string {
  const d = Math.floor((now - lastUsed) / 86_400_000)
  if (!Number.isFinite(d) || d <= 0) return tr('today', '今天')
  if (d === 1) return tr('yesterday', '昨天')
  if (d < 14) return tr(`${d} days ago`, `${d} 天前`)
  return isZh ? fmtDate(new Date(lastUsed)) : new Date(lastUsed).toLocaleDateString()
}
