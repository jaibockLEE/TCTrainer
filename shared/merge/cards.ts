import { PAGE_SCHEMA, type CardsPage, type SyncCard } from '../pages'
import { canon, clone, cmpAny, cmpNum, cmpStr, mergeMaps, mergedSchema, num, type Obj } from './util'

/** Fields merged by min / max instead of following the winner. They are left out of the tie-break text so merging never changes who wins. */
const MIN_FIELDS = ['introduced'] as const
const MAX_FIELDS = ['tries', 'struggle'] as const
const EXCEPT = new Set<string>([...MIN_FIELDS, ...MAX_FIELDS])

function withoutExceptions(c: Obj): Obj {
  const o: Obj = {}
  for (const k of Object.keys(c)) if (!EXCEPT.has(k)) o[k] = c[k]
  return o
}

/**
 * > 0 when `a` beats `b`: later last_review (none = oldest), then higher reps, then the smaller deviceId (absent first),
 * then the smaller canonical text. A total order, so the winner of any set is the same however it is grouped.
 */
export function cardBeats(a: Obj, b: Obj): number {
  const la = num(a.last_review) ?? -Infinity, lb = num(b.last_review) ?? -Infinity
  if (la !== lb) return cmpNum(la, lb)
  const ra = num(a.reps) ?? -Infinity, rb = num(b.reps) ?? -Infinity
  if (ra !== rb) return cmpNum(ra, rb)
  const da = typeof a.deviceId === 'string' ? a.deviceId : '', db = typeof b.deviceId === 'string' ? b.deviceId : ''
  if (da !== db) return cmpStr(db, da)
  return cmpStr(canon(withoutExceptions(b)), canon(withoutExceptions(a)))
}

export function mergeCard(a: Obj, b: Obj): Obj {
  const winner = cardBeats(a, b) >= 0 ? a : b
  const out = clone(winner)
  for (const f of MIN_FIELDS) {
    const vals = [a[f], b[f]].filter((v) => v !== undefined && v !== null)
    if (vals.length) out[f] = clone(vals.reduce((x, y) => (cmpAny(x, y) <= 0 ? x : y)))
  }
  for (const f of MAX_FIELDS) {
    const vals = [a[f], b[f]].filter((v) => v !== undefined && v !== null)
    if (vals.length) out[f] = clone(vals.reduce((x, y) => (cmpAny(x, y) >= 0 ? x : y)))
  }
  return out
}

/** Per card id: the record with the later last_review wins whole; `introduced` = min, `tries`/`struggle` = max. */
export function mergeCards(stored?: unknown, incoming?: unknown): CardsPage {
  const s = (stored ?? {}) as Obj, i = (incoming ?? {}) as Obj
  return {
    schema: mergedSchema(s, i, PAGE_SCHEMA),
    cards: mergeMaps(s.cards, i.cards, mergeCard) as Record<string, SyncCard>,
  }
}
