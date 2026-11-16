// What the sync engine tells the UI: a tiny external store, a React hook and the chip text.
import { useSyncExternalStore } from 'react'
import { tr } from '../i18n'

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
  if (s < 60) return tr('just now', '剛剛')
  const m = Math.floor(s / 60)
  if (m < 60) return tr(`${m} min ago`, `${m} 分鐘前`)
  const h = Math.floor(m / 60)
  if (h < 24) return tr(`${h} h ago`, `${h} 小時前`)
  return tr(`${Math.floor(h / 24)} d ago`, `${Math.floor(h / 24)} 天前`)
}

/** The text of the sync chip. Empty when sync is off. */
export function describeStatus(status: SyncStatus, now: number): string {
  switch (status.state) {
    case 'off': return ''
    case 'syncing': return tr('Syncing...', '同步中…')
    case 'idle': return status.lastSyncedAt === undefined ? tr('Synced', '已同步') : tr(`Synced ${ago(now - status.lastSyncedAt)}`, `${ago(now - status.lastSyncedAt)}已同步`)
    case 'offline': return tr('Offline, will sync later', '目前離線，之後會同步')
    case 'paused': return tr('Sync paused, your progress is safe on this device', '同步已暫停，你的進度安全地存在這台裝置上')
    case 'signed-out-needed': return tr('Sign in again to keep syncing', '請重新登入以繼續同步')
    case 'update-needed': return tr('Update the app to keep syncing', '請更新 App 以繼續同步')
    case 'error': return tr('Sync hit a problem, your progress is safe on this device', '同步出了問題，你的進度安全地存在這台裝置上')
  }
}
