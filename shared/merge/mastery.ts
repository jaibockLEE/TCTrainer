import { PAGE_SCHEMA, type MasteryPage, type SyncMastery } from '../pages'
import { canon, clone, cmpNum, cmpStr, isObj, isStr, maxNum, mergeExtras, mergeMaps, mergedSchema, num, unionStrings, type Obj } from './util'

const KNOWN = new Set(['key', 'kind', 'level', 'lastGainDay', 'passDays', 'lastXpDay', 'lastWritten', 'writing', 'updatedAt'])
export const PASS_DAYS_KEPT = 10

/** The latest attempt day inside a profile (its own "how recent" signal; the profile has no timestamp). */
function latestAttemptDay(p: Obj): string {
  let best = ''
  if (Array.isArray(p.attempts)) for (const a of p.attempts) if (isObj(a) && isStr(a.d) && a.d > best) best = a.d
  return best
}

/** > 0 when profile `a` wins: larger guided+blind, then the later latest attempt day, then the larger canonical text. */
function profileBeats(a: Obj, b: Obj): number {
  const sa = (num(a.guided) ?? 0) + (num(a.blind) ?? 0), sb = (num(b.guided) ?? 0) + (num(b.blind) ?? 0)
  if (sa !== sb) return cmpNum(sa, sb)
  const da = latestAttemptDay(a), db = latestAttemptDay(b)
  if (da !== db) return cmpStr(da, db)
  return cmpStr(canon(a), canon(b))
}

/** Latest string among those present. */
const maxDay = (...v: unknown[]): string | undefined => v.filter(isStr).sort().pop()

export function mergeMasteryRow(a: Obj, b: Obj): Obj {
  const out: Obj = {}
  if (isStr(a.key) || isStr(b.key)) out.key = isStr(a.key) ? (isStr(b.key) && b.key < a.key ? b.key : a.key) : b.key
  const kind = [a.kind, b.kind].filter(isStr).sort().pop()
  if (kind !== undefined) out.kind = kind
  const level = maxNum(a.level, b.level)
  if (level !== undefined) out.level = level
  // The day fields come from the record(s) holding the top level; among equals the later day wins.
  const top = [a, b].filter((r) => (num(r.level) ?? -Infinity) === (level ?? -Infinity))
  const gain = maxDay(...top.map((r) => r.lastGainDay))
  if (gain !== undefined) out.lastGainDay = gain
  const xpDay = maxDay(...top.map((r) => r.lastXpDay))
  if (xpDay !== undefined) out.lastXpDay = xpDay
  out.passDays = unionStrings(a.passDays, b.passDays).slice(-PASS_DAYS_KEPT)
  const lw = maxNum(a.lastWritten, b.lastWritten)
  if (lw !== undefined) out.lastWritten = lw
  const wa = isObj(a.writing) ? a.writing : undefined, wb = isObj(b.writing) ? b.writing : undefined
  const w = wa && wb ? (profileBeats(wa, wb) >= 0 ? wa : wb) : wa ?? wb
  if (w) out.writing = w
  const up = maxNum(a.updatedAt, b.updatedAt)
  if (up !== undefined) out.updatedAt = up
  mergeExtras(KNOWN, a, b, out)
  return clone(out)
}

/** level max; passDays sorted union (last 10); day fields from the top-level record; `writing` = the whole larger profile. */
export function mergeMastery(stored?: unknown, incoming?: unknown): MasteryPage {
  const s: Obj = isObj(stored) ? stored : {}, i: Obj = isObj(incoming) ? incoming : {}
  return { schema: mergedSchema(s, i, PAGE_SCHEMA), rows: mergeMaps(s.rows, i.rows, mergeMasteryRow) as Record<string, SyncMastery> }
}

