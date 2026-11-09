import { describe, expect, it } from 'vitest'
import { pushDecision } from './check.mjs'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

describe('pushDecision (pre-push hook)', () => {
  it('skips when every pushed tree already passed', () => {
    expect(pushDecision([A], new Set([A]), B)).toBe('skip')
    expect(pushDecision([A, B], new Set([A, B]), null)).toBe('skip')
  })

  it('runs the check when the working directory is exactly what is pushed', () => {
    expect(pushDecision([A], new Set(), A)).toBe('run')
    expect(pushDecision([A, A], new Set([B]), A)).toBe('run')
  })

  it('refuses when the files on disk differ from the pushed commit (uncommitted or untracked files, another ref)', () => {
    expect(pushDecision([A], new Set(), B)).toBe('refuse')
    expect(pushDecision([A, B], new Set([A]), A)).toBe('refuse')
  })

  it('refuses when the working directory cannot be fingerprinted', () => {
    expect(pushDecision([A], new Set(), null)).toBe('refuse')
  })

  it('runs (on the working directory) when nothing new is pushed, e.g. only branch deletions', () => {
    expect(pushDecision([], new Set(), A)).toBe('run')
  })
})
