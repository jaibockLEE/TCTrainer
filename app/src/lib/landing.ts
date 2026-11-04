// First-launch landing: the remembered sign-in choice (localStorage, with a session fallback). Whether to show anything is
// lib/intro.ts (shouldShowIntro); the screens are components/Onboarding.tsx, shown by <LandingGate> in components/Landing.tsx.

export const LANDING_KEY = 'tctrainer.landing'
export type LandingChoice = 'skipped' | 'signed-in'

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
