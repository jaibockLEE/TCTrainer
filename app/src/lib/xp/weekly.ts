// Weekly XP goal and self-referenced comparison. Pure functions over DayRecord[] (weeks start on the
// local Monday and are handled as YYYY-MM-DD strings so DST never matters), plus a hook/loader.
// Tone rules: only compares the student with their own past, neutral labels, nothing negative for a
// missed week, and the goal is never changed by the app.
import { useEffect, useState } from 'react'
import { db, today, type DayRecord } from '../db'
import { getSettings, useSettings, type Settings } from '../settings'
import { addDays } from '../streak'
import { XP_CHANGED_EVENT } from './events'
import { tr } from '../i18n'

export const WEEKLY_PRESETS: readonly { id: 'gentle' | 'steady' | 'keen'; name: string; xp: number }[] = [
  { id: 'gentle', name: tr('Gentle', '輕鬆'), xp: 500 },
  { id: 'steady', name: tr('Steady', '穩定'), xp: 900 },
  { id: 'keen', name: tr('Keen', '積極'), xp: 1400 },
]

export const MIN_SUGGESTED_GOAL = 300
export const MAX_SUGGESTED_GOAL = 3000
export const DEFAULT_SUGGESTED_GOAL = 500
/** Below this share of the usual pace by this weekday the label stays 'Warming up'. */
export const ON_PACE_FROM = 0.8
/** Above this share of the usual pace the label is 'Beating your usual'. */
export const BEATING_ABOVE = 1.1

export interface WeekTotal {
  start: string
  xp: number
  activeDays: number
  /** 7 entries, Monday to Sunday. */
  daily: number[]
  isCurrent: boolean
}

const dateStr = (d: string | Date): string => (typeof d === 'string' ? d.slice(0, 10) : today(d))

/** 0 = Monday .. 6 = Sunday for a YYYY-MM-DD date (calendar arithmetic in UTC: no time zone or DST effects). */
function dayIndexOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
}

/** The local Monday (YYYY-MM-DD) of the week containing the given local date. */
export function weekStart(date: string | Date): string {
  const s = dateStr(date)
  return addDays(s, -dayIndexOf(s))
}

/** Oldest first, always `weeks` entries (empty weeks are zeros); the last is the current week. */
export function weeklyTotals(days: DayRecord[], now: Date, weeks = 8): WeekTotal[] {
  const byDate = new Map<string, number>()
  for (const d of days) byDate.set(d.date, (byDate.get(d.date) ?? 0) + Math.max(0, d.xp ?? 0))
  const current = weekStart(now)
  const out: WeekTotal[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const start = addDays(current, -7 * i)
    const daily = Array.from({ length: 7 }, (_, k) => byDate.get(addDays(start, k)) ?? 0)
    out.push({
      start,
      xp: daily.reduce((a, b) => a + b, 0),
      activeDays: daily.filter((x) => x > 0).length,
      daily,
      isCurrent: i === 0,
    })
  }
  return out
}

/** The most recent `n` completed (non-current) weeks that have any XP, oldest first. */
function recentCompleted(totals: WeekTotal[], n = 4): WeekTotal[] {
  return totals.filter((w) => !w.isCurrent && w.xp > 0).slice(-n)
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Median of the last 4 completed non-empty weeks, to the nearest 50, within 300..3000; 500 with no history. */
export function suggestWeeklyGoal(totals: WeekTotal[]): number {
  const weeks = recentCompleted(totals)
  if (!weeks.length) return DEFAULT_SUGGESTED_GOAL
  const rounded = Math.round(median(weeks.map((w) => w.xp)) / 50) * 50
  return Math.min(MAX_SUGGESTED_GOAL, Math.max(MIN_SUGGESTED_GOAL, rounded))
}

export type PaceState = 'warming-up' | 'on-pace' | 'beating'

export interface WeekComparison {
  state: PaceState
  label: string
  thisWeek: number
  avg4: number | null
  bestWeek: number
  bestWeekStart: string | null
  /** 0 = Monday .. 6 = Sunday. */
  dayIndex: number
  expectedByNow: number | null
  yourDay: number
}

const LABELS: Record<PaceState, string> = {
  'warming-up': 'Warming up',
  'on-pace': 'On pace',
  beating: 'Beating your usual',
}

export function compareWeek(totals: WeekTotal[], now: Date): WeekComparison {
  const dayIndex = dayIndexOf(today(now))
  const current = totals.find((w) => w.isCurrent) ?? totals[totals.length - 1]
  const thisWeek = current?.xp ?? 0
  const yourDay = current ? current.daily.slice(0, dayIndex + 1).reduce((a, b) => a + b, 0) : 0
  const past = recentCompleted(totals)
  let best = 0
  let bestWeekStart: string | null = null
  for (const w of totals) if (w.xp > best) { best = w.xp; bestWeekStart = w.start }
  const base = { thisWeek, bestWeek: best, bestWeekStart, dayIndex, yourDay }
  if (!past.length) {
    return { ...base, state: 'warming-up', label: 'Your first weeks set your usual pace', avg4: null, expectedByNow: null }
  }
  const avg4 = mean(past.map((w) => w.xp))
  const expectedByNow = mean(past.map((w) => w.daily.slice(0, dayIndex + 1).reduce((a, b) => a + b, 0)))
  const state: PaceState = yourDay < ON_PACE_FROM * expectedByNow ? 'warming-up'
    : yourDay > BEATING_ABOVE * expectedByNow ? 'beating' : 'on-pace'
  return { ...base, state, label: LABELS[state], avg4, expectedByNow }
}

export interface PersonalBests {
  bestDayXp: number
  bestDayDate: string | null
  bestWeekXp: number
  bestWeekStart: string | null
}

/** Best single day and best week over all history (earliest wins a tie). */
export function personalBests(days: DayRecord[]): PersonalBests {
  let bestDayXp = 0
  let bestDayDate: string | null = null
  const weeks = new Map<string, number>()
  for (const d of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const xp = Math.max(0, d.xp ?? 0)
    if (xp > bestDayXp) { bestDayXp = xp; bestDayDate = d.date }
    if (xp > 0) { const w = weekStart(d.date); weeks.set(w, (weeks.get(w) ?? 0) + xp) }
  }
  let bestWeekXp = 0
  let bestWeekStart: string | null = null
  for (const [start, xp] of [...weeks].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (xp > bestWeekXp) { bestWeekXp = xp; bestWeekStart = start }
  }
  return { bestDayXp, bestDayDate, bestWeekXp, bestWeekStart }
}

/** Progress toward the goal; can exceed 1. 0 when there is no usable goal. */
export function goalFraction(xp: number, goal: number): number {
  return goal > 0 ? Math.max(0, xp) / goal : 0
}

export function goalState(xp: number, goal: number): 'building' | 'met' {
  return goal > 0 && xp >= goal ? 'met' : 'building'
}

export interface WeekRecap {
  weekStart: string
  xp: number
  /** 1 = best of all weeks with data. */
  rankAmongWeeks: number
  ofWeeks: number
  vsAverage: 'above' | 'near' | 'below' | null
}

/**
 * Recap of the previous completed week (null when it had no XP). Ranks it among the completed weeks
 * with data in `totals`; vsAverage compares it with up to 4 non-empty weeks before it
 * (above > 110%, below < 90%, otherwise near; null when there are none).
 */
export function recapFor(totals: WeekTotal[], now: Date): WeekRecap | null {
  const prevStart = addDays(weekStart(now), -7)
  const idx = totals.findIndex((w) => w.start === prevStart)
  if (idx < 0 || totals[idx].xp <= 0) return null
  const week = totals[idx]
  const data = totals.filter((w) => w.start <= prevStart && w.xp > 0)
  const earlier = data.filter((w) => w.start < prevStart).slice(-4)
  let vsAverage: WeekRecap['vsAverage'] = null
  if (earlier.length) {
    const avg = mean(earlier.map((w) => w.xp))
    vsAverage = week.xp > 1.1 * avg ? 'above' : week.xp < 0.9 * avg ? 'below' : 'near'
  }
  return {
    weekStart: prevStart,
    xp: week.xp,
    rankAmongWeeks: 1 + data.filter((w) => w.xp > week.xp).length,
    ofWeeks: data.length,
    vsAverage,
  }
}

/** Whether to show the one-time goal prompt: no goal yet, card not hidden, not dismissed this week. */
export function shouldPromptForGoal(
  s: Pick<Settings, 'weeklyXpGoal' | 'showWeekly' | 'showXp' | 'weeklyPromptDismissed'>,
  now: Date,
): boolean {
  return s.weeklyXpGoal == null && s.showWeekly && s.showXp && s.weeklyPromptDismissed !== weekStart(now)
}

export interface WeeklyView {
  totals: WeekTotal[]
  goal: number | null
  suggestion: number
  compare: WeekComparison
  bests: PersonalBests
  recap: WeekRecap | null
  /** Goal chosen and this week's XP has reached it. */
  met: boolean
  /** The student hid the weekly card (or XP altogether). */
  hidden: boolean
  /** Show the one-time goal prompt. */
  promptGoal: boolean
}

export function buildWeekly(days: DayRecord[], settings: Settings, now: Date): WeeklyView {
  const totals = weeklyTotals(days, now)
  const goal = settings.weeklyXpGoal
  const compare = compareWeek(totals, now)
  return {
    totals,
    goal,
    suggestion: suggestWeeklyGoal(totals),
    compare,
    bests: personalBests(days),
    recap: recapFor(totals, now),
    met: goal != null && goalState(compare.thisWeek, goal) === 'met',
    hidden: !settings.showWeekly || !settings.showXp,
    promptGoal: shouldPromptForGoal(settings, now),
  }
}

export async function loadWeekly(now = new Date()): Promise<WeeklyView> {
  return buildWeekly(await db.days.toArray(), getSettings(), now)
}

/** Weekly view, null while loading; refreshes on XP changes, settings changes and when the tab returns. */
export function useWeekly(): WeeklyView | null {
  const settings = useSettings()
  const [days, setDays] = useState<DayRecord[] | null>(null)
  const [stamp, setStamp] = useState(0)
  useEffect(() => {
    let live = true
    const load = () => { db.days.toArray().then((d) => { if (live) { setDays(d); setStamp(Date.now()) } }).catch(() => {}) }
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    load()
    window.addEventListener(XP_CHANGED_EVENT, load)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      window.removeEventListener(XP_CHANGED_EVENT, load)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  if (!days) return null
  return buildWeekly(days, settings, new Date(stamp))
}
