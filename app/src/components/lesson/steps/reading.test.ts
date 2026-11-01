import { describe, expect, it } from 'vitest'
import { clozeView, showReading } from './reading'

describe('clozeView', () => {
  const segs = [{ h: '我', p: 'wǒ' }, { h: '很', p: 'hěn' }, { h: '學生', p: 'xuésheng' }, { h: '。', p: '' }]
  it('before grading: picked word in the gap, gap reading left out', () => {
    expect(clozeView(segs, 2, '老師', false)).toEqual({ fill: '老師', fillState: 'selected', reading: 'wǒ hěn ___', marked: null })
    expect(clozeView(segs, 2, null, false).fill).toBeNull()
  })
  it('after grading: correct word, full reading, gap syllables marked (wrong pick too)', () => {
    for (const picked of ['學生', '老師']) {
      expect(clozeView(segs, 2, picked, true)).toEqual({ fill: '學生', fillState: 'right', reading: 'wǒ hěn xuésheng', marked: [2, 3] })
    }
    expect(clozeView(segs, 0, null, true).marked).toEqual([0])
  })
  it('no reading for the gap word: nothing marked', () => {
    expect(clozeView([{ h: '嗎', p: '' }], 0, null, true).marked).toBeNull()
  })
})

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
