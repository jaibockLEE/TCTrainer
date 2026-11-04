// First-launch intro (components/Onboarding.tsx, shown by LandingGate in components/Landing.tsx): the decision (pure),
// "is this learner already established" (pure + one IndexedDB look-up) and the remembered "intro seen" flag (localStorage,
// with an in-memory fallback). `tctrainer.landing` (lib/landing.ts) keeps its meaning: it is the sign-in choice, and an
// existing value there means "not new". `tctrainer.intro` only says the intro has been seen, skipped or made unnecessary.
import { db } from './db'

export const INTRO_KEY = 'tctrainer.intro'
/** Bump to show a changed intro once more to people who saw an older one (not used yet; stored for that day). */
export const INTRO_VERSION = 1

export interface IntroInput {
  /** What /api/config said (false when off, unknown, or unreachable with no cached copy). */
  accountsEnabled: boolean
  /** The account session state is known (config and /me have answered). Until then nothing is decided. */
  authResolved: boolean
  /** Signed in, or signed in but the session ended ("expired"): either way this learner already has an account. */
  signedIn: boolean
  /** The remembered `tctrainer.landing` choice ('skipped' | 'signed-in'), or null. */
  landingChoice: string | null
  /** `tctrainer.intro` says the intro was seen, skipped, or not needed. */
  introDone: boolean
  /** A guided run is saved on this device, so this learner is mid-study. */
  hasSavedRun: boolean
  /** Any study data on this device (cards, answers, practice days, lessons, mastery). */
  hasProgress: boolean
  /** The browser reports a connection (signing in needs one; the intro itself does not). */
  online: boolean
  /** A group invite link is waiting. */
  invite: boolean
  /** Only when storage is unavailable: the intro was already shown once this session. */
  shownThisSession: boolean
}

/**
 * An existing user is anyone who is signed in, OR has made the landing choice before, OR has a saved lesson run,
 * OR has any study data on this device. The intro is never for them.
 */
export function isExistingUser(i: Pick<IntroInput, 'signedIn' | 'landingChoice' | 'hasSavedRun' | 'hasProgress'>): boolean {
  return i.signedIn || i.landingChoice !== null || i.hasSavedRun || i.hasProgress
}

/**
 * True for a brand-new visitor (the intro, with or without accounts, online or off), and for a signed-out, online
 * visitor with a group invite waiting on a server with accounts on (the short invite screen; joining needs an account,
 * so it is shown even to someone who skipped before). The caller tells the two apart by `invite`.
 */
export function shouldShowIntro(i: IntroInput): boolean {
  if (!i.authResolved) return false
  if (i.invite) return i.accountsEnabled && i.online && !i.signedIn
  if (isExistingUser(i) || i.introDone || i.shownThisSession) return false
  return true
}

/** Steps before the choice screen: the account step is dropped when the server has accounts off. */
export const introStepCount = (accountsEnabled: boolean): number => (accountsEnabled ? 3 : 2)

// ---- remembered flag -----------------------------------------------------------------------------------------

const session = new Map<string, string>()

function parse(v: string | null | undefined): boolean {
  if (!v) return false
  try { const o = JSON.parse(v) as { v?: unknown } | null; return typeof o?.v === 'number' } catch { return false }
}

/** True when the intro has been seen or skipped. Falls back to the in-memory copy when storage throws. */
export function readIntroDone(): boolean {
  try { return parse(localStorage.getItem(INTRO_KEY)) } catch { return parse(session.get(INTRO_KEY)) }
}

export function writeIntroDone(now = Date.now()): void {
  const v = JSON.stringify({ v: INTRO_VERSION, at: now })
  session.set(INTRO_KEY, v)
  try { localStorage.setItem(INTRO_KEY, v) } catch { /* private mode or blocked: remembered for this session only */ }
}

/** Any study data on this device. A failing database counts as none (the other checks still apply). */
export async function hasStudyData(): Promise<boolean> {
  try {
    const counts = await Promise.all([db.cards.count(), db.reviews.count(), db.days.count(), db.lessons.count(), db.mastery.count()])
    return counts.some((n) => n > 0)
  } catch { return false }
}

export function resetIntroForTests(): void { session.clear() }
