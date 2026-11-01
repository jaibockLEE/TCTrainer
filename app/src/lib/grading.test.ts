import { describe, expect, it } from 'vitest'
import { Rating } from 'ts-fsrs'
import { describeInterval, gradeChoice, gradeFlashcard, gradeSpeaking, gradeWriting } from './grading'

describe('automatic grading', () => {
  it('grades multiple choice by correctness and speed', () => {
    expect(gradeChoice(false, 1000)).toBe(Rating.Again)
    expect(gradeChoice(true, 2000)).toBe(Rating.Good)
    expect(gradeChoice(true, 12000)).toBe(Rating.Hard)
  })

  it('grades flashcards by the answer and thinking time', () => {
    expect(gradeFlashcard(false, 1000)).toBe(Rating.Again)
    expect(gradeFlashcard(true, 3000)).toBe(Rating.Good)
    expect(gradeFlashcard(true, 15000)).toBe(Rating.Hard)
  })

  it('grades speaking from the tone check, recognition, retries and hints', () => {
    const base = { tonesRight: 2, tonesChecked: 2, attempts: 1, usedHint: false }
    expect(gradeSpeaking(base)).toBe(Rating.Good)
    expect(gradeSpeaking({ ...base, tonesRight: 1 })).toBe(Rating.Hard)
    expect(gradeSpeaking({ ...base, tonesRight: 1, tonesChecked: 3 })).toBe(Rating.Again)
    expect(gradeSpeaking({ ...base, attempts: 2 })).toBe(Rating.Hard)
    expect(gradeSpeaking({ ...base, usedHint: true })).toBe(Rating.Hard)
    expect(gradeSpeaking({ ...base, recognized: false })).toBe(Rating.Again)
    const chars = (pass: boolean) => ({ pass, accuracy: 1, total: 2, heard: 2, soundAlike: 0 })
    expect(gradeSpeaking({ ...base, chars: chars(false) })).toBe(Rating.Again)
    expect(gradeSpeaking({ ...base, tonesChecked: 0, tonesRight: 0, chars: chars(true) })).toBe(Rating.Good)
    expect(gradeSpeaking({ ...base, recognized: false, chars: chars(true), tonesChecked: 0, tonesRight: 0 })).toBe(Rating.Good)
    expect(gradeSpeaking({ ...base, tonesChecked: 0, tonesRight: 0, recognized: true })).toBe(Rating.Good)
    expect(gradeSpeaking({ ...base, tonesChecked: 0, tonesRight: 0 })).toBeUndefined()
  })

  it('grades writing gently when tracing and strictly from memory', () => {
    const base = { checked: 2, mistakes: 0, usedDemo: false, tracing: false }
    expect(gradeWriting(base)).toBe(Rating.Good)
    expect(gradeWriting({ ...base, mistakes: 2 })).toBe(Rating.Hard)
    expect(gradeWriting({ ...base, mistakes: 5 })).toBe(Rating.Again)
    expect(gradeWriting({ ...base, mistakes: 4, tracing: true })).toBe(Rating.Good)
    expect(gradeWriting({ ...base, mistakes: 6, tracing: true })).toBe(Rating.Hard)
    expect(gradeWriting({ ...base, mistakes: 12, tracing: true })).toBe(Rating.Again)
    expect(gradeWriting({ ...base, tracing: true, usedDemo: true })).toBe(Rating.Again)
    expect(gradeWriting({ ...base, usedDemo: true })).toBe(Rating.Again)
    expect(gradeWriting({ ...base, checked: 0 })).toBeUndefined()
  })

  it('never gives Easy', () => {
    for (const ms of [0, 500, 1e6]) {
      expect(gradeChoice(true, ms)).not.toBe(Rating.Easy)
      expect(gradeFlashcard(true, ms)).not.toBe(Rating.Easy)
    }
  })

  it('describes intervals in words', () => {
    expect(describeInterval(60_000)).toBe('1 minute')
    expect(describeInterval(10 * 60_000)).toBe('10 minutes')
    expect(describeInterval(3 * 86_400_000)).toBe('3 days')
  })
})
