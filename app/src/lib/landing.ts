// First-launch landing screen: the decision (pure) and the remembered choice (localStorage, with a session fallback).
// The screen itself is components/Landing.tsx; App.tsx only wraps the app in <LandingGate>.

export const LANDING_KEY = 'tctrainer.landing'
export type LandingChoice = 'skipped' | 'signed-in'

export interface LandingInput {
  /** What /api/config said (false when off, unknown, or unreachable with no cached copy). */
  accountsEnabled: boolean
  /** The account session state is known (config and /me have answered). Until then nothing is decided. */
  authResolved: boolean
  /** Signed in, or signed in but the session ended ("expired"): either way this learner already has an account. */
  signedIn: boolean
  /** The remembered choice, from storage or, when storage is unavailable, from this session. */
  choice: LandingChoice | null
  /** The browser reports no connection: signing in cannot work, so do not offer it. */
  online: boolean
  /** A guided run is saved on this device, so this learner is mid-study, not new. */
  hasSavedRun: boolean
  /** Only when storage is unavailable: the screen was already shown once this session. */
  shownThisSession: boolean
  /** A group invite link is waiting: a signed-out learner sees the sign-in screen even if they skipped it before. */
  invite?: boolean
}

/** True only for a brand-new, signed-out, online learner on a server with accounts on (or anyone signed out with an invite waiting). */
export function shouldShowLanding(i: LandingInput): boolean {
  if (!i.authResolved || !i.accountsEnabled) return false
  if (i.invite) return !i.signedIn && i.online
  if (i.signedIn || i.choice !== null || i.shownThisSession) return false
  if (!i.online || i.hasSavedRun) return false
  return true
}

const session = new Map<string, string>()
let shownThisSession = false

function parse(v: string | null): LandingChoice | null {
  return v === 'skipped' || v === 'signed-in' ? v : null
}

/** Remembered choice. Falls back to the in-memory copy when storage throws. */
export function readLandingChoice(): LandingChoice | null {
  try { return parse(localStorage.getItem(LANDING_KEY)) } catch { return parse(session.get(LANDING_KEY) ?? null) }
}

export function writeLandingChoice(choice: LandingChoice): void {
  session.set(LANDING_KEY, choice)
  try { localStorage.setItem(LANDING_KEY, choice) } catch { /* private mode or blocked: remembered for this session only */ }
}

/** Whether storage works at all. */
function storageWorks(): boolean {
  try { localStorage.getItem(LANDING_KEY); return true } catch { return false }
}

/** At most once per session when storage is unavailable; with storage the saved choice is what stops it. */
export function readShownThisSession(): boolean {
  return !storageWorks() && shownThisSession
}
export function markLandingShown(): void { shownThisSession = true }

export function resetLandingForTests(): void { session.clear(); shownThisSession = false }
