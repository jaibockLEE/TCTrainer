// The persisted sync bookkeeping: one record, key 'main', in the Dexie table `syncState` (local only, never backed up).
import type { db } from '../db'

export type AppDb = typeof db

export const STATE_KEY = 'main'

export interface ReviewsChunkState {
  deviceId: string
  /** The chunk number the next batch of new reviews gets. */
  nextN: number
  /** Local review rows with an id above this have not been uploaded yet. */
  lastPushedReviewId: number
}

export interface SyncStateRecord {
  key: 'main'
  /** Opaque id of the account this device syncs with (from sign-in). */
  userId?: string
  /** The account's data generation; a change means the server data was reset. */
  epoch?: number
  /** Last pulled seq. */
  cursor: number
  /** `kind:page` (page number) -> revision last seen. */
  revs: Record<string, number>
  /** `kind:pageId` of pages with local changes not yet uploaded. */
  dirty: string[]
  reviewsChunk: ReviewsChunkState
  lastSyncedAt?: number
  lastError?: string
}

export function emptyState(): SyncStateRecord {
  return { key: STATE_KEY, cursor: 0, revs: {}, dirty: [], reviewsChunk: { deviceId: '', nextN: 0, lastPushedReviewId: 0 } }
}

function normalise(row: unknown): SyncStateRecord {
  const base = emptyState()
  if (!row || typeof row !== 'object') return base
  const r = row as Partial<SyncStateRecord>
  return {
    ...base,
    ...r,
    key: STATE_KEY,
    revs: r.revs && typeof r.revs === 'object' ? r.revs : {},
    dirty: Array.isArray(r.dirty) ? r.dirty : [],
    reviewsChunk: { ...base.reviewsChunk, ...(r.reviewsChunk ?? {}) },
    cursor: typeof r.cursor === 'number' ? r.cursor : 0,
  }
}

const queues = new WeakMap<object, Promise<unknown>>()

/** Runs `fn` after every earlier state update of this database, so read-modify-write cycles never interleave. */
function serial<T>(d: AppDb, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(d) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  queues.set(d, next.catch(() => undefined))
  return next
}

/** The stored record, or null when this device never synced. */
export async function readStateRow(d: AppDb): Promise<SyncStateRecord | null> {
  const row = await d.syncState.get(STATE_KEY)
  return row ? normalise(row) : null
}

export async function readState(d: AppDb): Promise<SyncStateRecord> {
  return (await readStateRow(d)) ?? emptyState()
}

/**
 * Read-modify-write of the record. `fn` mutates a copy (or returns a replacement). When there is no record yet
 * nothing is written unless `create` is set.
 */
export function updateState(d: AppDb, fn: (s: SyncStateRecord) => SyncStateRecord | void, opts: { create?: boolean } = {}): Promise<SyncStateRecord | null> {
  return serial(d, async () => {
    const row = await d.syncState.get(STATE_KEY)
    if (!row && !opts.create) return null
    const cur = normalise(row)
    const out = fn(cur) ?? cur
    await d.syncState.put({ ...out, key: STATE_KEY })
    return out
  })
}

/** Drops the record (start fresh / tests). */
export function clearState(d: AppDb): Promise<void> {
  return serial(d, async () => { await d.syncState.clear() })
}
