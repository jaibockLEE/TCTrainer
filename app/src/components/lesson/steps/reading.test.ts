import { describe, expect, it } from 'vitest'
import { showReading } from './reading'

describe('showReading', () => {
  it('hides readings before grading on listen/read -> translate steps and reveals after', () => {
    for (const type of ['listen-pick', 'translate-choice', 'cloze', 'word-order', 'comprehension'] as const) {
      expect(showReading({ type }, false)).toBe(false)
      expect(showReading({ type }, true)).toBe(true)
    }
  })
  it('keeps readings where the reading is the task', () => {
    expect(showReading({ type: 'vocab-choice', mode: 'hanzi-pinyin' }, false)).toBe(true)
    expect(showReading({ type: 'vocab-choice', mode: 'audio-pinyin' }, false)).toBe(true)
    expect(showReading({ type: 'match-pairs', rightKind: 'pinyin' }, false)).toBe(true)
    expect(showReading({ type: 'speak-line' }, false)).toBe(true)
  })
  it('hides readings on the meaning/hanzi vocab modes and english match-pairs until graded', () => {
    for (const mode of ['hanzi-meaning', 'meaning-hanzi', 'audio-meaning', 'audio-hanzi']) {
      expect(showReading({ type: 'vocab-choice', mode }, false)).toBe(false)
    }
    expect(showReading({ type: 'match-pairs', rightKind: 'english' }, false)).toBe(false)
  })
})
