import { canon, clone, cmpAny, isObj, isUnsafeKey, num } from './util'

/**
 * Synced learner preferences, carried on the 'lessons' page as `prefs` (no new page kind, no migration).
 *   sel:  per-lesson tick, `{ "2-3": { on: true, at: 1760000000000 } }`
 *   vals: per-setting value, `{ dailyGoal: { v: 20, at: ... } }` for the small allowlist of learner-intent settings
 * Every entry is a last-writer-wins register: the larger `at` wins; a tie is broken by the entry's content
 * (a tick beats an untick; for values the larger cmpAny), so the merge is commutative, associative and idempotent.
 * Different lessons never overwrite each other, so two devices ticking different lessons both keep their ticks.
 * `at` 0 marks a tick/value that existed before stamps did (an old device's first sign-in): any real stamp beats it.
 */
export type PrefValue = number | boolean | null
export interface SelEntry { on: boolean; at: number }
export interface ValEntry { v: PrefValue; at: number }
export interface SyncPrefs {
  sel?: Record<string, SelEntry>
  vals?: Record<string, ValEntry>
}

/** Settings that follow the learner between devices. Device-specific ones (audio, voice, mic, notifications, theme) never do. */
export const SYNCED_VALUE_KEYS = ['dailyGoal', 'weeklyXpGoal', 'newPerDay', 'sessionSize', 'writeInLessons'] as const
export const MAX_PREF_SEL = 500
export const MAX_PREF_VALS = 32
const LESSON_ID = /^[1-9]\d?-[1-9]\d?$/
const VAL_KEY = /^[A-Za-z][A-Za-z0-9]{0,31}$/

const okAt = (v: unknown): v is number => num(v) !== undefined && (v as number) >= 0
const okVal = (v: unknown): v is PrefValue => v === null || typeof v === 'boolean' || num(v) !== undefined

function laterSel(a: SelEntry, b: SelEntry): SelEntry {
  if (a.at !== b.at) return a.at > b.at ? a : b
  return a.on ? a : b
}
function laterVal(a: ValEntry, b: ValEntry): ValEntry {
  if (a.at !== b.at) return a.at > b.at ? a : b
  return cmpAny(a.v, b.v) >= 0 ? a : b
}

/** Valid entries only (a stray or malformed one is dropped), sorted keys. */
export function normalisePrefs(p: unknown): SyncPrefs {
  const out: SyncPrefs = {}
  if (!isObj(p)) return out
  if (isObj(p.sel)) {
    const sel: Record<string, SelEntry> = {}
    for (const k of Object.keys(p.sel).sort()) {
      const e = p.sel[k]
      if (isUnsafeKey(k) || !LESSON_ID.test(k) || !isObj(e) || typeof e.on !== 'boolean' || !okAt(e.at)) continue
      sel[k] = { on: e.on, at: e.at }
    }
    if (Object.keys(sel).length) out.sel = sel
  }
  if (isObj(p.vals)) {
    const vals: Record<string, ValEntry> = {}
    for (const k of Object.keys(p.vals).sort()) {
      const e = p.vals[k]
      if (isUnsafeKey(k) || !VAL_KEY.test(k) || !isObj(e) || !okVal(e.v) || !okAt(e.at)) continue
      vals[k] = { v: e.v, at: e.at }
    }
    if (Object.keys(vals).length) out.vals = vals
  }
  return out
}

export function mergePrefs(a: unknown, b: unknown): SyncPrefs {
  const x = normalisePrefs(a), y = normalisePrefs(b)
  const out: SyncPrefs = {}
  const ids = [...new Set([...Object.keys(x.sel ?? {}), ...Object.keys(y.sel ?? {})])].sort()
  if (ids.length) {
    const sel: Record<string, SelEntry> = {}
    for (const id of ids) {
      const p = x.sel?.[id], q = y.sel?.[id]
      sel[id] = p && q ? laterSel(p, q) : (p ?? q)!
    }
    out.sel = sel
  }
  const keys = [...new Set([...Object.keys(x.vals ?? {}), ...Object.keys(y.vals ?? {})])].sort()
  if (keys.length) {
    const vals: Record<string, ValEntry> = {}
    for (const k of keys) {
      const p = x.vals?.[k], q = y.vals?.[k]
      vals[k] = p && q ? laterVal(p, q) : (p ?? q)!
    }
    out.vals = vals
  }
  return clone(out)
}

export const prefsEmpty = (p: SyncPrefs | undefined): boolean => !p || (!p.sel && !p.vals)
export const prefsCanon = (p: unknown): string => canon(normalisePrefs(p))
