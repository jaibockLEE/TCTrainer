import { describe, expect, it } from 'vitest'
import { MAX_PUSH_PAGES } from '@shared'
import { mergePage } from '@shared/merge'
import { pageIdForCard } from '@shared/pages'
import { AWARD, maxPlausibleDayXp } from '@shared/plausibility'
import { validatePage } from '@shared/validate'
import { DAILY_QUIET_CAP, QUIET_RATE, XP_CORRECT, XP_COMPLETION, XP_FLAWLESS, XP_GOAL, XP_NEW_WORD, XP_REVIEW_RETAINED, XP_SPEAK } from './xp/award'
import { XP_WRITE_CHAR } from './lesson/xp'

describe('@shared import paths', () => {
  it('resolves the index and sub-paths', () => {
    expect(MAX_PUSH_PAGES).toBeGreaterThan(0)
    expect(pageIdForCard('4-5-12')).toMatch(/^c\d\d$/)
    expect(mergePage('lessons', undefined, undefined)).toEqual({ schema: 1, lessons: {} })
    expect(validatePage('lessons', { schema: 1, lessons: {} }).ok).toBe(true)
  })
})

describe('plausibility constants follow the app award constants', () => {
  it('match', () => {
    expect(AWARD).toEqual({
      XP_CORRECT, XP_SPEAK, XP_COMPLETION, XP_FLAWLESS, XP_WRITE_CHAR, XP_NEW_WORD, XP_REVIEW_RETAINED,
      XP_GOAL, DAILY_QUIET_CAP, QUIET_RATE,
    })
    expect(maxPlausibleDayXp()).toBeGreaterThan(DAILY_QUIET_CAP + XP_GOAL)
  })
})
