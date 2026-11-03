// Where the synced preferences (lesson ticks and a few settings) live, as the sync engine sees them. The default is the
// app's Settings; tests give each simulated device its own store.
import type { SyncPrefs } from '@shared/merge'
import { applySyncedPrefs, getLocalPrefs, subscribePrefsChanged } from '../settings'

export interface PrefsStore {
  /** What this device offers the account (undefined: nothing). */
  get(): SyncPrefs | undefined
  /** Folds the merged account preferences into the local ones. Must not announce itself through subscribe. */
  apply(merged: SyncPrefs | undefined): void
  /** Calls fn after the learner changed a synced preference on this device. */
  subscribe(fn: () => void): () => void
}

export const settingsPrefs: PrefsStore = { get: getLocalPrefs, apply: applySyncedPrefs, subscribe: subscribePrefsChanged }
