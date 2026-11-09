// Dirty tracking: which synced pages changed locally since they were last uploaded.
// Dexie hooks on cards, days, lessons and mastery add `kind:pageId` to an in-memory set (cheap, no I/O), which is
// persisted to syncState after a short debounce. Reviews are not hooked: new reviews are found by the id counter in
// syncState.reviewsChunk. Hooks can be suspended (bulk imports, backup restore) and a single transaction can be
// exempted (pull-apply), so a study write made while a pull is being applied is still tracked.
import { pageIdForCard, pageIdForDay, pageIdForMastery, pageIdForLessons } from '@shared/pages'
import { settingsPrefs, type PrefsStore } from './prefsStore'
import { readStateRow, updateState, type AppDb } from './state'

export const dirtyKey = (kind: string, pageId: string) => `${kind}:${pageId}`

const FLUSH_DELAY_MS = 400

export interface DirtyTracker {
  add(key: string): void
  addAll(keys: Iterable<string>): void
  size(): number
  /** Keys with the stamp of their latest change. */
  snapshot(): [string, number][]
  /** Removes the keys whose stamp still equals the one given (a later change keeps them dirty). */
  clear(entries: [string, number][]): void
  /** Hooks ignore writes until the returned function is called. Calls nest. */
  suspend(): () => void
  /** Hooks ignore writes made by this transaction. */
  exempt(tx: unknown): void
  /** Merges the persisted list into memory (call when sync starts). */
  load(): Promise<void>
  /** Persists the set now. */
  flush(): Promise<void>
  /** Calls fn after every change to the set. */
  subscribe(fn: () => void): () => void
  /** Forgets everything in memory (used after the persisted state was reset). */
  reset(): void
}

const trackers = new WeakMap<object, DirtyTracker>()

/** The tracker of a database; the first call installs its hooks. */
export function getTracker(db: AppDb): DirtyTracker {
  const existing = trackers.get(db)
  if (existing) return existing
  const t = createTracker(db)
  trackers.set(db, t)
  return t
}

function createTracker(db: AppDb): DirtyTracker {
  const stamps = new Map<string, number>()
  const exempt = new WeakSet<object>()
  const listeners = new Set<() => void>()
  let counter = 0
  let suspended = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const emit = () => listeners.forEach((l) => l())
  const schedule = () => {
    if (timer !== undefined) return
    timer = setTimeout(() => { timer = undefined; void flush() }, FLUSH_DELAY_MS)
    ;(timer as { unref?: () => void }).unref?.()
  }
  const add = (key: string) => {
    stamps.set(key, ++counter)
    schedule()
    emit()
  }

  /** The load of the persisted list, if one was started: a flush must not overwrite keys it has not merged yet. */
  let loading: Promise<void> | undefined

  async function flush(): Promise<void> {
    if (timer !== undefined) { clearTimeout(timer); timer = undefined }
    try {
      if (loading) await loading
      const keys = [...stamps.keys()]
      // Only touches an existing record: a device that never synced stores nothing (first sign-in marks everything dirty).
      await updateState(db, (s) => { s.dirty = keys })
    } catch { /* the set is rebuilt from the data by markAllDirty at worst */ }
  }

  const skip = (trans: unknown) => suspended > 0 || (typeof trans === 'object' && trans !== null && exempt.has(trans))

  db.cards.hook('creating', function (_k, obj, trans) { if (!skip(trans) && obj?.wordId) add(dirtyKey('cards', pageIdForCard(obj.wordId))) })
  db.cards.hook('updating', function (_m, _k, obj, trans) { if (!skip(trans) && obj?.wordId) add(dirtyKey('cards', pageIdForCard(obj.wordId))) })
  db.cards.hook('deleting', function (_k, obj, trans) { if (!skip(trans) && obj?.wordId) add(dirtyKey('cards', pageIdForCard(obj.wordId))) })

  db.mastery.hook('creating', function (k, obj, trans) { if (!skip(trans)) add(dirtyKey('mastery', pageIdForMastery(obj?.key ?? String(k)))) })
  db.mastery.hook('updating', function (_m, k, obj, trans) { if (!skip(trans)) add(dirtyKey('mastery', pageIdForMastery(obj?.key ?? String(k)))) })
  db.mastery.hook('deleting', function (k, obj, trans) { if (!skip(trans)) add(dirtyKey('mastery', pageIdForMastery(obj?.key ?? String(k)))) })

  const day = (k: unknown, obj: { date?: string } | undefined, trans: unknown) => {
    if (skip(trans)) return
    try { add(dirtyKey('days', pageIdForDay(obj?.date ?? String(k)))) } catch { /* a bad date row is not synced */ }
  }
  db.days.hook('creating', function (k, obj, trans) { day(k, obj, trans) })
  db.days.hook('updating', function (_m, k, obj, trans) { day(k, obj, trans) })
  db.days.hook('deleting', function (k, obj, trans) { day(k, obj, trans) })

  const lesson = (trans: unknown) => { if (!skip(trans)) add(dirtyKey('lessons', pageIdForLessons())) }
  db.lessons.hook('creating', function (_k, _o, trans) { lesson(trans) })
  db.lessons.hook('updating', function (_m, _k, _o, trans) { lesson(trans) })
  db.lessons.hook('deleting', function (_k, _o, trans) { lesson(trans) })

  return {
    add,
    addAll(keys) { for (const k of keys) add(k) },
    size: () => stamps.size,
    snapshot: () => [...stamps.entries()],
    clear(entries) {
      let changed = false
      for (const [k, s] of entries) if (stamps.get(k) === s) { stamps.delete(k); changed = true }
      if (changed) { schedule(); emit() }
    },
    suspend() {
      suspended++
      let done = false
      return () => { if (!done) { done = true; suspended-- } }
    },
    exempt(tx: unknown) { if (typeof tx === 'object' && tx !== null) exempt.add(tx) },
    load() {
      const p = (async () => {
        const row = await readStateRow(db)
        for (const k of row?.dirty ?? []) if (!stamps.has(k)) stamps.set(k, ++counter)
        emit()
      })()
      loading = p.catch(() => {})
      return p
    },
    flush,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    reset() { stamps.clear(); emit() },
  }
}

/**
 * Installs the hooks and merges the persisted list, at app start. Without this the hooks only existed once sync started
 * (sign-in), so study done while signed out or with an expired session was never marked, and signing back in to the same
 * account (which does not mark everything dirty) left those pages un-uploaded.
 */
export function startDirtyTracking(db: AppDb): Promise<void> {
  return getTracker(db).load().catch(() => {})
}

/** Runs `fn` with the hooks suspended (bulk imports, backup restore). */
export async function withTrackingSuspended<T>(db: AppDb, fn: () => Promise<T>): Promise<T> {
  const resume = getTracker(db).suspend()
  try { return await fn() } finally { resume() }
}

/** Every page that has local rows. */
export async function allLocalPageKeys(db: AppDb, prefs: PrefsStore = settingsPrefs): Promise<string[]> {
  const keys: string[] = []
  for (const w of (await db.cards.orderBy('wordId').uniqueKeys()) as string[]) keys.push(dirtyKey('cards', pageIdForCard(w)))
  const mastery = new Set<string>()
  for (const k of (await db.mastery.toCollection().primaryKeys()) as string[]) mastery.add(dirtyKey('mastery', pageIdForMastery(k)))
  const days = new Set<string>()
  for (const d of (await db.days.toCollection().primaryKeys()) as string[]) {
    try { days.add(dirtyKey('days', pageIdForDay(d))) } catch { /* skip */ }
  }
  if ((await db.lessons.count()) > 0 || prefs.get() !== undefined) keys.push(dirtyKey('lessons', pageIdForLessons()))
  return [...new Set([...keys, ...mastery, ...days])]
}

/**
 * Marks every page dirty and makes every local review count as unsent (rows that came from the account lose their
 * marker too). Used after a backup restore, on first sign-in and after the account was reset.
 */
export async function markAllDirty(db: AppDb, prefs: PrefsStore = settingsPrefs): Promise<void> {
  const tracker = getTracker(db)
  tracker.addAll(await allLocalPageKeys(db, prefs))
  await db.reviews.filter((r) => r.fromSync === true).modify((r) => { delete r.fromSync })
  await updateState(db, (s) => { s.reviewsChunk.lastPushedReviewId = 0 })
  await tracker.flush()
}
