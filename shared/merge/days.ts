import { PAGE_SCHEMA, type DaysPage, type SyncDay } from '../pages'
import { clone, isObj, maxMaps, maxNum, mergeExtras, mergeMaps, mergedSchema, unionStrings, type Obj } from './util'

const KNOWN = new Set(['date', 'answers', 'finished', 'rule', 'complete', 'xp', 'xpBy', 'xpByLesson', 'xpBackfill', 'lessonMs', 'lessonRuns'])

/** true if either is true, else false if either is false, else undefined. */
function orBool(a: unknown, b: unknown): boolean | undefined {
  if (a === true || b === true) return true
  if (a === false || b === false) return false
  return undefined
}

export function mergeDay(a: Obj, b: Obj): Obj {
  const out: Obj = {}
  const date = typeof a.date === 'string' ? (typeof b.date === 'string' && b.date < a.date ? b.date : a.date) : b.date
  if (typeof date === 'string') out.date = date
  out.answers = maxMaps(a.answers, b.answers) ?? {}
  out.finished = unionStrings(a.finished, b.finished)
  const rule = maxNum(a.rule, b.rule)
  if (rule !== undefined) out.rule = rule
  const complete = orBool(a.complete, b.complete)
  if (complete !== undefined) out.complete = complete
  const xpBy = maxMaps(a.xpBy, b.xpBy)
  if (xpBy) out.xpBy = xpBy
  // Per-lesson XP (focus leaderboard): per-key max, so a repeated or reordered sync never adds twice.
  const xpByLesson = maxMaps(a.xpByLesson, b.xpByLesson)
  if (xpByLesson) out.xpByLesson = xpByLesson
  // xp = max(own xp, sum of the per-source maxima): a day's total can't be below what its sources add up to.
  let xp = maxNum(a.xp, b.xp)
  if (xpBy) xp = Math.max(xp ?? 0, Object.values(xpBy).reduce((s, v) => s + v, 0))
  if (xp !== undefined) out.xp = xp
  const backfill = orBool(a.xpBackfill, b.xpBackfill)
  if (backfill !== undefined) out.xpBackfill = backfill
  const ms = maxNum(a.lessonMs, b.lessonMs)
  if (ms !== undefined) out.lessonMs = ms
  const runs = maxNum(a.lessonRuns, b.lessonRuns)
  if (runs !== undefined) out.lessonRuns = runs
  mergeExtras(KNOWN, a, b, out)
  return clone(out)
}

/** Per date: numeric fields max, `finished` union, `complete` OR, xp = max(xp, sum(xpBy)). */
export function mergeDays(stored?: unknown, incoming?: unknown): DaysPage {
  const s: Obj = isObj(stored) ? stored : {}, i: Obj = isObj(incoming) ? incoming : {}
  const ms = [s.month, i.month].filter((m): m is string => typeof m === 'string' && m !== '').sort()
  return {
    schema: mergedSchema(s, i, PAGE_SCHEMA),
    month: ms[0] ?? '',
    days: mergeMaps(s.days, i.days, mergeDay) as Record<string, SyncDay>,
  }
}
