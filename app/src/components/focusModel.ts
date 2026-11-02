// Pure logic behind the Focus card (learners) and the Weekly focus tool (admins). No React, no network.
import { MAX_FOCUS_LESSONS, compareLessonIds, parseLessonId } from '@shared/focus'
import type { BoardData, FocusSettings } from '../lib/leaderboard'
import type { LessonIndexEntry } from '../lib/lesson/load'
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
/** Adds or removes a chapter. Adding past the limit is refused (nothing changes). Result stays in book/lesson order. */
export function toggleChapter(selected: readonly string[], id: string, max = MAX_FOCUS_LESSONS): ToggleResult {
  if (selected.includes(id)) return { lessons: selected.filter((x) => x !== id), refused: false }
  if (selected.length >= max) return { lessons: [...selected], refused: true }
  return { lessons: [...selected, id].sort(compareLessonIds), refused: false }
}

export interface FocusDraft { enabled: boolean; lessons: string[]; from: 'now' | 'next' }

/** The draft an admin starts from: what is saved now, starting this week. */
export const draftFromSettings = (s: FocusSettings): FocusDraft => ({ enabled: s.focus.enabled, lessons: [...s.focus.lessons], from: 'now' })

/** Whether Save makes sense: a switched-on focus needs 1 to 5 chapters, and an untouched draft needs no saving. */
export function canSaveFocus(draft: FocusDraft, saved: FocusSettings | null): boolean {
  if (draft.enabled && (draft.lessons.length < 1 || draft.lessons.length > MAX_FOCUS_LESSONS)) return false
  if (!saved) return false
  const same = draft.enabled === saved.focus.enabled && draft.lessons.join() === saved.focus.lessons.join()
  return !(same && draft.from === 'now')
}

/** The calm line shown after a save. */
export function savedMessage(group: string, draft: FocusDraft, now: number): string {
  if (!draft.enabled) return `Weekly focus is off for ${group}. Past weeks keep their focus.`
  const n = draft.lessons.length
  const when = draft.from === 'next' ? `from next week (${shortDate(addDays(currentWeekUtc(now), 7))})` : 'this week'
  return `Focus saved. ${group} will see ${n === 1 ? 'this chapter' : `these ${n} chapters`} ${when}.`
}

/** A note about a change that is saved but not started yet. */
export function upcomingNote(s: FocusSettings | null): string {
  const u = s?.upcoming
  if (!u) return ''
  const when = shortDate(u.from)
  if (!u.enabled) return `Saved: the focus switches off on ${when}.`
  return `Saved: from ${when} the focus is ${u.lessons.map(lessonLabel).join(', ')}.`
}

/** The supportive line above a focus table. Never mentions losing, falling or time left. */
export function focusSupportLine(board: BoardData, now: number): string {
  const xp = board.me.xp
  if (!isCurrentWeek(board.week, now)) {
    const label = board.week === addDays(currentWeekUtc(now), -7) ? 'Last week' : `In the week of ${shortDate(board.week)}`
    return `${label} you earned ${xpText(xp)} in the focus chapters.`
  }
  if (xp === 0) return 'Practise a focus chapter and your focus XP starts here.'
  return `This week you have earned ${xpText(xp)} in the focus chapters.`
}

/** What the focus board counts, said once, plainly. */
export const FOCUS_EXPLAINER = 'Focus ranks the XP you earn this week in the focus chapters only. Reviews of words from those chapters count too.'

/** True when the focus view should be on offer for a group. */
export const focusOn = (g: { focus?: { enabled: boolean } } | undefined): boolean => g?.focus?.enabled === true
