import { describe, expect, it } from 'vitest'
import { goalStatus } from '../lib/goal'
import { goalStepRows, goalSummary } from './goalModel'

const status = (reviewsLeft: number, reviewsDone: number, goal = 20) => goalStatus(undefined, reviewsLeft, reviewsDone, goal)

describe('goal slide model', () => {
  it('lists the three parts in order with their state', () => {
    const rows = goalStepRows(status(3, 1), 10)
    expect(rows.map((r) => r.id)).toEqual(['reviews', 'recall', 'answers'])
    expect(rows.map((r) => r.done)).toEqual([false, false, false])
    expect(rows[0]!.detail).toBe('3 reviews due, 1 done')
    expect(rows[2]!.detail).toBe('0 of 20 answers today')
  })
  it('nothing due counts the reviews part as done', () => {
    const rows = goalStepRows(status(0, 0), 10)
    expect(rows[0]).toMatchObject({ done: true, detail: 'Nothing due today' })
  })
  it('a day marked complete shows every part done, whatever the counts now say', () => {
    const met = { ...status(2, 0), complete: true }
    expect(goalStepRows(met, 10).every((r) => r.done)).toBe(true)
  })
  it('counts parts done, and says Goal met only when the day is complete', () => {
    expect(goalSummary(status(0, 0)).title).toBe('1 of 3 parts done')
    expect(goalSummary(status(2, 0)).title).toBe('0 of 3 parts done')
    const met = { ...status(2, 0), complete: true }
    expect(goalSummary(met)).toMatchObject({ title: 'Goal met' })
    expect(goalSummary(met).line).not.toMatch(/lose|lost|miss|hurry|left/i)
  })
})
