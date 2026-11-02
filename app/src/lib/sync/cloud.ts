// "Reset progress" while signed in: the learner chooses whether the cloud copy goes too.
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared'
import { db as defaultDb } from '../db'
import { notifyMasteryChanged } from '../mastery'
import { getTracker, markAllDirty } from './dirty'
import { updateState, type AppDb } from './state'

export type ResetChoice = 'cloud-too' | 'this-device-only'

export interface ResetPlan {
  /** Show the "also erase the cloud copy?" question first. */
  askCloud: boolean
  /** POST /api/sync/reset before clearing this device. */
  eraseCloud: boolean
  /** What to tell the learner about the cloud copy afterwards (empty when there is no account involved). */
  note: string
}

export const RESET_NOTE_LOCAL_ONLY =
  'Your account still has its copy. It will sync back to this device on the next sync, unless you sign out first.'

/** Pure decision table for the Reset-progress button. */
export function resetPlan(signedIn: boolean, choice?: ResetChoice): ResetPlan {
  if (!signedIn) return { askCloud: false, eraseCloud: false, note: '' }
  if (choice === undefined) return { askCloud: true, eraseCloud: false, note: '' }
  if (choice === 'cloud-too') return { askCloud: false, eraseCloud: true, note: 'The copy in your account was erased too.' }
  return { askCloud: false, eraseCloud: false, note: RESET_NOTE_LOCAL_ONLY }
}

export type ResetCloudResult = { ok: true; epoch: number } | { ok: false; kind: 'network' | 'auth' | 'other' }

/** Asks the server to erase this account's synced data (POST /api/sync/reset, confirm: true). */
export async function resetCloud(fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<ResetCloudResult> {
  try {
    const res = await fetchImpl('/api/sync/reset', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    })
    if (res.status === 401) return { ok: false, kind: 'auth' }
    if (!res.ok) return { ok: false, kind: 'other' }
    let epoch = NaN
    try { epoch = Number(((await res.json()) as { epoch?: unknown }).epoch) } catch { /* no body */ }
    return { ok: true, epoch }
  } catch {
    return { ok: false, kind: 'network' }
  }
}

/**
 * Clears cards and answer history on this device (what "Reset progress" always did). With `cloudEpoch` (the cloud copy
 * was just erased) the sync bookkeeping follows the new generation and the remaining local pages are queued for upload.
 */
export async function clearProgress(opts: { cloudEpoch?: number } = {}, db: AppDb = defaultDb): Promise<void> {
  const tracker = getTracker(db)
  const erased = opts.cloudEpoch !== undefined && Number.isFinite(opts.cloudEpoch)
  const resume = erased ? tracker.suspend() : () => undefined
  try {
    await db.cards.clear()
    await db.reviews.clear()
  } finally { resume() }
  if (erased) {
    await updateState(db, (s) => { s.epoch = opts.cloudEpoch; s.cursor = 0; s.revs = {}; s.dirty = [] })
    tracker.reset()
    // Whatever else is still on this device (days, lessons, mastery) goes back up to the emptied account.
    await markAllDirty(db)
  }
  notifyMasteryChanged()
}
