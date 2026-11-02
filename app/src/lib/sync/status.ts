// What the sync engine tells the UI: a tiny external store, a React hook and the chip text.
import { useSyncExternalStore } from 'react'

export type SyncState = 'off' | 'idle' | 'syncing' | 'offline' | 'paused' | 'signed-out-needed' | 'update-needed' | 'error'

export interface SyncStatus {
  state: SyncState
  lastSyncedAt?: number
  /** Dirty pages plus unsent reviews. */
  pending: number
  message?: string
  /** One line about the first merge of this device into the account. */
  summary?: string
  /** The account's server data was reset; this device kept its data and re-uploaded it. */
  epochChanged?: boolean
  /** Pages the server refused (they stay marked as changed). */
  rejected?: number
}

export interface StatusStore {
  get(): SyncStatus
  set(patch: Partial<SyncStatus>): void
  /** Replaces the whole status (fields not given are dropped). */
  replace(next: SyncStatus): void
  subscribe(fn: () => void): () => void
}

export const OFF_STATUS: SyncStatus = { state: 'off', pending: 0 }

export function createStatusStore(initial: SyncStatus = OFF_STATUS): StatusStore {
  let cur = initial
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((l) => l())
  return {
    get: () => cur,
    set(patch) {
      const next = { ...cur, ...patch }
      for (const k of Object.keys(next) as (keyof SyncStatus)[]) if (next[k] === undefined) delete next[k]
      if (JSON.stringify(next) === JSON.stringify(cur)) return
      cur = next
      emit()
    },
    replace(next) { cur = next; emit() },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
  }
}

/** The app-wide store the default engine writes to. */
export const syncStatusStore = createStatusStore()

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncStatusStore.subscribe, syncStatusStore.get, syncStatusStore.get)
}

function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

/** The text of the sync chip. Empty when sync is off. */
export function describeStatus(status: SyncStatus, now: number): string {
  switch (status.state) {
    case 'off': return ''
    case 'syncing': return 'Syncing...'
    case 'idle': return status.lastSyncedAt === undefined ? 'Synced' : `Synced ${ago(now - status.lastSyncedAt)}`
    case 'offline': return 'Offline, will sync later'
    case 'paused': return 'Sync paused, your progress is safe on this device'
    case 'signed-out-needed': return 'Sign in again to keep syncing'
    case 'update-needed': return 'Update the app to keep syncing'
    case 'error': return 'Sync hit a problem, your progress is safe on this device'
  }
}
