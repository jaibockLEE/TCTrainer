// Pure logic behind AccountPanel (no React, no network), so it can be unit-tested.
import type { ApiFailure } from '../lib/auth'

export const RESEND_SECONDS = 30
export const CODE_LENGTH = 6

/** Constant, calm copy. Never says whether an address has an account. */
export const COPY = {
  badCode: "That code didn't work or has expired.",
  network: "Couldn't reach the server. Check your connection and try again.",
  rate: 'Too many tries. Please wait a little and try again.',
  unavailable: "Sign-in isn't available right now. Please try again later.",
  other: 'Something went wrong. Please try again.',
  email: 'Please enter a valid email address.',
  noEmail: 'No email yet? Check your spam folder. Codes can only be requested a few times an hour, so if you have asked several times, please wait up to an hour and try again.',
} as const

export function errorCopy(kind: ApiFailure | null): string {
  switch (kind) {
    case null: return ''
    case 'bad_code': return COPY.badCode
    case 'network': return COPY.network
    case 'rate': return COPY.rate
    case 'unavailable': return COPY.unavailable
    case 'unauthorised': return 'Your session ended. Sign in again to keep syncing.'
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

export type Step = 'email' | 'code' | 'age'
export interface Flow {
  step: Step
  email: string
  /** Set once the learner ticked "13 or older"; the next /start carries confirm13. */
  confirm13: boolean
  /** When the resend button becomes available (ms since epoch), or null. */
  resendAt: number | null
  error: ApiFailure | null
}
export const initialFlow: Flow = { step: 'email', email: '', confirm13: false, resendAt: null, error: null }

export type FlowEvent =
  | { type: 'codeSent'; email: string; at: number; confirm13?: boolean }
  | { type: 'sendFailed'; kind: ApiFailure }
  | { type: 'verifyFailed'; kind: ApiFailure }
  | { type: 'changeEmail' }
  | { type: 'reset' }

/**
 * Sign-in is one flow for new and existing accounts. A valid code for a NEW account without the age tick
 * answers age_required: the code stays live on the server, so we ask for the tick, request a fresh code with
 * confirm13, and verify that one.
 */
export function flowReducer(f: Flow, e: FlowEvent): Flow {
  switch (e.type) {
    case 'codeSent':
      return { step: 'code', email: e.email, confirm13: e.confirm13 ?? f.confirm13, resendAt: e.at + RESEND_SECONDS * 1000, error: null }
    case 'sendFailed':
      return { ...f, error: e.kind }
    case 'verifyFailed':
      return e.kind === 'age_required' && !f.confirm13
        ? { ...f, step: 'age', error: null }
        // age_required even though confirm13 was sent is not expected; treat as a bad code rather than looping
        : { ...f, error: e.kind === 'age_required' ? 'bad_code' : e.kind }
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
  if (!Number.isFinite(d) || d <= 0) return 'today'
  if (d === 1) return 'yesterday'
  if (d < 14) return `${d} days ago`
  return new Date(lastUsed).toLocaleDateString()
}
