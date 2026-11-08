import { describe, expect, it } from 'vitest'
import { isPunctTile, missingBankKeys, missingTiles, tileFeedback } from './tiles'

const s = (...hs: string[]) => hs.map((h) => ({ h, p: '' }))

describe('tileFeedback', () => {
  it('all right', () => expect(tileFeedback(s('我', '愛', '你'), s('我', '愛', '你'))).toEqual(['right', 'right', 'right']))
  it('all absent', () => expect(tileFeedback(s('他', '不'), s('我', '愛'))).toEqual(['absent', 'absent']))
  it('a swap is two misplaced', () => {
    expect(tileFeedback(s('愛', '我', '你'), s('我', '愛', '你'))).toEqual(['misplaced', 'misplaced', 'right'])
  })
  it('a distractor is absent, the rest keep their place', () => {
    expect(tileFeedback(s('我', '他', '你'), s('我', '愛', '你'))).toEqual(['right', 'absent', 'right'])
  })
  it('duplicates use the two-pass rule', () => {
    expect(tileFeedback(s('愛', '我', '我'), s('我', '愛', '我'))).toEqual(['misplaced', 'misplaced', 'right'])
    expect(tileFeedback(s('我', '我', '愛'), s('我', '愛', '你'))).toEqual(['right', 'absent', 'misplaced'])
    expect(tileFeedback(s('我', '我'), s('你', '我'))).toEqual(['absent', 'right'])
    expect(tileFeedback(s('我', '你', '我'), s('你', '我', '愛'))).toEqual(['misplaced', 'misplaced', 'absent'])
  })
  it('extra tiles beyond the answer length', () => {
    expect(tileFeedback(s('我', '愛', '你', '你'), s('我', '愛', '你'))).toEqual(['right', 'right', 'right', 'absent'])
    expect(tileFeedback(s('我', '愛', '你', '我'), s('我', '愛', '你'))).toEqual(['right', 'right', 'right', 'absent'])
  })
  it('fewer tiles than the answer', () => {
    expect(tileFeedback(s('愛'), s('我', '愛', '你'))).toEqual(['misplaced'])
    expect(tileFeedback(s('我'), s('我', '愛', '你'))).toEqual(['right'])
    expect(tileFeedback([], s('我'))).toEqual([])
  })
  it('punctuation is ignored like grading does', () => {
    expect(tileFeedback(s('我', '，', '愛'), s('我', '愛', '。'))).toEqual(['right', 'right', 'right'])
    expect(tileFeedback(s('愛', '。', '我'), s('我', '愛'))).toEqual(['misplaced', 'right', 'misplaced'])
  })
  it('台 and 臺 are the same word', () => {
    expect(tileFeedback(s('台灣'), s('臺灣'))).toEqual(['right'])
  })
  it('multi-character words compare as a whole', () => {
    expect(tileFeedback(s('學生', '老師'), s('老師', '學生'))).toEqual(['misplaced', 'misplaced'])
  })
})

describe('missingTiles', () => {
  it('counts graded tiles still needed', () => {
    expect(missingTiles(s('我'), s('我', '愛', '你'))).toBe(2)
    expect(missingTiles(s('我', '愛', '你', '他'), s('我', '愛', '你'))).toBe(0)
    expect(missingTiles(s('我'), s('我', '愛', '。'))).toBe(1)
    expect(missingTiles(s('我', '，'), s('我', '愛'))).toBe(1)
  })
})

describe('isPunctTile', () => {
  it('is true only for punctuation-only tiles', () => {
    expect(isPunctTile({ h: '，', p: '' })).toBe(true)
    expect(isPunctTile({ h: '？', p: '' })).toBe(true)
    expect(isPunctTile({ h: '我', p: 'wǒ' })).toBe(false)
  })
})

describe('missingBankKeys', () => {
  const bank = (...hs: string[]) => hs.map((h, i) => ({ key: String(i), seg: { h, p: h === '，' || h === '。' ? '' : 'x' } }))
  it('marks unplaced bank words the answer needs, not distractors', () => {
    const b = bank('我', '愛', '你', '他')
    expect([...missingBankKeys(b, ['0'], s('我', '愛', '你'))].sort()).toEqual(['1', '2'])
  })
  it('never marks punctuation, placed or not', () => {
    const b = bank('我', '，', '愛', '。')
    expect([...missingBankKeys(b, [], s('我', '愛'))].sort()).toEqual(['0', '2'])
  })
  it('counts duplicates: one placed 我 leaves one of the two missing', () => {
    const b = bank('我', '愛', '我')
    expect([...missingBankKeys(b, ['0'], s('我', '愛', '我'))].sort()).toEqual(['1', '2'])
  })
  it('a wrongly placed word still counts as placed; nothing is missing when all are placed', () => {
    const b = bank('愛', '我', '他')
    expect(missingBankKeys(b, ['0', '1'], s('我', '愛')).size).toBe(0)
  })
  it('台 and 臺 match', () => {
    expect(missingBankKeys(bank('台灣'), [], s('臺灣')).size).toBe(1)
  })
})
