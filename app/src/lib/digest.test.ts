import { describe, expect, it } from 'vitest'
import type { DayRecord, ReviewEntry } from './db'
import { dailyReminder, weeklySummary } from './digest'
import { addDays, DAY_RULE } from './streak'

const done = (date: string): DayRecord => ({ date, answers: { pinyin: 20, speaking: 10 }, finished: [], rule: DAY_RULE, complete: true })
const now = new Date(2026, 9, 18, 12, 0) // Sunday 18 October 2026, noon

function answers(dayOffset: number, count: number, right: number, newCards = 0): ReviewEntry[] {
  const at = new Date(2026, 9, 18 + dayOffset, 10)
  return Array.from({ length: count }, (_, i) => ({
    cardId: `b1-1-${dayOffset + 50}-${i}:pinyin`,
    rating: i < right ? 3 : 1,
    stateBefore: i < newCards ? 0 : 2,
    reviewedAt: at,
    durationMs: 3000,
  })) as ReviewEntry[]
}

describe('daily reminder text', () => {
  it('mentions the streak at stake', () => {
    const days = [1, 2, 3].map((i) => done(addDays('2026-10-18', -i)))
    expect(dailyReminder(days, now).title).toMatch(/3-day streak|Day 4/)
  })
  it('invites a start when there is no streak', () => {
    expect(dailyReminder([], now).body).toBe('Finish today’s goal to start a streak.')
  })
  it('congratulates instead of nudging when the goal is done', () => {
    const text = dailyReminder([done('2026-10-17'), done('2026-10-18')], now)
    expect(text.title).toContain('✓')
    expect(`${text.title} ${text.body}`).not.toMatch(/finish|needs you|waiting|slip/i)
  })
})

describe('weekly summary text', () => {
  it('sums up the week and the biggest improvement', () => {
    const reviews = [...answers(-9, 40, 30), ...answers(-2, 50, 45, 12), ...answers(-1, 30, 27)]
    const days = [-2, -1, 0].map((i) => done(addDays('2026-10-18', i)))
    const text = weeklySummary(reviews, days, now)
    expect(text.title).toBe('Your week in Mandarin 🔥 3-day streak')
    expect(text.body).toBe('3 of 7 days complete · 80 answers (90% right) · 12 new words. Accuracy up from 75% to 90%.')
  })
  it('handles a week without practice', () => {
    expect(weeklySummary(answers(-10, 5, 5), [], now).body).toMatch(/No practice this week/)
  })
})
