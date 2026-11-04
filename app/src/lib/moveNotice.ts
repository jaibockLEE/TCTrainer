// The move from the old workers.dev address to tctrainer.app: the one place the two hosts and the cut-off date live in app code.
// Keep in sync with wrangler.jsonc (SITE_URL, OLD_HOST, MOVE_REDIRECT_AFTER). The Worker (worker/moveRedirect.ts) does the real
// redirect on that date; this module only decides whether to show the heads-up banner (components/MoveNotice.tsx).

export const NEW_HOST = 'tctrainer.app'
export const OLD_HOST = 'tctrainer.jaibock.workers.dev'
/** ISO date (UTC) from which the old address redirects. */
export const MOVE_REDIRECT_AFTER = '2027-01-04'
export const NEW_URL = `https://${NEW_HOST}`
export const DISMISS_KEY = 'tctrainer.moveNotice.dismissed'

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

export interface MoveNoticeInput {
  hostname: string
  /** The learner dismissed it in this session. */
  dismissed: boolean
}

/** Only on the old host, and only until dismissed. Never on tctrainer.app, localhost or the e2e server. */
export function shouldShowMoveNotice({ hostname, dismissed }: MoveNoticeInput): boolean {
  return !dismissed && normalize(hostname) === OLD_HOST
}

/** The sentence about the date, switching wording once it has passed. */
export function moveHeadline(now: number): { title: string; when: string } {
  return moveDatePassed(now)
    ? { title: 'TC Trainer has moved to tctrainer.app.', when: 'This address has moved and may stop working at any time.' }
    : { title: 'TC Trainer has a new home: tctrainer.app.', when: `This address will stop working on ${formatMoveDate()}.` }
}

/**
 * Test hook: e2e pages (served from localhost) set window.__TCT_MOVE_TEST__ before the app loads to pretend to be on the old
 * host / at a given time. It is only ever read, can only be set by script already running in the page, and the only thing it
 * can do is show this banner; it cannot change a redirect, a request or any stored data.
 */
interface MoveTestHook { hostname?: string; now?: number }
export function moveContext(): { hostname: string; now: number } {
  const hook = (window as unknown as { __TCT_MOVE_TEST__?: MoveTestHook }).__TCT_MOVE_TEST__
  return { hostname: hook?.hostname ?? window.location.hostname, now: hook?.now ?? Date.now() }
}

let memoryDismissed = false
export function isDismissed(): boolean {
  try { return sessionStorage.getItem(DISMISS_KEY) === '1' } catch { return memoryDismissed }
}
export function rememberDismissed(): void {
  memoryDismissed = true
  try { sessionStorage.setItem(DISMISS_KEY, '1') } catch { /* storage blocked: this page load only */ }
}
