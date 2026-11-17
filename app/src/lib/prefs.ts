// Pure helpers for the synced learner preferences (the lesson ticks and a few settings). The wire format and the
// merge live in shared/merge/prefs.ts; this file turns the local Settings into that format, stamps local changes
// and folds a merged result back into the Settings. No storage, no clock of its own: easy to test.
import { normalisePrefs, prefsEmpty, SYNCED_VALUE_KEYS, type PrefValue, type SyncPrefs } from '@shared/merge'

/** The slice of Settings that prefs sync reads and writes. */
export interface PrefsInput {
  activeLessons: string[]
  dailyGoal: number | null
  weeklyXpGoal: number | null
  newPerDay: number
  /** Questions per practice session; 0 = All. */
  sessionSize: number
  writeInLessons: boolean
  /** Stamps of the changes made here (and the merged state last applied). */
  syncPrefs?: SyncPrefs
}

/** What an untouched install holds; a device that only has these has nothing to share. */
export interface PrefsDefaults { activeLessons: string[]; values: Record<string, PrefValue> }

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
/** The value a synced setting may take (anything else from a newer or broken client is ignored). */
export function cleanValue(key: string, v: unknown): PrefValue | undefined {
  if (key === 'dailyGoal' || key === 'weeklyXpGoal') return v === null ? null : pos(v) ? Math.round(v) : undefined
  if (key === 'newPerDay') return pos(v) ? Math.round(v) : undefined
  if (key === 'sessionSize') return v === 0 ? 0 : pos(v) && v >= 1 ? Math.round(v) : undefined
  if (key === 'writeInLessons') return typeof v === 'boolean' ? v : undefined
  return undefined
}

const valueOf = (s: PrefsInput, key: string): PrefValue => (s as unknown as Record<string, PrefValue>)[key] ?? null

/**
 * The preferences this device can offer: its stamped entries, plus ticks and non-default values that exist without a
 * stamp (made before stamps existed) at time 0, which any real stamp from another device beats. An install that still
 * holds only the defaults offers nothing, so a new device never pushes the default lesson 1-1 onto the account.
 */
export function localPrefs(s: PrefsInput, d: PrefsDefaults): SyncPrefs | undefined {
  const stamped = normalisePrefs(s.syncPrefs)
  const sel = { ...(stamped.sel ?? {}) }
  // Ticks without a stamp are older than stamps. Exactly the default list is not an opinion worth sharing.
  const unstamped = s.activeLessons.filter((id) => !sel[id])
  if (!sameList(unstamped, d.activeLessons)) for (const id of unstamped) sel[id] = { on: true, at: 0 }
  const vals = { ...(stamped.vals ?? {}) }
  for (const k of SYNCED_VALUE_KEYS) {
    if (!vals[k] && valueOf(s, k) !== d.values[k]) vals[k] = { v: valueOf(s, k), at: 0 }
  }
  const out: SyncPrefs = {}
  if (Object.keys(sel).length) out.sel = sel
  if (Object.keys(vals).length) out.vals = vals
  return prefsEmpty(out) ? undefined : normalisePrefs(out)
}

/**
 * The stamps after the user changed `prev` into `next` at time `at`: each lesson that was ticked or unticked and each
 * changed synced setting gets a fresh entry. Returns undefined when nothing synced changed. A stamp is always later
 * than the one it replaces, so a change made right after pulling another device's newer stamp still wins locally.
 */
export function stampChanges(prev: PrefsInput, next: PrefsInput, at: number): SyncPrefs | undefined {
  const base = normalisePrefs(prev.syncPrefs)
  const sel = { ...(base.sel ?? {}) }
  const vals = { ...(base.vals ?? {}) }
  let changed = false
  const before = new Set(prev.activeLessons), after = new Set(next.activeLessons)
  const mark = (id: string, on: boolean) => {
    sel[id] = { on, at: Math.max(at, (sel[id]?.at ?? 0) + 1) }
    changed = true
  }
  for (const id of after) if (!before.has(id)) mark(id, true)
  for (const id of before) if (!after.has(id)) mark(id, false)
  for (const k of SYNCED_VALUE_KEYS) {
    const v = valueOf(next, k)
    if (v !== valueOf(prev, k)) { vals[k] = { v, at: Math.max(at, (vals[k]?.at ?? 0) + 1) }; changed = true }
  }
  if (!changed) return undefined
  const out: SyncPrefs = {}
  if (Object.keys(sel).length) out.sel = sel
  if (Object.keys(vals).length) out.vals = vals
  return out
}

const byLesson = (a: string, b: string) => {
  const [ab, al] = a.split('-').map(Number) as [number, number]
  const [bb, bl] = b.split('-').map(Number) as [number, number]
  return ab - bb || al - bl
}

/**
 * The settings patch for a merged result. Lessons the merge unticked leave the selection; lessons it ticked join it;
 * local ticks the merge says nothing about stay. Settings outside the allowlist are never touched.
 */
export function applyMerged(s: PrefsInput, merged: SyncPrefs | undefined): Partial<PrefsInput> {
  const m = normalisePrefs(merged)
  const active = new Set(s.activeLessons)
  for (const [id, e] of Object.entries(m.sel ?? {})) {
    if (e.on) active.add(id)
    else active.delete(id)
  }
  const patch: Record<string, unknown> = { activeLessons: [...active].sort(byLesson), syncPrefs: m }
  for (const [k, e] of Object.entries(m.vals ?? {})) {
    const v = (SYNCED_VALUE_KEYS as readonly string[]).includes(k) ? cleanValue(k, e.v) : undefined
    if (v !== undefined) patch[k] = v
  }
  return patch as Partial<PrefsInput>
}
