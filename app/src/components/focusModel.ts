// Pure logic behind the Focus card (learners) and the Weekly lessons tool (admins). No React, no network.
import { MAX_FOCUS_LESSONS, compareLessonIds, parseLessonId } from '@shared/focus'
import type { BoardData, FocusSettings } from '../lib/leaderboard'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { WEEKLY } from '../lib/labels'
import { addDays, currentWeekUtc, isCurrentWeek, shortDate, xpText } from './leaderboardModel'

export { MAX_FOCUS_LESSONS }

/** "Book 2 · Lesson 3" for a lesson id ("2-3"). Anything unexpected is shown as it is. */
export function lessonLabel(id: string): string {
  const p = parseLessonId(id)
  return p ? `Book ${p.book} · Lesson ${p.lesson}` : id
}

/** The same label spoken plainly for screen readers (no middle dot). */
export function lessonLabelPlain(id: string): string {
  const p = parseLessonId(id)
  return p ? `Book ${p.book} lesson ${p.lesson}` : id
}

/** The guided-lesson entry for a lesson id, when the app has one. */
export const entryFor = (index: readonly LessonIndexEntry[], id: string): LessonIndexEntry | undefined => index.find((e) => e.id === id)

export interface BookGroup { book: number; lessons: LessonIndexEntry[] }
/** The lessons index grouped by book, in book and lesson order. */
export function booksOf(index: readonly LessonIndexEntry[]): BookGroup[] {
  const by = new Map<number, LessonIndexEntry[]>()
  for (const e of index) by.set(e.book, [...(by.get(e.book) ?? []), e])
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([book, lessons]) => ({ book, lessons: [...lessons].sort((a, b) => a.lesson - b.lesson) }))
}

export interface ToggleResult { lessons: string[]; /** True when the pick was refused because the limit is reached. */ refused: boolean }
/** Adds or removes a lesson. Adding past the limit is refused (nothing changes). Result stays in book/lesson order. */
export function toggleChapter(selected: readonly string[], id: string, max = MAX_FOCUS_LESSONS): ToggleResult {
  if (selected.includes(id)) return { lessons: selected.filter((x) => x !== id), refused: false }
  if (selected.length >= max) return { lessons: [...selected], refused: true }
  return { lessons: [...selected, id].sort(compareLessonIds), refused: false }
}

export interface FocusDraft { enabled: boolean; lessons: string[]; from: 'now' | 'next' }

/** The draft an admin starts from: what is saved now, starting this week. */
export const draftFromSettings = (s: FocusSettings): FocusDraft => ({ enabled: s.focus.enabled, lessons: [...s.focus.lessons], from: 'now' })

/** Whether Save makes sense: a switched-on focus needs 1 to 5 lessons, and an untouched draft needs no saving. */
export function canSaveFocus(draft: FocusDraft, saved: FocusSettings | null): boolean {
  if (draft.enabled && (draft.lessons.length < 1 || draft.lessons.length > MAX_FOCUS_LESSONS)) return false
  if (!saved) return false
  const same = draft.enabled === saved.focus.enabled && draft.lessons.join() === saved.focus.lessons.join()
  return !(same && draft.from === 'now')
}

/** The calm line shown after a save. */
export function savedMessage(group: string, draft: FocusDraft, now: number): string {
  if (!draft.enabled) return `Weekly lessons are off for ${group}. Past weeks keep their lessons.`
  const n = draft.lessons.length
  const when = draft.from === 'next' ? `from next week (${shortDate(addDays(currentWeekUtc(now), 7))})` : 'this week'
  return `${WEEKLY.saved} ${group} will see ${n === 1 ? 'this lesson' : `these ${n} lessons`} ${when}.`
}

/** A note about a change that is saved but not started yet. */
export function upcomingNote(s: FocusSettings | null): string {
  const u = s?.upcoming
  if (!u) return ''
  const when = shortDate(u.from)
  if (!u.enabled) return `Saved: the weekly lessons switch off on ${when}.`
  return `Saved: from ${when} the weekly lessons are ${u.lessons.map(lessonLabel).join(', ')}.`
}

/** The supportive line above a focus table. Never mentions losing, falling or time left. */
export function focusSupportLine(board: BoardData, now: number): string {
  const xp = board.me.xp
  if (!isCurrentWeek(board.week, now)) {
    const label = board.week === addDays(currentWeekUtc(now), -7) ? 'Last week' : `In the week of ${shortDate(board.week)}`
    return `${label} you earned ${xpText(xp)} in the focus lessons.`
  }
  if (xp === 0) return 'Practice a focus lesson and your focus XP starts here.'
  return `This week you have earned ${xpText(xp)} in the focus lessons.`
}

/** What the focus board counts, said once, plainly. */
export const FOCUS_EXPLAINER = 'Focus ranks the XP you earn this week in the focus lessons only. Reviews of words from those lessons count too.'

/** True when the focus view should be on offer for a group. */
export const focusOn = (g: { focus?: { enabled: boolean } } | undefined): boolean => g?.focus?.enabled === true

// ---- the Study tab carousel ---------------------------------------------------------------------------

export interface GroupFocusCard { id: string; name: string; lessons: string[] }

/** One card per group of the learner's that has its weekly lessons switched on: that group's lessons (valid ids, book/lesson order). Groups keep their own order. */
export function focusGroupsOf(groups: readonly { id: string; name: string; focus: { enabled: boolean; lessons: string[] } }[] | null | undefined): GroupFocusCard[] {
  const out: GroupFocusCard[] = []
  for (const g of groups ?? []) {
    if (!g.focus.enabled) continue
    const lessons = [...new Set(g.focus.lessons.filter((id) => parseLessonId(id)))].sort(compareLessonIds).slice(0, MAX_FOCUS_LESSONS)
    if (lessons.length) out.push({ id: g.id, name: g.name, lessons })
  }
  return out
}

/** A slide: 'focus:<group id>' (one per group), or one of the fixed ones. */
export type SlideId = `focus:${string}` | 'continue' | 'goal' | 'practice'
export const isFocusSlide = (s: SlideId): s is `focus:${string}` => s.startsWith('focus:')

/** Which slides the carousel shows, in order: one focus card per group that has one, "pick up where you left off", today's goal, then "practice a previous lesson" (only when a lesson is finished). */
export function slidesFor(o: { focus: readonly { id: string }[]; hasContinue: boolean; hasPractice?: boolean }): SlideId[] {
  const out: SlideId[] = o.focus.map((g) => `focus:${g.id}` as const)
  if (o.hasContinue) out.push('continue')
  out.push('goal')
  if (o.hasPractice) out.push('practice')
  return out
}

/** Rows shown on the "Practice a previous lesson" slide. */
export const PRACTICE_ROWS = 3
export interface PracticeRow { entry: LessonIndexEntry; pct: number }

/**
 * The finished guided lessons, lowest mastery first (ties in book/lesson order). `rows` is capped at `limit`; `total`
 * is how many there are, so the slide can offer "See all". Lessons without a guided entry cannot be launched and are left out.
 */
export function practiceRows(
  index: readonly LessonIndexEntry[], done: (e: LessonIndexEntry) => boolean, pctOf: (e: LessonIndexEntry) => number, limit = PRACTICE_ROWS,
): { rows: PracticeRow[]; total: number } {
  const all = index.filter(done).map((entry) => ({ entry, pct: pctOf(entry) }))
    .sort((a, b) => a.pct - b.pct || a.entry.book - b.entry.book || a.entry.lesson - b.entry.lesson)
  return { rows: all.slice(0, limit), total: all.length }
}

/** Index of the slide a scroll position rests on (clamped; 0 for a track with no width yet). */
export function slideAt(scrollLeft: number, slideWidth: number, count: number): number {
  if (!(slideWidth > 0) || count < 1) return 0
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / slideWidth)))
}
