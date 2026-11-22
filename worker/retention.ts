// Data retention: pure planning (no I/O), so every edge is unit tested.
//  - Accounts unused for 24 months are deleted, but only after an email warning at ~23 months and
//    at least 28 days after that warning. Any activity (sign-in or sync) resets the clock and the warning.
//  - Weekly scores are kept 8 weeks. Feedback is kept 365 days, admin invites
//    90 days after they expire (both deleted in retentionJob.ts).
//  - SUPER_ADMIN_EMAIL is never warned or deleted.

const DAY = 24 * 60 * 60 * 1000
export const WARN_AFTER_MS = 700 * DAY // ~23 months
export const DELETE_AFTER_MS = 730 * DAY // ~24 months
export const GRACE_MS = 28 * DAY // minimum time between the warning and the deletion
export const SCORE_KEEP_MS = 8 * 7 * DAY
/** Feedback (worker/feedback.ts) is kept a year. */
export const FEEDBACK_KEEP_MS = 365 * DAY
/** Admin invite links (worker/routes/adminInvites.ts) are deleted 90 days after they expire, used or not. */
export const ADMIN_INVITE_KEEP_MS = 90 * DAY
export const DEFAULT_BATCH = 50

export interface RetentionRow {
  id: string
  email: string
  lastActive: number
  warnedAt: number | null
}

export interface RetentionPlan {
  warn: { id: string; email: string; deleteOn: number }[]
  delete: string[]
  /** Weekly scores last updated before this time (ms) are removed. */
  pruneScoresBefore: number
}

const isExempt = (email: string, exempt?: string) => !!exempt && email.trim().toLowerCase() === exempt.trim().toLowerCase()

/** When the account will be deleted if the warning goes out at `now`: the later of 24 months and a 28-day grace. */
export const deleteOnDate = (lastActive: number, now: number) => Math.max(lastActive + DELETE_AFTER_MS, now + GRACE_MS)

export function planRetention(
  now: number,
  rows: RetentionRow[],
  opts: { exemptEmail?: string; batch?: number } = {},
): RetentionPlan {
  const batch = Math.max(0, opts.batch ?? DEFAULT_BATCH)
  const plan: RetentionPlan = { warn: [], delete: [], pruneScoresBefore: now - SCORE_KEEP_MS }
  for (const r of rows) {
    if (isExempt(r.email, opts.exemptEmail)) continue
    const idle = now - r.lastActive
    // A warning only counts if it was sent after the learner's last activity.
    const warnedAt = r.warnedAt !== null && r.warnedAt >= r.lastActive ? r.warnedAt : null
    if (warnedAt !== null) {
      if (idle >= DELETE_AFTER_MS && now - warnedAt >= GRACE_MS && plan.delete.length < batch) plan.delete.push(r.id)
    } else if (idle >= WARN_AFTER_MS && plan.warn.length < batch) {
      plan.warn.push({ id: r.id, email: r.email, deleteOn: deleteOnDate(r.lastActive, now) })
    }
  }
  return plan
}
