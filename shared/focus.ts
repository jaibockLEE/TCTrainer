/**
 * Per-chapter ("Focus") leaderboard: the pieces the app and the Worker share. Pure and DOM/Node free.
 * A chapter is a textbook lesson; its id is the app's lessonKey(book, lesson), e.g. "2-3" (Book 2 Lesson 3).
 * Design: research/chapter-leaderboard-design.md.
 */
import { maxPlausibleDayXp, type DayXpLimits } from './plausibility'

/** Most chapters a group's focus can name. */
export const MAX_FOCUS_LESSONS = 5
/** Most distinct lessons one day record may attribute XP to (a sanity bound for synced data). */
export const MAX_LESSONS_PER_DAY = 40
/** Superseded focus settings older than this many weeks are pruned when an admin saves. */
export const FOCUS_HISTORY_WEEKS = 12

const LESSON_ID = /^[1-9]\d?-[1-9]\d?$/
const WORD_ID = /^b([1-9]\d?)-([1-9]\d?)-\d+$/

/** True for an id like "2-3" (book 1-99, lesson 1-99). */
export const isLessonId = (s: unknown): s is string => typeof s === 'string' && LESSON_ID.test(s)

/** The lesson a word id belongs to ("b2-3-7" -> "2-3"), or null for anything else. */
export function lessonOfWordId(wordId: string): string | null {
  const m = WORD_ID.exec(wordId)
  return m ? `${m[1]}-${m[2]}` : null
}

/** Book and lesson numbers of a lesson id. */
export function parseLessonId(id: string): { book: number; lesson: number } | null {
  if (!isLessonId(id)) return null
  const [b, l] = id.split('-').map(Number) as [number, number]
  return { book: b, lesson: l }
}

/** Book then lesson order. */
export const compareLessonIds = (a: string, b: string): number => {
  const x = parseLessonId(a), y = parseLessonId(b)
  if (!x || !y) return a < b ? -1 : a > b ? 1 : 0
  return x.book - y.book || x.lesson - y.lesson
}

/**
 * A focus list from untrusted input: valid ids only, de-duplicated, in book/lesson order. `ok` is false when
 * anything was malformed or there were more than MAX_FOCUS_LESSONS (the server refuses rather than dropping silently).
 */
export function normaliseFocusLessons(input: unknown): { ok: boolean; lessons: string[] } {
  if (!Array.isArray(input)) return { ok: false, lessons: [] }
  const set = new Set<string>()
  let ok = input.length <= MAX_FOCUS_LESSONS * 4
  for (const x of input.slice(0, MAX_FOCUS_LESSONS * 4)) {
    if (isLessonId(x)) set.add(x)
    else ok = false
  }
  const lessons = [...set].sort(compareLessonIds)
  if (lessons.length > MAX_FOCUS_LESSONS) ok = false
  return { ok, lessons: lessons.slice(0, MAX_FOCUS_LESSONS) }
}

export interface FocusSetting {
  enabled: boolean
  /** Lesson ids, book/lesson order. Empty when disabled. */
  lessons: string[]
}

/** One day's per-lesson XP after cleaning and clamping (see clampDayLessonXp). Keys are lesson ids. */
export type LessonXp = Record<string, number>

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

/**
 * The per-lesson XP of one day, made safe to rank by:
 *  - only valid lesson ids, integers >= 0, each at most the plausible maximum for a day;
 *  - at most MAX_LESSONS_PER_DAY lessons (the largest are kept);
 *  - the sum never exceeds `dayXp` (the day's own, already clamped, XP): when it would, every value is scaled
 *    down proportionally and rounded down, so focus XP can never exceed the learner's XP for that day.
 * Deterministic (keys are processed in sorted order).
 */
export function clampDayLessonXp(by: unknown, dayXp: number, limits: Partial<DayXpLimits> = {}): LessonXp {
  const out: LessonXp = {}
  if (!by || typeof by !== 'object' || Array.isArray(by)) return out
  const max = maxPlausibleDayXp(limits)
  const cap = Math.max(0, Math.min(max, Math.floor(num(dayXp))))
  let entries: [string, number][] = []
  for (const k of Object.keys(by).sort()) {
    if (!isLessonId(k)) continue
    const v = Math.min(max, Math.max(0, Math.round(num((by as Record<string, unknown>)[k]))))
    if (v > 0) entries.push([k, v])
  }
  if (entries.length > MAX_LESSONS_PER_DAY) {
    entries = entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_LESSONS_PER_DAY).sort((a, b) => (a[0] < b[0] ? -1 : 1))
  }
  const total = entries.reduce((s, [, v]) => s + v, 0)
  for (const [k, v] of entries) {
    const scaled = total > cap ? Math.floor((v * cap) / total) : v
    if (scaled > 0) out[k] = scaled
  }
  return out
}
