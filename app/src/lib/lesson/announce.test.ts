import { describe, expect, it } from 'vitest'
import { verdictAnnouncement } from './announce'
import type { ExerciseStep } from './steps'

const vocab = { id: 'x', phase: 'vocab', attempt: 0, type: 'vocab-choice' } as unknown as ExerciseStep
const pairs = { id: 'y', phase: 'vocab', attempt: 0, type: 'match-pairs' } as unknown as ExerciseStep

describe('verdictAnnouncement (A14)', () => {
  it('says "Correct." for a right answer', () => {
    expect(verdictAnnouncement(vocab, { correct: true, expected: 'x' })).toBe('Correct.')
  })
  it('says the verdict and the correct answer for a wrong one', () => {
    expect(verdictAnnouncement(vocab, { correct: false, expected: 'night market' })).toBe('Not quite. The answer is night market.')
  })
  it('adds the near miss and the hearts left', () => {
    expect(verdictAnnouncement(vocab, { correct: false, expected: '你好', nearMiss: true }, 3)).toBe('Not quite. The answer is 你好. Right words, wrong order. You lost a heart, 3 left.')
  })
  it('does not read the whole pair list for match-pairs, only the number of mistakes', () => {
    expect(verdictAnnouncement(pairs, { correct: false, expected: 'a = b; c = d', mistakes: 3 })).toBe('Not quite. 3 wrong pairings.')
    expect(verdictAnnouncement(pairs, { correct: false, expected: 'a = b', mistakes: 1 })).toBe('Not quite. 1 wrong pairing.')
  })
  it('stays silent while a speaking answer waits for the learner to say how it went', () => {
    expect(verdictAnnouncement(vocab, { correct: false, expected: 'x', needsSelfReport: true })).toBe('')
  })
})
