// Who appears on a group's board, in one place, so the board, the member list and the super admin's user detail can
// never disagree. The rule (see worker/routes/board.ts getBoard): EVERY member of a group is listed, ranked, with 0 XP
// when they have no score row and a generated nickname when they have no profile row. The only exception is a member
// whose score for the viewed week failed the plausibility checks (weekly_scores.flagged = 1): others do not see that
// member, who still sees themselves. The legacy profiles.opted_in / hide_rank columns are never consulted.

/** Why a member is (not) on the board for others. */
export type BoardStanding = 'listed' | 'listed_no_score' | 'listed_no_profile' | 'hidden_flagged'

export interface StandingInput {
  /** weekly_scores.flagged for the viewed week; null/undefined = there is no score row. */
  flagged: number | null | undefined
  /** Whether a weekly_scores row exists for the viewed week. */
  hasScore: boolean
  /** Whether a profiles row exists. */
  hasProfile: boolean
}

export const isHiddenFromOthers = (flagged: number | null | undefined): boolean => flagged === 1

/** The standing of one member for the viewed week, as others see it. */
export function standingOf(m: StandingInput): BoardStanding {
  if (isHiddenFromOthers(m.flagged)) return 'hidden_flagged'
  if (!m.hasProfile) return 'listed_no_profile'
  if (!m.hasScore) return 'listed_no_score'
  return 'listed'
}

export const isListed = (s: BoardStanding): boolean => s !== 'hidden_flagged'
