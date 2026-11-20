// "You're one of our most active learners" feedback prompt (components/ActivePrompt.tsx), an owner-only test for now.
//
// WHO sees it is decided here, in one pure function, so the audience is easy to widen later. Today: only a signed-in account
// whose server role is 'super' (the owner). Nobody signed out, nobody while the session or role is still loading, nobody on an
// older server that sends no role.
//
// HOOK POINT for "very active users": add a rule to `activePromptAudience` (and pass the numbers in `ActiveAudienceInput`),
// for example `|| (input.weekXp >= 500 && input.activeDays >= 5)` from the Friends `BoardMe.week` or the local XP/streak.
// Keep returning 'wait' while any number it needs is still loading, so the prompt never flashes in and out.
import type { AuthStatus, Role } from './auth'

export interface ActiveAudienceInput {
  status: AuthStatus
  /** The account's server role (GET /api/account/me); undefined while loading, signed out, or on servers that predate it. */
  role?: Role
}

/** 'yes' / 'no', or 'wait' while the answer is not known yet (the caller must not show anything and must not give up). */
export type Audience = 'yes' | 'no' | 'wait'

export function activePromptAudience({ status, role }: ActiveAudienceInput): Audience {
  if (status === 'loading') return 'wait'
  if (status !== 'signed-in') return 'no'
  // A signed-in answer always carries the role it came with; no role = an older server: not the owner as far as we know.
  return role === 'super' ? 'yes' : 'no'
}

export interface ShowInput extends ActiveAudienceInput {
  /** Already shown in this launch (page load): never twice, also not after "Maybe later". */
  shownThisLaunch: boolean
  /** The Study screen's Today part is on screen and has loaded. */
  onStudyToday: boolean
  /** Another dialog (update, onboarding, notification prompt, a celebration...) is open, or the page is hidden. */
  blocked: boolean
}

/** True when the prompt should open now. */
export function shouldShowActivePrompt(i: ShowInput): boolean {
  return !i.shownThisLaunch && i.onStudyToday && !i.blocked && activePromptAudience(i) === 'yes'
}

// ---- once per launch -----------------------------------------------------------------------------
// Module state lives exactly as long as the page: a reload or a fresh open of the app is a new launch.
let shown = false
export const shownThisLaunch = () => shown
export const markShown = () => { shown = true }

/**
 * Test hook (e2e only): window.__TCT_ACTIVE_PROMPT__ = false keeps the prompt away so suites that sign in as the owner for other
 * reasons are not interrupted (e2e/lib/harness.mjs sets it unless a page asks for the prompt). Honoured only on local hosts.
 */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
export function promptDisabledForTests(): boolean {
  try {
    return LOCAL_HOSTS.includes(window.location.hostname) && (window as unknown as { __TCT_ACTIVE_PROMPT__?: boolean }).__TCT_ACTIVE_PROMPT__ === false
  } catch { return false }
}

/** Anything already modal on screen (or a hidden page): wait rather than stack a second dialog on top. */
export function otherDialogOpen(doc: Document = document): boolean {
  return doc.visibilityState === 'hidden' || doc.querySelector('[aria-modal="true"], [role="alertdialog"], .update-backdrop, .landing') !== null
}
