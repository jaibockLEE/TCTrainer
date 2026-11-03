import { PAGE_SCHEMA, type LessonsPage, type SyncLesson } from '../pages'
import { mergePrefs, prefsEmpty } from './prefs'
import { canon, clone, cmpNum, cmpStr, isObj, maxNum, mergeExtras, mergeMaps, mergedSchema, num, type Obj } from './util'

const KNOWN = new Set(['lessonId', 'completedAt', 'runs', 'bestAccuracy', 'lastAccuracy', 'xpTotal', 'runsToday', 'missed'])

/** > 0 when `a` is the later run record: later completedAt, then (for a deterministic tie) the larger canonical text of what it carries. */
function laterRun(a: Obj, b: Obj): number {
  const ca = num(a.completedAt) ?? -Infinity, cb = num(b.completedAt) ?? -Infinity
  if (ca !== cb) return cmpNum(ca, cb)
  return cmpStr(canon([a.lastAccuracy, a.missed]), canon([b.lastAccuracy, b.missed]))
}

/** The later of two `{date, n}` (later date, else larger n). */
function laterToday(a: unknown, b: unknown): { date: string; n: number } | undefined {
  const ok = (v: unknown): v is { date: string; n: number } => isObj(v) && typeof v.date === 'string' && num(v.n) !== undefined
  const x = ok(a) ? a : undefined, y = ok(b) ? b : undefined
  if (!x || !y) {
    const r = x ?? y
    return r ? { date: r.date, n: r.n } : undefined
  }
  const r = x.date !== y.date ? (x.date > y.date ? x : y) : x.n >= y.n ? x : y
  return { date: r.date, n: r.n }
}

export function mergeLesson(a: Obj, b: Obj): Obj {
  const out: Obj = {}
  const id = typeof a.lessonId === 'string' ? a.lessonId : b.lessonId
  if (typeof id === 'string') out.lessonId = id
  for (const f of ['completedAt', 'runs', 'bestAccuracy', 'xpTotal'] as const) {
    const v = maxNum(a[f], b[f])
    if (v !== undefined) out[f] = v
  }
  const later = laterRun(a, b) >= 0 ? a : b
  const la = num(later.lastAccuracy)
  if (la !== undefined) out.lastAccuracy = la
  out.missed = isObj(later.missed) ? later.missed : {}
  const today = laterToday(a.runsToday, b.runsToday)
  if (today) out.runsToday = today
  mergeExtras(KNOWN, a, b, out)
  return clone(out)
}

/** runs/bestAccuracy/xpTotal/completedAt max; lastAccuracy + missed from the later completedAt; runsToday from the later date or larger n. */
export function mergeLessons(stored?: unknown, incoming?: unknown): LessonsPage {
  const s: Obj = isObj(stored) ? stored : {}, i: Obj = isObj(incoming) ? incoming : {}
  const out: LessonsPage = { schema: mergedSchema(s, i, PAGE_SCHEMA), lessons: mergeMaps(s.lessons, i.lessons, mergeLesson) as Record<string, SyncLesson> }
  // Synced preferences (lesson ticks, a few settings) ride on this page; absent on both sides: the page is unchanged.
  if (s.prefs !== undefined || i.prefs !== undefined) {
    const prefs = mergePrefs(s.prefs, i.prefs)
    if (!prefsEmpty(prefs)) out.prefs = prefs
  }
  return out
}
