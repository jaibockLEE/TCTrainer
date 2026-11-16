// Pure view helpers for the Progress screen and the Home weekly card: chart scales, geometry, labels and
// table rows. No React, no storage. Wording is neutral: no shaming, no loss framing, no urgency.
import { isZh, tr } from '../lib/i18n'
import { WEEKDAY_LABELS, monthDay } from '../lib/l10n/study'

/** The parts of a WeekTotal the view needs. `start` is the local Monday (YYYY-MM-DD string or a Date). */
export interface WeekLike {
  start: string | Date
  xp: number
  activeDays: number
  daily: number[]
  isCurrent: boolean
}

export const formatXp = (n: number): string => Math.round(Number.isFinite(n) ? n : 0).toLocaleString('en-US')

export function ordinal(n: number): string {
  const r100 = n % 100
  if (r100 >= 11 && r100 <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

export const WEEKDAYS = WEEKDAY_LABELS

/** Local date parts of a YYYY-MM-DD string or a Date. */
function parts(d: string | Date): { y: number; m: number; d: number } {
  if (d instanceof Date) return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() }
  const [y, m, day] = d.slice(0, 10).split('-').map(Number)
  return { y, m: (m || 1) - 1, d: day || 1 }
}

/** "Oct 26" for a week starting that day. */
export function weekLabel(start: string | Date): string {
  const p = parts(start)
  return monthDay(p.m, p.d)
}

/** "week of Oct 26" for text and the table. */
export function weekName(start: string | Date): string {
  return tr(`Week of ${weekLabel(start)}`, `${weekLabel(start)}那週`)
}

/** Rounds up to a "nice" axis maximum with evenly spaced ticks (0 included): one scale for bars, goal line and labels. */
export function niceScale(maxValue: number, wanted = 4): { top: number; step: number; ticks: number[] } {
  const max = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 100
  const raw = max / Math.max(1, wanted)
  const pow = 10 ** Math.floor(Math.log10(raw))
  const f = raw / pow
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow
  const top = Math.ceil(max / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(Math.round(v * 100) / 100)
  return { top, step, ticks }
}

export interface Box { width: number; height: number; left: number; right: number; top: number; bottom: number }
export const CHART_BOX: Box = { width: 320, height: 190, left: 40, right: 8, top: 10, bottom: 28 }

/** y pixel for a value on a scale from 0 to `top`. */
export function yFor(value: number, top: number, box: Box = CHART_BOX): number {
  const inner = box.height - box.top - box.bottom
  const v = Math.min(Math.max(value, 0), top)
  return box.top + inner - (top > 0 ? (v / top) * inner : 0)
}

export interface BarGeom { x: number; y: number; width: number; height: number; label: string; xp: number; current: boolean; cx: number }

export interface BarChartModel {
  box: Box
  top: number
  ticks: { value: number; y: number; label: string }[]
  bars: BarGeom[]
  goalY: number | null
}

/** Geometry of the weekly bars. A zero week keeps a 2px stub so it still reads as a week. */
export function barChartModel(weeks: WeekLike[], goal: number | null, box: Box = CHART_BOX): BarChartModel {
  const maxXp = Math.max(0, ...weeks.map((w) => w.xp), goal ?? 0)
  const { top, ticks } = niceScale(maxXp)
  const n = Math.max(1, weeks.length)
  const inner = box.width - box.left - box.right
  const slot = inner / n
  const barW = Math.min(30, slot * 0.64)
  const base = yFor(0, top, box)
  const bars = weeks.map((w, i) => {
    const y = yFor(w.xp, top, box)
    const height = w.xp > 0 ? Math.max(2, base - y) : 2
    const cx = box.left + slot * i + slot / 2
    return { x: cx - barW / 2, y: base - height, width: barW, height, label: isZh ? `${parts(w.start).m + 1}/${parts(w.start).d}` : weekLabel(w.start), xp: w.xp, current: w.isCurrent, cx }
  })
  return {
    box, top,
    ticks: ticks.map((v) => ({ value: v, y: yFor(v, top, box), label: formatXp(v) })),
    bars,
    goalY: goal && goal > 0 ? yFor(goal, top, box) : null,
  }
}

export interface TableRow { week: string; xp: string; activeDays: string; note: string }

/** Rows of the screen-reader table that mirrors the bar chart. */
export function tableRows(weeks: WeekLike[], goal: number | null): TableRow[] {
  return weeks.map((w) => ({
    week: weekName(w.start),
    xp: `${formatXp(w.xp)} XP`,
    activeDays: tr(`${w.activeDays} of 7`, `7 天中 ${w.activeDays} 天`),
    note: [w.isCurrent ? tr('this week, still going', '本週，還在進行') : '', goal && w.xp >= goal ? tr('goal reached', '達到目標') : ''].filter(Boolean).join(tr(', ', '，')),
  }))
}

/** One sentence describing the whole bar chart, for the figure label. */
export function chartSummary(weeks: WeekLike[], goal: number | null): string {
  const best = weeks.reduce((m, w) => (w.xp > m.xp ? w : m), weeks[0] ?? { xp: 0, start: '' })
  const base = tr(`XP per week for the last ${weeks.length} weeks.`, `最近 ${weeks.length} 週每週的 XP。`)
  const top = best && best.xp > 0
    ? tr(` Most: ${formatXp(best.xp)} XP, week of ${weekLabel(best.start)}.`, `最多：${formatXp(best.xp)} XP，${weekLabel(best.start)}那週。`)
    : tr(' No XP yet.', '還沒有 XP。')
  return base + top + (goal ? tr(` Weekly goal ${formatXp(goal)} XP.`, `每週目標 ${formatXp(goal)} XP。`) : '')
}

// ---------------------------------------------------------------------------------- past self

export type Pace = 'warming-up' | 'on-pace' | 'beating'

export function paceLabel(state: Pace): string {
  return state === 'beating' ? tr('Beating your usual', '比平常更好') : state === 'on-pace' ? tr('On pace', '跟平常一樣') : tr('Warming up', '暖身中')
}

/** "This week 410 XP · by this day you usually have 380" (no second half until there is history). */
export function compareLine(thisWeek: number, expectedByNow: number | null): string {
  const a = tr(`This week ${formatXp(thisWeek)} XP`, `本週 ${formatXp(thisWeek)} XP`)
  return expectedByNow === null ? a : tr(`${a} · by this day you usually have ${formatXp(expectedByNow)}`, `${a} · 平常到這一天大約有 ${formatXp(expectedByNow)}`)
}

export function cumulative(values: number[]): number[] {
  let s = 0
  return values.map((v) => (s += Math.max(0, v || 0)))
}

/** Average XP for each weekday over up to `weeks` finished weeks; null with no finished week. */
export function averageDaily(totals: WeekLike[], weeks = 4): number[] | null {
  const past = totals.filter((w) => !w.isCurrent).slice(-weeks)
  if (!past.length) return null
  return Array.from({ length: 7 }, (_, i) => past.reduce((s, w) => s + (w.daily[i] ?? 0), 0) / past.length)
}

export interface LineChartModel {
  box: Box
  top: number
  ticks: { value: number; y: number; label: string }[]
  xLabels: { x: number; label: string }[]
  /** Points of this week up to today (inclusive). */
  mine: { x: number; y: number }[]
  /** Points of the 4-week average for all 7 days, or null. */
  usual: { x: number; y: number }[] | null
  /** The 'today' marker point. */
  now: { x: number; y: number } | null
  mineLabel: string
  usualLabel: string
}

export const LINE_BOX: Box = { width: 320, height: 170, left: 40, right: 12, top: 10, bottom: 26 }

/** Two lines on one scale: this week's running total (to today) and the running total of your usual week. */
export function lineChartModel(thisWeek: WeekLike | undefined, totals: WeekLike[], dayIndex: number, box: Box = LINE_BOX): LineChartModel {
  const mineCum = cumulative(thisWeek?.daily ?? [])
  const di = Math.min(6, Math.max(0, dayIndex))
  const avg = averageDaily(totals)
  const usualCum = avg ? cumulative(avg) : null
  const { top, ticks } = niceScale(Math.max(0, ...mineCum, ...(usualCum ?? [0])), 3)
  const inner = box.width - box.left - box.right
  const x = (i: number) => box.left + (inner * i) / 6
  const mine = mineCum.slice(0, di + 1).map((v, i) => ({ x: x(i), y: yFor(v, top, box) }))
  const usual = usualCum ? usualCum.map((v, i) => ({ x: x(i), y: yFor(v, top, box) })) : null
  return {
    box, top,
    ticks: ticks.map((v) => ({ value: v, y: yFor(v, top, box), label: formatXp(v) })),
    xLabels: WEEKDAYS.map((d, i) => ({ x: x(i), label: d })),
    mine, usual, now: mine.length ? mine[mine.length - 1] : null,
    mineLabel: tr(`This week: ${formatXp(mineCum[di] ?? 0)} XP so far`, `本週：目前 ${formatXp(mineCum[di] ?? 0)} XP`),
    usualLabel: usualCum
      ? tr(`Your usual week: ${formatXp(Math.round(usualCum[di] ?? 0))} XP by this day, ${formatXp(Math.round(usualCum[6]))} XP by Sunday`,
        `你平常的一週：到這一天 ${formatXp(Math.round(usualCum[di] ?? 0))} XP，到週日 ${formatXp(Math.round(usualCum[6]))} XP`)
      : '',
  }
}

export const pointsAttr = (pts: { x: number; y: number }[]): string => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')

// ---------------------------------------------------------------------------------- recap and goal

export interface RecapLike { xp: number; rankAmongWeeks: number; ofWeeks: number; vsAverage: 'above' | 'near' | 'below' | null }

/** "Last week: 1,020 XP, your 3rd best of 9 weeks". Below-average is not mentioned (no negative framing). */
export function recapText(r: RecapLike): string {
  const head = tr(`Last week: ${formatXp(r.xp)} XP`, `上週：${formatXp(r.xp)} XP`)
  if (r.ofWeeks < 2 || r.xp <= 0) return head
  if (r.rankAmongWeeks === 1) return tr(`${head}, your best of ${r.ofWeeks} weeks`, `${head}，是 ${r.ofWeeks} 週裡最好的一週`)
  const rank = tr(`${head}, your ${ordinal(r.rankAmongWeeks)} best of ${r.ofWeeks} weeks`, `${head}，在 ${r.ofWeeks} 週裡排第 ${r.rankAmongWeeks}`)
  return r.vsAverage === 'above' ? tr(`${rank}, above your usual`, `${rank}，比平常好`) : r.vsAverage === 'near' ? tr(`${rank}, close to your usual`, `${rank}，跟平常差不多`) : rank
}

/** Custom goal input: whole numbers 100..5000 in steps of 50. null when not a usable number. */
export const GOAL_MIN = 100
export const GOAL_MAX = 5000
export const GOAL_STEP = 50
export function parseCustomGoal(raw: string): number | null {
  const n = Number(raw.trim())
  if (!raw.trim() || !Number.isFinite(n)) return null
  const rounded = Math.round(n / GOAL_STEP) * GOAL_STEP
  return Math.min(GOAL_MAX, Math.max(GOAL_MIN, rounded))
}

export const PRESET_NAMES = ['gentle', 'steady', 'keen'] as const

/** Which preset (if any) equals the goal. */
export function presetFor(goal: number | null, presets: readonly { id: string; xp: number }[]): string | null {
  return presets.find((p) => p.xp === goal)?.id ?? null
}

export type WeeklyCardKind = 'hidden' | 'prompt' | 'building' | 'met'

export function weeklyCardKind(v: { goal: number | null; met: boolean; hidden: boolean } | null): WeeklyCardKind {
  if (!v || v.hidden) return 'hidden'
  if (v.goal === null) return 'prompt'
  return v.met ? 'met' : 'building'
}

/** "Weekly goal: 420 of 900 XP" for the end-of-lesson screen. */
export function goalLine(xp: number, goal: number): string {
  return tr(`Weekly goal: ${formatXp(Math.min(xp, goal))} of ${formatXp(goal)} XP`, `每週目標：${formatXp(Math.min(xp, goal))} / ${formatXp(goal)} XP`)
}

/** Stable text key of a week start, as stored in weeklyPromptDismissed. */
export function dateKey(d: string | Date): string {
  const p = parts(d)
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** The suggested goal as a number, whatever shape the logic hands back (number, or an object with xp). */
export function suggestedXp(s: unknown): number | null {
  if (typeof s === 'number' && Number.isFinite(s)) return s
  if (s && typeof s === 'object' && typeof (s as { xp?: unknown }).xp === 'number') return (s as { xp: number }).xp
  return null
}
