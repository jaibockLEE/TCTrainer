import { describe, expect, it } from 'vitest'
import { clozeView, segsReading, showReading } from './reading'
import type { Seg } from '../../../lib/lesson/types'

describe('clozeView', () => {
  const segs = [{ h: '我', p: 'wǒ' }, { h: '很', p: 'hěn' }, { h: '學生', p: 'xuésheng' }, { h: '。', p: '' }]
  it('before grading: picked word in the gap, gap reading left out', () => {
    expect(clozeView(segs, 2, '老師', false)).toEqual({ fill: '老師', fillState: 'selected', reading: 'Wǒ hěn ___.', marked: null })
    expect(clozeView(segs, 2, null, false).fill).toBeNull()
  })
  it('after grading: correct word, full reading, gap syllables marked (wrong pick too)', () => {
    for (const picked of ['學生', '老師']) {
      expect(clozeView(segs, 2, picked, true)).toEqual({ fill: '學生', fillState: 'right', reading: 'Wǒ hěn xuésheng.', marked: [2, 3] })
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

describe('segsReading (keeps punctuation and capitals like the lesson pinyin)', () => {
  const segs = [
    { h: '刷卡', p: 'shuākǎ' }, { h: '。', p: '' }, { h: '這', p: 'zhè' }, { h: '是', p: 'shì' }, { h: '我', p: 'wǒ' },
    { h: '的', p: 'de' }, { h: '信用卡', p: 'xìnyòngkǎ' }, { h: '。', p: '' },
  ] as Seg[]
  it('attaches 。，！？ to the word before and capitalises each sentence', () => {
    expect(segsReading(segs)).toBe('Shuākǎ. Zhè shì wǒ de xìnyòngkǎ.')
    expect(segsReading([{ h: '很', p: 'hěn' }, { h: '好看', p: 'hǎokàn' }, { h: '，', p: '' }, { h: '妳', p: 'nǐ' }, { h: '試', p: 'shì' }, { h: '吧', p: 'ba' }, { h: '！', p: '' }] as Seg[])).toBe('Hěn hǎokàn, nǐ shì ba!')
  })
  it('a gap stays ___ and keeps the punctuation around it', () => {
    expect(segsReading(segs, 0)).toBe('___. Zhè shì wǒ de xìnyòngkǎ.')
    expect(segsReading(segs, 6)).toBe('Shuākǎ. Zhè shì wǒ de ___.')
  })
  it('the gap word still gets the right syllables marked after grading', () => {
    const v = clozeView(segs, 6, '信用卡', true)
    expect(v.reading).toBe('Shuākǎ. Zhè shì wǒ de xìnyòngkǎ.')
    expect(v.marked).toEqual([6, 7, 8])
  })
})
