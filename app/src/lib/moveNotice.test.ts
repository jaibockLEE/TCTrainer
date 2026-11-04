import { describe, expect, it } from 'vitest'
import { formatMoveDate, moveDatePassed, moveHeadline, shouldShowMoveNotice, OLD_HOST } from './moveNotice'

describe('shouldShowMoveNotice', () => {
  it('shows on the old host until dismissed', () => {
    expect(shouldShowMoveNotice({ hostname: OLD_HOST, dismissed: false })).toBe(true)
    expect(shouldShowMoveNotice({ hostname: OLD_HOST, dismissed: true })).toBe(false)
  })
  it('ignores case, a port and a trailing dot', () => {
    expect(shouldShowMoveNotice({ hostname: 'TCTrainer.Jaibock.Workers.Dev', dismissed: false })).toBe(true)
    expect(shouldShowMoveNotice({ hostname: OLD_HOST + ':443', dismissed: false })).toBe(true)
    expect(shouldShowMoveNotice({ hostname: OLD_HOST + '.', dismissed: false })).toBe(true)
  })
  it.each(['tctrainer.app', 'www.tctrainer.app', 'localhost', '127.0.0.1', '', 'other.workers.dev', 'x.' + OLD_HOST])('never shows on %s', (hostname) => {
    expect(shouldShowMoveNotice({ hostname, dismissed: false })).toBe(false)
  })
})

describe('date wording', () => {
  it('formats the date', () => expect(formatMoveDate('2027-01-04')).toBe('4 January 2027'))
  it('falls back to the raw text for a bad date', () => expect(formatMoveDate('soon')).toBe('soon'))
  it('switches at UTC midnight on the date', () => {
    expect(moveDatePassed(Date.UTC(2027, 0, 3, 23, 59, 59))).toBe(false)
    expect(moveDatePassed(Date.UTC(2027, 0, 4))).toBe(true)
    expect(moveDatePassed(Date.UTC(2030, 0, 1), 'garbage')).toBe(false)
  })
  it('says "will stop working on" before and "has moved" after', () => {
    expect(moveHeadline(Date.UTC(2026, 10, 5)).when).toBe('This address will stop working on 4 January 2027.')
    expect(moveHeadline(Date.UTC(2027, 0, 5)).title).toContain('has moved')
  })
})
