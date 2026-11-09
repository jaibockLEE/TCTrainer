// What the rest of the app uses to sync. Account UI: startSyncForSession(userId) after sign-in (it may return a
// conflict that needs a SwitchDecision), stopSync() / onSignOut() on sign-out; study code: notifyActivity().
import { createSyncEngine, type SyncEngine } from './engine'
import { prepareSignIn, type PrepareResult, type SwitchDecision } from './switching'
import { startDirtyTracking } from './dirty'
import { db } from '../db'

/** Call once at app start, before any study write: from then on every local change is remembered for the next upload. */
export function startSyncTracking(): void {
  void startDirtyTracking(db)
}

export { useSyncStatus, describeStatus, syncStatusStore, createStatusStore } from './status'
export type { SyncStatus, SyncState } from './status'
export { prepareSignIn, clearLocalStudy } from './switching'
export type { SwitchDecision, PrepareResult } from './switching'
export { resetCloud, resetPlan, clearProgress, RESET_NOTE_LOCAL_ONLY } from './cloud'
export type { ResetChoice, ResetPlan } from './cloud'
export { createSyncEngine, backoffDelay } from './engine'

const DEVICE_KEY = 'tctrainer.deviceId'

function defaultDeviceId(): string {
  try {
    const have = localStorage.getItem(DEVICE_KEY)
    if (have) return have
    const id = (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '').slice(0, 32)
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch { return 'device' }
}

let sessionUser: string | null = null
let deviceIdSource: () => string = defaultDeviceId
let engine: SyncEngine | null = null

/** Lets the auth client supply the device id it registered at sign-in (default: its own stored id). */
export function configureSync(o: { getDeviceId?: () => string }) {
  if (o.getDeviceId) deviceIdSource = o.getDeviceId
}

function getEngine(): SyncEngine {
  return (engine ??= createSyncEngine({ isSignedIn: () => sessionUser !== null, getDeviceId: () => deviceIdSource() }))
}

/**
 * Starts syncing for the signed-in user. Resolves with `{ ok }`, or `{ conflict: 'other-account' }` when this device
 * holds progress from a different account: nothing syncs then; ask the learner and call again with the decision.
 */
export async function startSyncForSession(userId: string, decision?: SwitchDecision): Promise<PrepareResult> {
  const r = await prepareSignIn(userId, decision)
  if ('conflict' in r) return r
  sessionUser = userId
  void getEngine().start()
  return r
}

/** Stops syncing. Local data and the sync bookkeeping stay. */
export function stopSync(): void {
  sessionUser = null
  engine?.stop()
}
export const onSignOut = stopSync

/** Call when a lesson or review session ends. Cheap; does nothing when sync is off. */
export function notifyActivity(): void {
  if (sessionUser !== null) engine?.notifyActivity()
}

/** A sync pass now (the "Sync now" button). */
export function syncNow(): Promise<void> {
  return sessionUser !== null ? getEngine().syncNow({ force: true }) : Promise.resolve()
}

/** Hides the "account was reset" and first-merge notices. */
export function acknowledgeSyncNotice(): void {
  engine?.acknowledge()
}
