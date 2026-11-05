// Who appears on a group's board, in one place, so the board, the member list and the super admin's user detail can
// never disagree. The rule (see worker/routes/board.ts getBoard): EVERY member of a group is listed and ranked, with 0 XP
// when they have no score row and a generated nickname when they have no profile row. Nobody is ever hidden.
//
// The plausibility flag (weekly_scores.flagged = 1: the week's score failed the anti-cheat checks in shared/plausibility.ts)
// is kept and still computed on every sync, but only as INFORMATION for admins ("score under review"). Tradeoff, decided by
// the owner: groups are small and invite-only, so a questionable score is shown as stored instead of hiding a real person
// (which looked like a bug to them). The cost is that someone who inflates their XP can top a board; the clamps in
// shared/plausibility.ts (daily and weekly caps) still bound how far, and an admin can see the note and remove the member.
// The legacy profiles.opted_in / hide_rank / flagged columns are never consulted, and the owner's (super) account is never
// shown as flagged.

/** How a member is on the board: always listed; the other values only say why something looks unusual. */
export type BoardStanding = 'listed' | 'listed_no_score' | 'listed_no_profile' | 'listed_flagged'

export interface StandingInput {
  /** weekly_scores.flagged for the viewed week; null/undefined = there is no score row. */
  flagged: number | null | undefined
  /** Whether a weekly_scores row exists for the viewed week. */
  hasScore: boolean
  /** Whether a profiles row exists. */
  hasProfile: boolean
  /** The owner's account is never reported as flagged. */
  isSuper?: boolean
}

/** Whether admins should see a "score under review" note for this week's row. Never for the super admin. */
export const isUnderReview = (flagged: number | null | undefined, isSuper = false): boolean => flagged === 1 && !isSuper

/** The standing of one member for the viewed week. */
export function standingOf(m: StandingInput): BoardStanding {
  if (isUnderReview(m.flagged, m.isSuper)) return 'listed_flagged'
  if (!m.hasProfile) return 'listed_no_profile'
  if (!m.hasScore) return 'listed_no_score'
  return 'listed'
}
