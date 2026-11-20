// "You're one of our most active learners" feedback prompt (components/ActivePrompt.tsx).
//
// THE RULE (all pure functions below, unit-tested in activePrompt.test.ts):
//  - WHO: any signed-in account (any role) that studied on at least ACTIVE_DAYS_NEEDED of the last WINDOW_DAYS days (today and
//    the 6 days before, local dates). A studied day is a day that counts for the streak (lib/streak.ts dayCounts over db.days,
//    the same rule as the Study week strip; read with lib/goal.ts countedDays). Signed out: never. While the session or the day
//    count is still loading: 'wait' (never flash).
//  - WHEN: only on PROMPT_WEEKDAY (Friday, local time), when Study > Today appears (after its settle delay, never over another
//    dialog).
//  - ONCE: when it opens, today's date is stored in localStorage (SHOWN_KEY). It does not open again on that date, nor within the
//    6 days after (so once a week), whatever the learner did with it. A module flag also keeps it to once per launch.
// To change the rule: edit the constants, `activePromptAudience` (who) or `isPromptDay` (when).
import type { AuthStatus } from './auth'
import { addDays } from './streak'

/** Studied days needed in the window. */
export const ACTIVE_DAYS_NEEDED = 3
/** The window: today and the days before it. */
export const WINDOW_DAYS = 7
/** Date.getDay(): 5 = Friday. */
export const PROMPT_WEEKDAY = 5
/** localStorage: the local date ('YYYY-MM-DD') the prompt last opened. */
export const SHOWN_KEY = 'tctrainer.activePrompt.shownOn'

export interface ActiveAudienceInput {
  status: AuthStatus
  /** Studied days in the window (activeDaysIn); undefined while still being read. */
  activeDays?: number
}

/** 'yes' / 'no', or 'wait' while the answer is not known yet (the caller must not show anything and must not give up). */
export type Audience = 'yes' | 'no' | 'wait'

export function activePromptAudience({ status, activeDays }: ActiveAudienceInput): Audience {
  if (status === 'loading') return 'wait'
  if (status !== 'signed-in') return 'no'
  if (activeDays === undefined) return 'wait'
  return activeDays >= ACTIVE_DAYS_NEEDED ? 'yes' : 'no'
}

/** How many of the WINDOW_DAYS days ending on `todayStr` (inclusive) are in `counted`. */
export function activeDaysIn(counted: Set<string>, todayStr: string): number {
  let n = 0
  for (let i = 0; i < WINDOW_DAYS; i++) if (counted.has(addDays(todayStr, -i))) n++
  return n
}

/** Whether `date` (local time) is the prompt's weekday. */
export const isPromptDay = (date: Date): boolean => date.getDay() === PROMPT_WEEKDAY

/** Whether it already opened today or within the 6 days before (a date after today, from a changed clock, counts as shown too). */
export function alreadyShown(lastShownOn: string | null | undefined, todayStr: string): boolean {
  if (!lastShownOn || !/^\d{4}-\d{2}-\d{2}$/.test(lastShownOn)) return false
  return lastShownOn >= addDays(todayStr, -(WINDOW_DAYS - 1))
}

export interface ShowInput extends ActiveAudienceInput {
  /** Now (local time); see promptNow. */
  now: Date
  /** The stored date of the last showing (SHOWN_KEY), if any. */
  lastShownOn: string | null
  /** Already shown in this launch (page load): never twice. */
  shownThisLaunch: boolean
  /** The Study screen's Today part is on screen and has loaded. */
  onStudyToday: boolean
  /** Another dialog (update, onboarding, notification prompt, a celebration...) is open, or the page is hidden. */
  blocked: boolean
}

/** True when the prompt should open now. */
export function shouldShowActivePrompt(i: ShowInput): boolean {
  return !i.shownThisLaunch && i.onStudyToday && !i.blocked && isPromptDay(i.now)
    && !alreadyShown(i.lastShownOn, localDate(i.now)) && activePromptAudience(i) === 'yes'
}

/** 'YYYY-MM-DD' in local time (the same as db.today, kept here so this file stays free of the database). */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// ---- once a week: the stored date ---------------------------------------------------------------
export function readShownOn(): string | null {
  try { return localStorage.getItem(SHOWN_KEY) } catch { return null }
}
export function writeShownOn(date: string): void {
  try { localStorage.setItem(SHOWN_KEY, date) } catch { /* private mode: once per launch still holds */ }
}

// ---- once per launch (an extra guard) -----------------------------------------------------------
// Module state lives exactly as long as the page: a reload or a fresh open of the app is a new launch.
let shown = false
export const shownThisLaunch = () => shown
export const markShown = () => { shown = true }

// ---- test hooks (e2e only, honoured only on local hosts) ----------------------------------------
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
const isLocal = () => { try { return LOCAL_HOSTS.includes(window.location.hostname) } catch { return false } }
type TestWindow = { __TCT_ACTIVE_PROMPT__?: boolean; __TCT_NOW__?: string }

/**
 * window.__TCT_ACTIVE_PROMPT__ = false keeps the prompt away so suites that sign in for other reasons are not interrupted
 * (e2e/lib/harness.mjs sets it unless a page asks for the prompt).
 */
export function promptDisabledForTests(): boolean {
  return isLocal() && (window as unknown as TestWindow).__TCT_ACTIVE_PROMPT__ === false
}

/** "Now" for the prompt: window.__TCT_NOW__ (an ISO date-time string) on local hosts, so e2e can pick the weekday; else the clock. */
export function promptNow(): Date {
  if (isLocal()) {
    const v = (window as unknown as TestWindow).__TCT_NOW__
    if (typeof v === 'string') { const d = new Date(v); if (!Number.isNaN(d.getTime())) return d }
  }
  return new Date()
}

/** Anything already modal on screen (or a hidden page): wait rather than stack a second dialog on top. */
export function otherDialogOpen(doc: Document = document): boolean {
  return doc.visibilityState === 'hidden' || doc.querySelector('[aria-modal="true"], [role="alertdialog"], .update-backdrop, .landing') !== null
}
