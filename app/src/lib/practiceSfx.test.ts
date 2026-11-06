import { Rating } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { sfxForGrade } from './practiceSfx'

describe('sfxForGrade', () => {
  it('chimes for a right answer and goes soft for a miss', () => {
    expect(sfxForGrade(Rating.Again as 1)).toBe('wrong')
    for (const g of [Rating.Hard, Rating.Good, Rating.Easy] as const) expect(sfxForGrade(g)).toBe('correct')
  })
})
