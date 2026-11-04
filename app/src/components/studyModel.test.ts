import { describe, expect, it } from 'vitest'
import { studySections, studyStage } from './studyModel'

describe('studyStage', () => {
  it('is new with no finished lesson and no reviewed card', () => {
    expect(studyStage({ finishedLessons: 0, reviewedCards: 0 })).toBe('new')
  })
  it('is returning after a finished lesson', () => {
    expect(studyStage({ finishedLessons: 1, reviewedCards: 0 })).toBe('returning')
  })
  it('is returning after a single reviewed card (a restored backup or a drill)', () => {
    expect(studyStage({ finishedLessons: 0, reviewedCards: 1 })).toBe('returning')
  })
  it('is returning with both', () => {
    expect(studyStage({ finishedLessons: 7, reviewedCards: 300 })).toBe('returning')
  })
})

describe('studySections', () => {
  it('hides Review and Practice by skill for new users only', () => {
    expect(studySections('new')).toEqual({ review: false, practiceBySkill: false })
    expect(studySections('returning')).toEqual({ review: true, practiceBySkill: true })
  })
})
