// Automatic updates: WHEN is it safe to switch to a downloaded new version? One pure decision (shouldAutoApply), the loop
// guard it uses, and the screen classification. The side effects (asking the service worker, the modal, the reload) are in
// lib/pwa.ts and components/UpdateModal.tsx.
import { tr } from './i18n'

/** Where the learner is, as far as an update is concerned. Only the first four are quiet screens. */
export type UpdateRoute =
  | 'home'          // Study home
  | 'progress'
  | 'friends'       // the Friends list
  | 'settings-list' // the Settings list (not a page with controls)
  | 'run'           // a guided lesson or a review/practice session
  | 'other'         // a lesson page, a Settings page, Help, For teachers, Landing/intro, anything not listed

export const SAFE_ROUTES: readonly UpdateRoute[] = ['home', 'progress', 'friends', 'settings-list']

/** An update is not applied again within this long of the last one (stops reload loops). */
export const APPLY_COOLDOWN_MS = 5 * 60_000
/** At most this many automatic applies in the window below; after that only the manual button works. */
export const MAX_APPLIES = 3
export const APPLY_WINDOW_MS = 30 * 60_000
/** The learner must have stopped touching the screen for this long (a launch or foreground return is not delayed). */
export const MIN_IDLE_MS = 3000
/** Give up on an apply that has not reloaded the page after this long and show the calm failure message. */
export const APPLY_TIMEOUT_MS = 15_000

/** The route class for a view of App.tsx. */
export function routeFor(view: { name: string; page?: unknown }): UpdateRoute {
  switch (view.name) {
    case 'home': return 'home'
    case 'progress': return 'progress'
    case 'friends': return 'friends'
    case 'settings': return view.page ? 'other' : 'settings-list'
    case 'guided': case 'review': case 'sentences': return 'run'
    default: return 'other'
  }
}

export interface AutoApplyInput {
  /** The PWA status; only 'update-ready' (a new version downloaded and waiting) can be applied. */
  status: { kind: string }
  route: UpdateRoute
  /** A guided lesson, review, exercise, writing or speaking attempt is in progress. */
  activeRun: boolean
  /** A text field, textarea or editable area has focus. */
  typing: boolean
  visibility: 'visible' | 'hidden' | 'prerender' | string
  /** When an update was last applied (ms since 1970), or null. */
  lastApplied: number | null
  /** Earlier applies (ms), newest last; lets the guard also cap how many happen in a while. Optional. */
  recentApplies?: number[]
  /** Now (ms). Defaults to Date.now(); tests pass it. */
  now?: number
  /** Milliseconds since the learner last touched the screen; undefined = not tracked (treated as idle). */
  idleMs?: number
  /** False when the device is offline: nothing is attempted. Default true. */
  online?: boolean
}

/** The loop guard alone: false while the last apply was recent or there have been too many lately. */
export function loopGuardAllows({ lastApplied, recentApplies = [], now = Date.now() }: Pick<AutoApplyInput, 'lastApplied' | 'recentApplies' | 'now'>): boolean {
  const times = [...recentApplies, ...(lastApplied === null ? [] : [lastApplied])]
  const last = times.length ? Math.max(...times) : null
  // A clock that went backwards must not block forever: a "future" time counts as old.
  if (last !== null && last <= now && now - last < APPLY_COOLDOWN_MS) return false
  const lately = new Set(times.filter((t) => t <= now && now - t < APPLY_WINDOW_MS)).size
  return lately < MAX_APPLIES
}

/**
 * True when a waiting update should be applied now, without a button press:
 * the new version is ready, the device is online and the app is in the foreground, the learner is on a quiet screen with
 * no lesson/review/writing/speaking attempt and no typing, has not just touched the screen, and the loop guard allows it.
 */
export function shouldAutoApply(input: AutoApplyInput): boolean {
  if (input.status.kind !== 'update-ready') return false
  if (input.online === false) return false
  if (input.visibility !== 'visible') return false
  if (input.activeRun || input.typing) return false
  if (!SAFE_ROUTES.includes(input.route)) return false
  if (input.idleMs !== undefined && input.idleMs < MIN_IDLE_MS) return false
  return loopGuardAllows(input)
}

export interface UpdateProgress {
  /** Plain-language step, e.g. "Downloading the new version… 40%". */
  label: string
  /** 0-100 when the count is real (files downloaded so far), else null: an honest, labelled, indeterminate bar. */
  percent: number | null
}

/** What the update dialog says for an 'applying' status. Percentages come only from real counts. */
export function updateProgress(s: { phase: 'downloading' | 'installing' | 'restarting'; done?: number; total?: number }): UpdateProgress {
  if (s.phase === 'restarting') return { label: tr('Restarting TC Trainer…', '正在重新啟動 TC Trainer…'), percent: null }
  if (s.phase === 'installing') return { label: tr('Installing…', '正在安裝…'), percent: null }
  if (s.total && s.total > 0 && s.done !== undefined) {
    const percent = Math.max(0, Math.min(100, Math.floor((s.done / s.total) * 100)))
    return { label: tr(`Downloading the new version… ${percent}%`, `正在下載新版本… ${percent}%`), percent }
  }
  return { label: tr('Downloading the new version…', '正在下載新版本…'), percent: null }
}

/** Remember an apply, keeping the last ten (older ones no longer matter to the guard). */
export function withApply(recent: number[], now: number): number[] {
  return [...recent.filter((t) => t <= now && now - t < APPLY_WINDOW_MS), now].slice(-10)
}

/** Reads the stored apply times; anything malformed is ignored. */
export function parseApplies(raw: string | null): number[] {
  if (!raw) return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((t): t is number => typeof t === 'number' && Number.isFinite(t)) : []
  } catch { return [] }
}
