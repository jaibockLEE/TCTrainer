import { describe, expect, it } from 'vitest'
import {
  averageDaily, barChartModel, chartSummary, compareLine, cumulative, formatXp, goalLine, lineChartModel, niceScale, ordinal,
  paceLabel, parseCustomGoal, pointsAttr, recapText, tableRows, weekLabel, weeklyCardKind, yFor, type WeekLike,
} from './progressModel'

const wk = (start: string, daily: number[], isCurrent = false): WeekLike => ({
  start, daily, isCurrent, xp: daily.reduce((a, b) => a + b, 0), activeDays: daily.filter((d) => d > 0).length,
})

describe('formatting', () => {
  it('groups thousands and rounds', () => {
    expect(formatXp(1020)).toBe('1,020')
    expect(formatXp(12.6)).toBe('13')
    expect(formatXp(NaN)).toBe('0')
  })
  it('ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd'])
  })
  it('week labels from a string or a Date', () => {
    expect(weekLabel('2026-10-26')).toBe('Oct 26')
    expect(weekLabel(new Date(2026, 0, 5))).toBe('Jan 5')
  })
  it('goal line never exceeds the goal', () => {
    expect(goalLine(420, 900)).toBe('Weekly goal: 420 of 900 XP')
    expect(goalLine(1200, 900)).toBe('Weekly goal: 900 of 900 XP')
  })
})

describe('niceScale', () => {
  it('rounds up to a round top with ticks from 0', () => {
    expect(niceScale(410)).toEqual({ top: 600, step: 200, ticks: [0, 200, 400, 600] })
    expect(niceScale(1020).top).toBeGreaterThanOrEqual(1020)
    expect(niceScale(900, 4).ticks[0]).toBe(0)
  })
  it('has a usable scale for no data', () => {
    const s = niceScale(0)
    expect(s.top).toBeGreaterThan(0)
    expect(s.ticks.length).toBeGreaterThan(1)
  })
  it('top is always a tick and at least the max', () => {
    for (const m of [1, 7, 99, 100, 250, 333, 1400, 5000, 12345]) {
      const s = niceScale(m)
      expect(s.ticks[s.ticks.length - 1]).toBe(s.top)
      expect(s.top).toBeGreaterThanOrEqual(m)
    }
  })
})

describe('bar chart geometry', () => {
  const weeks = [wk('2026-10-05', [0, 0, 0, 0, 0, 0, 0]), wk('2026-10-12', [100, 100, 0, 0, 0, 0, 0]), wk('2026-10-19', [300, 0, 0, 0, 0, 0, 0], true)]
  it('puts every bar on one scale with the goal line', () => {
    const m = barChartModel(weeks, 900)
    expect(m.top).toBeGreaterThanOrEqual(900)
    const base = yFor(0, m.top, m.box)
    for (const b of m.bars) expect(b.y + b.height).toBeCloseTo(base)
    expect(m.bars[2].height).toBeGreaterThan(m.bars[1].height - 1)
    expect(m.goalY).toBe(yFor(900, m.top, m.box))
    expect(m.bars[2].current).toBe(true)
    expect(m.ticks.map((t) => t.label)[0]).toBe('0')
  })
  it('zero weeks keep a stub; no goal means no line; bars stay inside the plot', () => {
    const m = barChartModel(weeks, null)
    expect(m.bars[0].height).toBe(2)
    expect(m.goalY).toBeNull()
    for (const b of m.bars) { expect(b.x).toBeGreaterThanOrEqual(m.box.left); expect(b.x + b.width).toBeLessThanOrEqual(m.box.width - m.box.right) }
  })
  it('a goal above all bars still fits on the axis', () => {
    const m = barChartModel(weeks, 1400)
    expect(m.goalY).toBeGreaterThanOrEqual(m.box.top)
  })
})

describe('table and summary', () => {
  const weeks = [wk('2026-10-12', [500, 500, 0, 0, 0, 0, 0]), wk('2026-10-19', [300, 0, 0, 0, 0, 0, 0], true)]
  it('one row per week with plain text', () => {
    const rows = tableRows(weeks, 900)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ week: 'Week of Oct 12', xp: '1,000 XP', activeDays: '2 of 7', note: 'goal reached' })
    expect(rows[1].note).toBe('this week, still going')
  })
  it('summary names the best week and the goal', () => {
    expect(chartSummary(weeks, 900)).toContain('Most: 1,000 XP, week of Oct 12')
    expect(chartSummary(weeks, 900)).toContain('Weekly goal 900 XP')
    expect(chartSummary([wk('2026-10-12', [0, 0, 0, 0, 0, 0, 0])], null)).toContain('No XP yet')
  })
})

describe('past-self comparison', () => {
  it('labels are neutral', () => {
    expect(paceLabel('warming-up')).toBe('Warming up')
    expect(paceLabel('on-pace')).toBe('On pace')
    expect(paceLabel('beating')).toBe('Beating your usual')
  })
  it('compare line', () => {
    expect(compareLine(410, 380)).toBe('This week 410 XP · by this day you usually have 380')
    expect(compareLine(410, null)).toBe('This week 410 XP')
  })
  it('cumulative and averages by weekday', () => {
    expect(cumulative([1, 2, 3])).toEqual([1, 3, 6])
    const totals = [wk('2026-10-05', [100, 0, 0, 0, 0, 0, 0]), wk('2026-10-12', [300, 100, 0, 0, 0, 0, 0]), wk('2026-10-19', [50, 0, 0, 0, 0, 0, 0], true)]
    expect(averageDaily(totals)).toEqual([200, 50, 0, 0, 0, 0, 0])
    expect(averageDaily([totals[2]])).toBeNull()
  })
  it('line model: this week stops at today, usual spans the week, one scale', () => {
    const totals = [wk('2026-10-12', [300, 100, 0, 0, 0, 0, 100]), wk('2026-10-19', [50, 60, 0, 0, 0, 0, 0], true)]
    const m = lineChartModel(totals[1], totals, 1)
    expect(m.mine).toHaveLength(2)
    expect(m.usual).toHaveLength(7)
    expect(m.now).toEqual(m.mine[1])
    expect(m.top).toBeGreaterThanOrEqual(500)
    expect(m.xLabels.map((l) => l.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(m.usualLabel).toContain('400 XP by this day')
    expect(pointsAttr(m.mine)).toMatch(/^[\d.]+,[\d.]+ [\d.]+,[\d.]+$/)
  })
  it('without history there is no usual line', () => {
    const only = wk('2026-10-19', [50, 0, 0, 0, 0, 0, 0], true)
    const m = lineChartModel(only, [only], 0)
    expect(m.usual).toBeNull()
    expect(m.usualLabel).toBe('')
  })
})

describe('recap, goal input, card kind', () => {
  it('recap wording', () => {
    expect(recapText({ xp: 1020, rankAmongWeeks: 3, ofWeeks: 9, vsAverage: null })).toBe('Last week: 1,020 XP, your 3rd best of 9 weeks')
    expect(recapText({ xp: 1020, rankAmongWeeks: 1, ofWeeks: 5, vsAverage: 'above' })).toBe('Last week: 1,020 XP, your best of 5 weeks')
    expect(recapText({ xp: 300, rankAmongWeeks: 6, ofWeeks: 6, vsAverage: 'below' })).toBe('Last week: 300 XP, your 6th best of 6 weeks')
    expect(recapText({ xp: 300, rankAmongWeeks: 1, ofWeeks: 1, vsAverage: null })).toBe('Last week: 300 XP')
  })
  it('custom goal is clamped and snapped', () => {
    expect(parseCustomGoal('730')).toBe(750)
    expect(parseCustomGoal('10')).toBe(100)
    expect(parseCustomGoal('99999')).toBe(5000)
    expect(parseCustomGoal('')).toBeNull()
    expect(parseCustomGoal('abc')).toBeNull()
  })
  it('weekly card kinds', () => {
    expect(weeklyCardKind(null)).toBe('hidden')
    expect(weeklyCardKind({ goal: null, met: false, hidden: true })).toBe('hidden')
    expect(weeklyCardKind({ goal: null, met: false, hidden: false })).toBe('prompt')
    expect(weeklyCardKind({ goal: 900, met: false, hidden: false })).toBe('building')
    expect(weeklyCardKind({ goal: 900, met: true, hidden: false })).toBe('met')
  })
})
