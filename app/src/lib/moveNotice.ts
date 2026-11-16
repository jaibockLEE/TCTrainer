// The move from the old workers.dev address to tctrainer.app: the one place the two hosts and the cut-off date live in app code.
// Keep in sync with wrangler.jsonc (SITE_URL, OLD_HOST, MOVE_REDIRECT_AFTER). The Worker (worker/moveRedirect.ts) does the real
// redirect on that date; this module only decides whether to show the heads-up banner (components/MoveNotice.tsx).
import type { AuthStatus } from './auth'
import type { SyncState } from './sync/status'
import { isZh } from './i18n'
import { zhIsoDate } from './l10n/system'

export const NEW_HOST = 'tctrainer.app'
export const OLD_HOST = 'tctrainer.jaibock.workers.dev'
/** ISO date (UTC) from which the old address redirects. */
export const MOVE_REDIRECT_AFTER = '2027-01-04'
export const NEW_URL = `https://${NEW_HOST}`
export const DISMISS_KEY = 'tctrainer.moveNotice.dismissed'
export const COMPACT_DISMISS_KEY = 'tctrainer.moveNotice.compactDismissedAt'
export const COMPACT_DISMISS_MS = 7 * 86_400_000

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "2027-01-04" -> "4 January 2027" (fixed English names, so every device reads the same). */
export function formatMoveDate(iso: string = MOVE_REDIRECT_AFTER): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return iso
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`
}

/** True once the redirect date (UTC midnight) has been reached. A bad date is never "passed". */
export function moveDatePassed(now: number, iso: string = MOVE_REDIRECT_AFTER): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return !!m && now >= Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

const normalize = (h: string) => h.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')

export type MoveVariant = 'full' | 'compact'

/**
 * "Healthy" = the account is syncing as it should: the engine is idle (everything sent) or mid-pass. Everything else, including
 * 'off' (not started yet), 'offline' and 'paused' (can't tell whether the data reached the server), 'error', 'update-needed',
 * 'signed-out-needed' and an unknown state, is NOT healthy, so that learner sees the full notice with Export my data.
 */
export function syncHealthy(state: SyncState | undefined | null): boolean {
  return state === 'idle' || state === 'syncing'
}

/** Compact only when signed in AND sync is healthy; every other case keeps the full notice. */
export function variantFor({ authStatus, syncState }: { authStatus: AuthStatus | undefined | null; syncState: SyncState | undefined | null }): MoveVariant {
  return authStatus === 'signed-in' && syncHealthy(syncState) ? 'compact' : 'full'
}

/** True while a remembered compact dismissal (a timestamp, ms) is under 7 days old. A timestamp in the future never hides it. */
export function compactDismissActive(at: number | null, now: number): boolean {
  return at !== null && Number.isFinite(at) && now >= at && now - at < COMPACT_DISMISS_MS
}

export interface MoveNoticeInput {
  hostname: string
  /** The learner dismissed the FULL notice in this session. */
  dismissed: boolean
  /** Which variant would show (default 'full'). */
  variant?: MoveVariant
  /** When the compact variant was last dismissed (ms), from localStorage; only read for the compact variant. */
  compactDismissedAt?: number | null
  now?: number
}

/** Only on the old host. Full: until dismissed this session. Compact: until dismissed, for 7 days. Never on tctrainer.app, localhost or the e2e server. */
export function shouldShowMoveNotice({ hostname, dismissed, variant = 'full', compactDismissedAt = null, now = Date.now() }: MoveNoticeInput): boolean {
  if (normalize(hostname) !== OLD_HOST) return false
  return variant === 'compact' ? !compactDismissActive(compactDismissedAt, now) : !dismissed
}

/** The sentence about the date, switching wording once it has passed. */
export function moveHeadline(now: number): { title: string; when: string } {
  if (isZh) {
    return moveDatePassed(now)
      ? { title: 'TC Trainer 已經搬到 tctrainer.app。', when: '這個網址已經搬家，隨時可能無法使用。' }
      : { title: 'TC Trainer 有了新家：tctrainer.app。', when: `這個網址將在 ${zhIsoDate(MOVE_REDIRECT_AFTER)}停止使用。` }
  }
  return moveDatePassed(now)
    ? { title: 'TC Trainer has moved to tctrainer.app.', when: 'This address has moved and may stop working at any time.' }
    : { title: 'TC Trainer has a new home: tctrainer.app.', when: `This address will stop working on ${formatMoveDate()}.` }
}

/** The compact one-liner; "has moved" once the date has passed. */
export function compactText(now: number): string {
  if (isZh) {
    const tailZh = '在那裡用同一個電子郵件登入，你的進度就會跟著過去。'
    return moveDatePassed(now)
      ? `TC Trainer 已經搬到 ${NEW_HOST}。${tailZh}`
      : `TC Trainer 將在 ${zhIsoDate(MOVE_REDIRECT_AFTER)}搬到 ${NEW_HOST}。${tailZh}`
  }
  const tail = 'Sign in there with the same email and your progress follows you.'
  return moveDatePassed(now)
    ? `TC Trainer has moved to ${NEW_HOST}. ${tail}`
    : `TC Trainer is moving to ${NEW_HOST} on ${formatMoveDate()}. ${tail}`
}

/**
 * Test hook: e2e pages (served from localhost) set window.__TCT_MOVE_TEST__ before the app loads to pretend to be on the old
 * host / at a given time / signed in with a given sync state (the real stores are read when these are not given). It is only
 * ever read, can only be set by script already running in the page, and the only thing it can do is choose which version of
 * this banner shows; it cannot change a redirect, a request, the real sign-in or sync, or any stored data.
 */
interface MoveTestHook { hostname?: string; now?: number; authStatus?: AuthStatus; syncState?: SyncState }
export function moveContext(): { hostname: string; now: number; authStatus?: AuthStatus; syncState?: SyncState } {
  const hook = (window as unknown as { __TCT_MOVE_TEST__?: MoveTestHook }).__TCT_MOVE_TEST__
  return { hostname: hook?.hostname ?? window.location.hostname, now: hook?.now ?? Date.now(), authStatus: hook?.authStatus, syncState: hook?.syncState }
}

let memoryDismissed = false
export function isDismissed(): boolean {
  try { return sessionStorage.getItem(DISMISS_KEY) === '1' } catch { return memoryDismissed }
}
export function rememberDismissed(): void {
  memoryDismissed = true
  try { sessionStorage.setItem(DISMISS_KEY, '1') } catch { /* storage blocked: this page load only */ }
}

export function readCompactDismissedAt(): number | null {
  try {
    const raw = localStorage.getItem(COMPACT_DISMISS_KEY)
    const n = raw === null ? NaN : Number(raw)
    return Number.isFinite(n) ? n : null
  } catch { return null }
}
export function rememberCompactDismissed(now: number): void {
  try { localStorage.setItem(COMPACT_DISMISS_KEY, String(now)) } catch { /* storage blocked: hidden until this page is reloaded */ }
}
