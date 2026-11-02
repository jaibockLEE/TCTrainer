// Registers the leaderboard's after-push hook. Imported for its side effect by worker/index.ts:
//   import './board/register'
// The sync package owns the hook registry (worker/hooks.ts); this file only calls registerAfterPush.
import { registerAfterPush, type AfterPushArgs } from '../hooks'
import { recomputeWeeklyScores } from './scores'

/** Recompute weekly scores after days or reviews pages change, but only when the leaderboard is on and the user is in a group. */
export async function boardAfterPush({ env, db, userId, kinds, now }: AfterPushArgs): Promise<void> {
  if (env.FEATURE_LEADERBOARD !== '1' || env.FEATURE_ACCOUNTS !== '1') return
  if (!kinds.includes('days') && !kinds.includes('reviews')) return
  const member = await db.prepare('SELECT 1 AS x FROM memberships WHERE user_id = ? LIMIT 1').bind(userId).first()
  if (!member) return
  await recomputeWeeklyScores(db, userId, now)
}

let registered = false
export function registerBoardHooks(): void {
  if (registered) return
  registered = true
  registerAfterPush(boardAfterPush)
}

registerBoardHooks()
