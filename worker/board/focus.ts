// Group focus settings (the weekly "practise these chapters" list). One row per change in group_focus, keyed by the
// Monday it applies from; the setting in force for a week is the row with the greatest week <= that week. Pure
// resolution functions plus thin queries. See research/chapter-leaderboard-design.md.
import { FOCUS_HISTORY_WEEKS, MAX_FOCUS_LESSONS, normaliseFocusLessons, type FocusSetting } from '../../shared'
import type { Db } from '../db'
import { addDaysStr } from './scores'

export interface FocusRow {
  group_id: string
  week: string
  enabled: number
  lessons: string
}

/** The setting in force for a week, and the Monday it started to apply (null when nothing was ever set). */
export interface EffectiveFocus extends FocusSetting {
  from: string | null
}

export const NO_FOCUS: EffectiveFocus = { enabled: false, lessons: [], from: null }

function parseLessons(text: string): string[] {
  try {
    return normaliseFocusLessons(JSON.parse(text)).lessons
  } catch {
    return []
  }
}

/**
 * The focus in force for `week` from one group's rows (any order): the row with the greatest `week <= week`.
 * Switched off, never set, or enabled with no lessons all give `enabled: false`.
 */
export function effectiveFocus(rows: readonly FocusRow[], week: string): EffectiveFocus {
  let best: FocusRow | null = null
  for (const r of rows) if (r.week <= week && (!best || r.week > best.week)) best = r
  if (!best) return NO_FOCUS
  const lessons = parseLessons(best.lessons)
  return { enabled: best.enabled === 1 && lessons.length > 0, lessons, from: best.week }
}

/** A change that is saved but starts after `week` (so far only "from next week"), or null. */
export function upcomingFocus(rows: readonly FocusRow[], week: string): EffectiveFocus | null {
  let next: FocusRow | null = null
  for (const r of rows) if (r.week > week && (!next || r.week < next.week)) next = r
  if (!next) return null
  const lessons = parseLessons(next.lessons)
  return { enabled: next.enabled === 1 && lessons.length > 0, lessons, from: next.week }
}

/** All focus rows of the given groups (one query). A missing table (migration 0006 not applied yet) reads as no focus. */
export async function loadFocusRows(db: Db, groupIds: readonly string[]): Promise<Map<string, FocusRow[]>> {
  const out = new Map<string, FocusRow[]>()
  if (groupIds.length === 0) return out
  try {
    const r = await db
      .prepare(`SELECT group_id, week, enabled, lessons FROM group_focus WHERE group_id IN (${groupIds.map(() => '?').join(',')})`)
      .bind(...groupIds)
      .all<FocusRow>()
    for (const row of r.results) {
      const list = out.get(row.group_id)
      if (list) list.push(row)
      else out.set(row.group_id, [row])
    }
  } catch {
    console.warn('board: group_focus unreadable (is migration 0006 applied?)')
  }
  return out
}

/**
 * Removes a user's per-lesson weekly XP and the focus settings of the groups they own. Called before the other deletes
 * of an account / leaderboard-data deletion. Best effort on purpose: if migration 0006 is not applied there is nothing
 * to remove, and the deletion must still go through.
 */
export async function purgeFocusData(db: Db, userId: string): Promise<void> {
  try {
    await db.batch([
      db.prepare('DELETE FROM user_lesson_weeks WHERE user_id = ?').bind(userId),
      db.prepare('DELETE FROM group_focus WHERE group_id IN (SELECT id FROM groups WHERE owner_id = ?)').bind(userId),
    ])
  } catch {
    console.warn('board: focus data not purged (is migration 0006 applied?)')
  }
}

/** Retention: per-lesson weekly rows are kept as long as weekly scores (8 weeks). */
export async function pruneLessonWeeks(db: Db, before: number): Promise<void> {
  try {
    await db.prepare('DELETE FROM user_lesson_weeks WHERE updated < ?').bind(before).run()
  } catch {
    console.warn('board: lesson weeks not pruned (is migration 0006 applied?)')
  }
}

export type FocusParse = { ok: true; enabled: boolean; lessons: string[]; from: 'now' | 'next' } | { ok: false; message: string }

/** Validates the body of PUT /focus. */
export function parseFocusBody(body: Record<string, unknown>): FocusParse {
  if (typeof body.enabled !== 'boolean') return { ok: false, message: 'enabled must be true or false' }
  const from = body.from === undefined ? 'now' : body.from
  if (from !== 'now' && from !== 'next') return { ok: false, message: 'from must be "now" or "next"' }
  const parsed = normaliseFocusLessons(body.lessons === undefined ? [] : body.lessons)
  if (body.enabled) {
    if (!parsed.ok) return { ok: false, message: `Pick between 1 and ${MAX_FOCUS_LESSONS} chapters` }
    if (parsed.lessons.length === 0) return { ok: false, message: 'Pick at least one chapter' }
  }
  // A switched-off setting keeps its list when valid (so the admin can switch it back on), else an empty one.
  return { ok: true, enabled: body.enabled, lessons: parsed.ok ? parsed.lessons : [], from }
}

/** The Monday a change applies from. */
export const focusStartWeek = (currentWeek: string, from: 'now' | 'next'): string => (from === 'now' ? currentWeek : addDaysStr(currentWeek, 7))

/** Saves a focus change (replacing a change already saved for the same Monday) and prunes history older than 12 weeks. */
export async function saveFocus(db: Db, groupId: string, startWeek: string, enabled: boolean, lessons: string[], currentWeek: string, now: number): Promise<void> {
  const cutoff = addDaysStr(currentWeek, -7 * FOCUS_HISTORY_WEEKS)
  await db.batch([
    db
      .prepare(
        `INSERT INTO group_focus (group_id, week, enabled, lessons, updated) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(group_id, week) DO UPDATE SET enabled = excluded.enabled, lessons = excluded.lessons, updated = excluded.updated`,
      )
      .bind(groupId, startWeek, enabled ? 1 : 0, JSON.stringify(lessons), now),
    // Keep the row in force at the cutoff and everything after it; older, superseded rows go.
    db
      .prepare('DELETE FROM group_focus WHERE group_id = ? AND week < (SELECT MAX(week) FROM group_focus WHERE group_id = ? AND week <= ?)')
      .bind(groupId, groupId, cutoff),
  ])
}
