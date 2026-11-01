import { PAGE_SCHEMA, type ReviewRow, type ReviewsChunk } from '../pages'
import { cmpNum, cmpStr, isObj, mergedSchema, num, type Obj } from './util'

function rowsOf(page: unknown): ReviewRow[] {
  if (!isObj(page) || !Array.isArray(page.rows)) return []
  const out: ReviewRow[] = []
  for (const r of page.rows) {
    if (!Array.isArray(r) || typeof r[0] !== 'string') continue
    const [rating, state, t, dur] = [num(r[1]), num(r[2]), num(r[3]), num(r[4])]
    if (rating === undefined || state === undefined || t === undefined || dur === undefined) continue
    out.push([r[0], rating, state, t, dur])
  }
  return out
}

const cmpTuple = (a: ReviewRow, b: ReviewRow): number => cmpNum(a[1], b[1]) || cmpNum(a[2], b[2]) || cmpNum(a[4], b[4])

/**
 * Set union keyed by cardId|tMs, sorted by (tMs, cardId). Two rows with the same key but different payloads keep the
 * smaller (rating, stateBefore, durMs), so the result never depends on the order.
 */
export function mergeReviews(stored?: unknown, incoming?: unknown): ReviewsChunk {
  const s: Obj = isObj(stored) ? stored : {}, i: Obj = isObj(incoming) ? incoming : {}
  const byKey = new Map<string, ReviewRow>()
  for (const r of [...rowsOf(s), ...rowsOf(i)]) {
    const k = r[0] + '|' + r[3]
    const prev = byKey.get(k)
    if (!prev || cmpTuple(r, prev) < 0) byKey.set(k, r)
  }
  const rows = [...byKey.values()].sort((a, b) => cmpNum(a[3], b[3]) || cmpStr(a[0], b[0]))
  // A chunk is one (deviceId, n); if the two disagree (should not happen) the smaller wins.
  const ids = [s, i].filter((p) => typeof p.deviceId === 'string' && p.deviceId !== '').map((p) => ({ d: p.deviceId as string, n: num(p.n) ?? 0 }))
  ids.sort((a, b) => cmpStr(a.d, b.d) || cmpNum(a.n, b.n))
  return { schema: mergedSchema(s, i, PAGE_SCHEMA), deviceId: ids[0]?.d ?? '', n: ids[0]?.n ?? 0, rows }
}
