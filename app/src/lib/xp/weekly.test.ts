import { describe, expect, it } from 'vitest'
import type { DayRecord } from '../db'
import { getSettings, setWeeklyGoal, updateSettings } from '../settings'
import {
  WEEKLY_PRESETS, compareWeek, goalFraction, goalState, personalBests, recapFor, shouldPromptForGoal,
  suggestWeeklyGoal, weekStart, weeklyTotals, type WeekTotal,
} from './weekly'

const day = (date: string, xp: number): DayRecord => ({ date, answers: {}, finished: [], xp })
// Local noon, so any machine time zone gives the same calendar date.
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12)
const wk = (start: string, xp: number, isCurrent = false, daily?: number[]): WeekTotal => {
  const dd = daily ?? [xp, 0, 0, 0, 0, 0, 0]
  return { start, xp, activeDays: dd.filter((x) => x > 0).length, daily: dd, isCurrent }
}

describe('weekStart', () => {
  it('returns the Monday of the week', () => {
    expect(weekStart('2026-10-26')).toBe('2026-10-26') // Monday
    expect(weekStart('2026-10-28')).toBe('2026-10-26')
    expect(weekStart('2026-11-01')).toBe('2026-10-26') // Sunday
    expect(weekStart('2026-11-02')).toBe('2026-11-02')
  })
  it('accepts a Date (local fields)', () => {
    expect(weekStart(at(2026, 10, 30))).toBe('2026-10-26')
  })
  it('crosses year boundaries', () => {
    expect(weekStart('2026-01-01')).toBe('2025-12-29') // Thursday
    expect(weekStart('2024-01-01')).toBe('2024-01-01') // Monday
    expect(weekStart('2023-01-01')).toBe('2022-12-26') // Sunday
    expect(weekStart('2024-03-03')).toBe('2024-02-26') // leap year
  })
  it('is stable across DST transitions (America/Chicago 2026: Mar 8, Nov 1)', () => {
    expect(weekStart('2026-03-08')).toBe('2026-03-02') // spring forward Sunday
    expect(weekStart('2026-03-09')).toBe('2026-03-09')
    expect(weekStart('2026-11-01')).toBe('2026-10-26') // fall back Sunday
    expect(weekStart('2026-11-02')).toBe('2026-11-02')
    expect(weekStart('2026-03-14')).toBe('2026-03-09')
  })
  it('weeklyTotals across a DST week keeps 7 distinct dates', () => {
    const t = weeklyTotals([day('2026-03-08', 40), day('2026-03-09', 10)], at(2026, 3, 10), 2)
    expect(t.map((w) => w.start)).toEqual(['2026-03-02', '2026-03-09'])
    expect(t[0].daily).toEqual([0, 0, 0, 0, 0, 0, 40])
    expect(t[1].daily[0]).toBe(10)
  })
})

describe('weeklyTotals', () => {
  const now = at(2026, 10, 30) // Friday
  it('returns zeros for empty history, oldest first, last is current', () => {
    const t = weeklyTotals([], now)
    expect(t).toHaveLength(8)
    expect(t[7]).toMatchObject({ start: '2026-10-26', xp: 0, activeDays: 0, isCurrent: true })
    expect(t[0].start).toBe('2026-09-07')
    expect(t.slice(0, 7).every((w) => !w.isCurrent && w.xp === 0 && w.daily.length === 7)).toBe(true)
  })
  it('buckets days, counts active days and leaves gaps as zeros', () => {
    const t = weeklyTotals([day('2026-10-26', 100), day('2026-10-29', 50), day('2026-10-25', 70), day('2026-09-01', 999)], now)
    expect(t[7].xp).toBe(150)
    expect(t[7].activeDays).toBe(2)
    expect(t[7].daily).toEqual([100, 0, 0, 50, 0, 0, 0])
    expect(t[6]).toMatchObject({ start: '2026-10-19', xp: 70, activeDays: 1 })
    expect(t[6].daily[6]).toBe(70)
    expect(t[5].xp).toBe(0)
    expect(t.reduce((a, w) => a + w.xp, 0)).toBe(220) // the old day is outside 8 weeks
  })
  it('honours the weeks argument and ignores missing xp', () => {
    const t = weeklyTotals([{ date: '2026-10-27', answers: {}, finished: [] }], now, 3)
    expect(t).toHaveLength(3)
    expect(t[2].xp).toBe(0)
  })
  it('works over the new year', () => {
    const t = weeklyTotals([day('2025-12-31', 20), day('2026-01-02', 30)], at(2026, 1, 3), 2)
    expect(t[1]).toMatchObject({ start: '2025-12-29', xp: 50, isCurrent: true })
  })
})

describe('suggestWeeklyGoal', () => {
  const past = (...xps: number[]) => [...xps.map((x, i) => wk(`2026-0${i + 1}-05`, x)), wk('2026-09-01', 5000, true)]
  it('is 500 with no history', () => {
    expect(suggestWeeklyGoal([])).toBe(500)
    expect(suggestWeeklyGoal(past(0, 0))).toBe(500)
  })
  it('uses the median of 1 to 4 weeks, rounded to 50', () => {
    expect(suggestWeeklyGoal(past(620))).toBe(600)
    expect(suggestWeeklyGoal(past(400, 1000))).toBe(700)
    expect(suggestWeeklyGoal(past(400, 1000, 500))).toBe(500)
    expect(suggestWeeklyGoal(past(400, 1000, 500, 800))).toBe(650)
  })
  it('rounds to the nearest 50 at the boundary', () => {
    expect(suggestWeeklyGoal(past(574))).toBe(550)
    expect(suggestWeeklyGoal(past(575))).toBe(600)
  })
  it('ignores empty weeks and the current week, and uses only the last 4', () => {
    expect(suggestWeeklyGoal(past(0, 800, 0, 800))).toBe(800)
    expect(suggestWeeklyGoal(past(5000, 5000, 400, 400, 400, 400))).toBe(400)
  })
  it('clamps to 300..3000', () => {
    expect(suggestWeeklyGoal(past(40))).toBe(300)
    expect(suggestWeeklyGoal(past(274))).toBe(300)
    expect(suggestWeeklyGoal(past(9000))).toBe(3000)
  })
})

describe('compareWeek', () => {
  const now = at(2026, 10, 29) // Thursday, index 3
  const hist = (cur: number[]) => [
    wk('2026-09-28', 0),
    wk('2026-10-05', 700, false, [100, 100, 100, 100, 100, 100, 100]),
    wk('2026-10-12', 700, false, [100, 100, 100, 100, 100, 100, 100]),
    wk('2026-10-19', 700, false, [100, 100, 100, 100, 100, 100, 100]),
    wk('2026-10-26', cur.reduce((a, b) => a + b, 0), true, cur),
  ]
  it('says warming-up with a first-weeks label and no numbers without history', () => {
    const c = compareWeek([wk('2026-10-26', 50, true)], now)
    expect(c).toMatchObject({ state: 'warming-up', label: 'Your first weeks set your usual pace', avg4: null, expectedByNow: null, thisWeek: 50, bestWeek: 50, dayIndex: 3 })
  })
  it('computes expected pace through the same weekday', () => {
    const c = compareWeek(hist([100, 100, 100, 100, 0, 0, 0]), now)
    expect(c).toMatchObject({ expectedByNow: 400, avg4: 700, yourDay: 400, bestWeek: 700, bestWeekStart: '2026-10-05' })
  })
  it('applies the 80% and 110% thresholds', () => {
    const state = (xp: number) => compareWeek(hist([xp, 0, 0, 0, 0, 0, 0]), now)
    expect(state(319).state).toBe('warming-up')
    expect(state(320).state).toBe('on-pace')
    expect(state(440).state).toBe('on-pace')
    expect(state(441).state).toBe('beating')
    expect(state(441).label).toBe('Beating your usual')
    expect(state(320).label).toBe('On pace')
    expect(state(0).label).toBe('Warming up')
  })
  it('ignores XP after today when comparing but counts it in thisWeek', () => {
    const c = compareWeek(hist([0, 0, 0, 0, 0, 0, 900]), now)
    expect(c.yourDay).toBe(0)
    expect(c.thisWeek).toBe(900)
    expect(c.bestWeek).toBe(900)
  })
  it('never uses negative wording', () => {
    for (const xp of [0, 400, 900]) {
      expect(compareWeek(hist([xp, 0, 0, 0, 0, 0, 0]), now).label).not.toMatch(/behind|falling|lost|miss/i)
    }
  })
})

describe('personalBests', () => {
  it('is empty with no XP', () => {
    expect(personalBests([])).toEqual({ bestDayXp: 0, bestDayDate: null, bestWeekXp: 0, bestWeekStart: null })
    expect(personalBests([day('2026-10-01', 0)]).bestDayDate).toBeNull()
  })
  it('finds the best day and week (earliest wins ties)', () => {
    const days = [day('2026-10-05', 100), day('2026-10-06', 150), day('2026-10-14', 250), day('2026-10-12', 0), day('2026-10-20', 250)]
    expect(personalBests(days)).toEqual({ bestDayXp: 250, bestDayDate: '2026-10-14', bestWeekXp: 250, bestWeekStart: '2026-10-05' })
  })
  it('groups a week that spans a month and year', () => {
    const b = personalBests([day('2025-12-29', 10), day('2026-01-04', 20)])
    expect(b).toMatchObject({ bestWeekXp: 30, bestWeekStart: '2025-12-29' })
  })
})

describe('goalFraction / goalState', () => {
  it('can exceed 1 and is met at the goal', () => {
    expect(goalFraction(450, 900)).toBe(0.5)
    expect(goalFraction(1800, 900)).toBe(2)
    expect(goalFraction(10, 0)).toBe(0)
    expect(goalState(899, 900)).toBe('building')
    expect(goalState(900, 900)).toBe('met')
    expect(goalState(1200, 900)).toBe('met')
  })
})

describe('recapFor', () => {
  const now = at(2026, 10, 29)
  // 8 weeks; index 6 is the previous week (2026-10-19), 7 is current.
  const series = (prev: number, others: number[]) => {
    const totals = weeklyTotals([], now, 8)
    others.forEach((x, i) => { totals[i + 1] = { ...totals[i + 1], xp: x } })
    totals[6] = { ...totals[6], xp: prev }
    return totals
  }
  it('is null when the previous week is empty or missing', () => {
    expect(recapFor(series(0, [500]), now)).toBeNull()
    expect(recapFor([wk('2026-10-26', 100, true)], now)).toBeNull()
  })
  it('ranks the previous week among weeks with data', () => {
    const r = recapFor(series(600, [500, 800, 0, 700]), now)!
    expect(r).toMatchObject({ weekStart: '2026-10-19', xp: 600, rankAmongWeeks: 3, ofWeeks: 4 })
  })
  it('is first with no other data and vsAverage null', () => {
    expect(recapFor(series(300, []), now)).toMatchObject({ rankAmongWeeks: 1, ofWeeks: 1, vsAverage: null })
  })
  it('compares with the earlier average (above/near/below at 110%/90%)', () => {
    expect(recapFor(series(1101, [1000]), now)!.vsAverage).toBe('above')
    expect(recapFor(series(1100, [1000]), now)!.vsAverage).toBe('near')
    expect(recapFor(series(900, [1000]), now)!.vsAverage).toBe('near')
    expect(recapFor(series(899, [1000]), now)!.vsAverage).toBe('below')
  })
})

describe('shouldPromptForGoal', () => {
  const base = { weeklyXpGoal: null, showWeekly: true, showXp: true, weeklyPromptDismissed: null }
  it('asks once per week and only without a goal', () => {
    const now = at(2026, 10, 29)
    expect(shouldPromptForGoal(base, now)).toBe(true)
    expect(shouldPromptForGoal({ ...base, weeklyPromptDismissed: '2026-10-26' }, now)).toBe(false)
    expect(shouldPromptForGoal({ ...base, weeklyPromptDismissed: '2026-10-26' }, at(2026, 11, 2))).toBe(true)
    expect(shouldPromptForGoal({ ...base, weeklyXpGoal: 900 }, now)).toBe(false)
    expect(shouldPromptForGoal({ ...base, showWeekly: false }, now)).toBe(false)
  })
})

describe('presets', () => {
  it('are Gentle 500, Steady 900, Keen 1400', () => {
    expect(WEEKLY_PRESETS.map((p) => [p.id, p.name, p.xp])).toEqual([['gentle', 'Gentle', 500], ['steady', 'Steady', 900], ['keen', 'Keen', 1400]])
  })
})

describe('weekly settings', () => {
  it('default to no goal, card shown, no dismissal', () => {
    expect(getSettings()).toMatchObject({ weeklyXpGoal: null, showWeekly: true, weeklyPromptDismissed: null })
  })
  it('setWeeklyGoal sets, rounds and clears; a JSON round trip (backup) keeps them', () => {
    setWeeklyGoal(900)
    expect(getSettings().weeklyXpGoal).toBe(900)
    updateSettings({ weeklyPromptDismissed: '2026-10-26', showWeekly: false })
    const saved = JSON.parse(JSON.stringify(getSettings()))
    setWeeklyGoal(null)
    expect(getSettings().weeklyXpGoal).toBeNull()
    updateSettings(saved) // what restoreBackup does with backup.settings
    expect(getSettings()).toMatchObject({ weeklyXpGoal: 900, showWeekly: false, weeklyPromptDismissed: '2026-10-26' })
    setWeeklyGoal(-5)
    expect(getSettings().weeklyXpGoal).toBeNull()
    updateSettings({ showWeekly: true, weeklyPromptDismissed: null })
  })
})
