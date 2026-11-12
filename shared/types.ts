/** Contracts between the app and the Worker for sync and accounts. Types only. */

export type PageKind = 'cards' | 'mastery' | 'days' | 'lessons' | 'reviews'
export const PAGE_KINDS: readonly PageKind[] = ['cards', 'mastery', 'days', 'lessons', 'reviews']

/** One packed page of synced state. `data` is the kind-specific payload (merge rules live in shared/merge, a later package). */
export interface SyncPage {
  kind: PageKind
  page: number
  /** Revision the server holds (0 = none yet). */
  rev: number
  /** Pull only: the user's sync sequence at the write that produced this revision. */
  seq?: number
  data: unknown
}

/** A page the client pushes: `baseRev` is the revision it last saw. */
export interface PushPage {
  kind: PageKind
  page: number
  baseRev: number
  data: unknown
}

export interface PushRequest {
  deviceId: string
  epoch: number
  schema: number
  /** At most MAX_PUSH_PAGES pages and MAX_PUSH_BYTES in total. */
  pages: PushPage[]
}

/** The outcome for one pushed page. `data` is the merged page, present only when it differs from what was pushed. */
export interface PushResult {
  kind: PageKind
  page: number
  status: 'ok' | 'rejected'
  /** Revision the server holds now (rejected: the revision it held, or the pushed baseRev). */
  rev: number
  data?: unknown
  errors?: string[]
}

export interface PushResponse {
  /** One result per pushed page, in order, so one bad page does not fail the batch. */
  pages: PushResult[]
  seq: number
  epoch: number
}

export interface PullRequest {
  /** Cursor from the last pull (0 for a fresh device). */
  since: number
  limit?: number
}

export interface PullResponse {
  pages: SyncPage[]
  /** New cursor to send as `since` next time. */
  seq: number
  /** True when more pages are waiting (pull again). */
  more: boolean
  epoch: number
}

export interface AuthStartRequest { email: string; confirm13?: boolean }
export interface AuthStartResponse { ok: true }
export interface AuthVerifyRequest { email: string; code: string; deviceId: string; label?: string; confirm13?: boolean }
export interface AuthVerifyResponse { ok: true; user: { id: string; email: string } }

export interface ConfigResponse {
  accounts: boolean
  leaderboard: boolean
}

/** POST /api/translate answer: a machine translation of the text sent. */
export interface TranslateResponse {
  english: string
}

export interface ApiError {
  error: ErrorCode
  message?: string
}

export type ErrorCode =
  | 'not_found'
  | 'not_implemented'
  | 'bad_request'
  | 'forbidden'
  | 'unauthorized'
  | 'too_large'
  | 'rate_limited'
  | 'bad_code'
  | 'too_many_attempts'
  | 'conflict'
  | 'upgrade_required'
  | 'unavailable'
  | 'age_required'
