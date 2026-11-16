import { describe, expect, it } from 'vitest'
import { almostAnnouncement, verdictAnnouncement } from './announce'

describe('almostAnnouncement', () => {
  it('says "So close!" and what was nearly right, never the answer', () => {
    expect(almostAnnouncement('tones')).toBe('So close! The words are right. Check one or two tones.')
    expect(almostAnnouncement('order')).toBe('So close! Nearly there. One word is off or out of place.')
  })
})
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
    expect(verdictAnnouncement(vocab, { correct: false, expected: '你好', nearMiss: true }, 'Heart cracked. 9 tries left.')).toBe('Not quite. The answer is 你好. Right words, wrong order. Heart cracked. 9 tries left.')
  })
  it('does not read the whole pair list for match-pairs, only the number of mistakes', () => {
    expect(verdictAnnouncement(pairs, { correct: false, expected: 'a = b; c = d', mistakes: 3 })).toBe('Not quite. 3 wrong pairings.')
    expect(verdictAnnouncement(pairs, { correct: false, expected: 'a = b', mistakes: 1 })).toBe('Not quite. 1 wrong pairing.')
  })
  it('says the score for a scored speaking answer and mentions partial credit and hearts', () => {
    const speak = { id: 's', phase: 'speak', attempt: 0, type: 'speak-line' } as unknown as ExerciseStep
    expect(verdictAnnouncement(speak, { correct: true, expected: '你好', score: 78 })).toBe('Correct. Score 78.')
    expect(verdictAnnouncement(speak, { correct: false, expected: '你好', score: 62, partial: true }, 'Heart cracked. 9 tries left.')).toBe('Almost there. Score 62. Partial credit, and no heart lost.')
  })
  it('stays silent while a speaking answer waits for the learner to say how it went', () => {
    expect(verdictAnnouncement(vocab, { correct: false, expected: 'x', needsSelfReport: true })).toBe('')
  })
})
