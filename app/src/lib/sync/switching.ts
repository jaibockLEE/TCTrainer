// Safe account switching. A device that already has progress from account A must never silently mix it into
// account B (a shared school device): the caller has to choose explicitly.
import { db as defaultDb } from '../db'
import { notifyMasteryChanged } from '../mastery'
import { resetSyncedPrefs } from '../settings'
import { getTracker, markAllDirty } from './dirty'
import { hasLocalProgress } from './pages'
import { clearState, emptyState, readStateRow, updateState, type AppDb } from './state'

export type SwitchDecision = 'merge-into-this-account' | 'start-fresh-on-this-device'

export type PrepareResult = { ok: true; firstLogin: boolean } | { conflict: 'other-account' }

/** Fresh sync bookkeeping for `userId`: nothing pulled or pushed yet. The device id and chunk numbering are kept. */
async function adoptUser(db: AppDb, userId: string): Promise<void> {
  await updateState(db, (s) => {
    const fresh = emptyState()
    fresh.userId = userId
    fresh.reviewsChunk = { deviceId: s.reviewsChunk.deviceId, nextN: 0, lastPushedReviewId: 0 }
    return fresh
  }, { create: true })
}

/** Deletes every study table of this device (device settings live elsewhere and are kept; the lesson ticks go back to the default) and the sync bookkeeping. */
export async function clearLocalStudy(db: AppDb = defaultDb): Promise<void> {
  const tracker = getTracker(db)
  const resume = tracker.suspend()
  try {
    await db.transaction('rw', [db.cards, db.reviews, db.days, db.lessons, db.lessonRuns, db.mastery], async () => {
      await Promise.all([db.cards.clear(), db.reviews.clear(), db.days.clear(), db.lessons.clear(), db.lessonRuns.clear(), db.mastery.clear()])
    })
  } finally { resume() }
  await clearState(db)
  // The lesson ticks belong to the account being left: they must not be offered to the next one.
  resetSyncedPrefs()
  tracker.reset()
  notifyMasteryChanged()
}

/**
 * Call after sign-in succeeds, before the engine starts.
 * - same account, or a device that never synced: proceeds (the first login merges local progress into the account);
 * - a different account on a device that has progress: returns `{ conflict: 'other-account' }` and changes nothing,
 *   until it is called again with an explicit decision. 'start-fresh-on-this-device' DELETES the local study data.
 */
export async function prepareSignIn(userId: string, decision?: SwitchDecision, db: AppDb = defaultDb): Promise<PrepareResult> {
  const st = await readStateRow(db)
  if (st?.userId === userId) return { ok: true, firstLogin: false }
  const progress = await hasLocalProgress(db)
  const other = st?.userId !== undefined && st.userId !== userId
  if (other && progress) {
    if (decision === 'start-fresh-on-this-device') {
      await clearLocalStudy(db)
      await adoptUser(db, userId)
      return { ok: true, firstLogin: true }
    }
    if (decision !== 'merge-into-this-account') return { conflict: 'other-account' }
  }
  await adoptUser(db, userId)
  // Local progress (made before sign-in, or by the other account the caller chose to merge) goes up in full.
  if (progress) await markAllDirty(db)
  return { ok: true, firstLogin: true }
}
