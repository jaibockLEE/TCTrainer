import { describe, expect, it } from 'vitest'
import { answerPinyin, isPunctTile, keysForPlaced, missingBankKeys, missingTiles, sameArrangement, tileFeedback } from './tiles'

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
  it('punctuation in the answer is graded like a word', () => {
    expect(tileFeedback(s('我', '，', '愛'), s('我', '愛', '。'))).toEqual(['right', 'absent', 'misplaced'])
    expect(tileFeedback(s('我', '愛', '。'), s('我', '愛', '。'))).toEqual(['right', 'right', 'right'])
    expect(tileFeedback(s('我', '。', '愛'), s('我', '愛', '。'))).toEqual(['right', 'misplaced', 'misplaced'])
  })
  it('an ASCII mark is the same mark as the full-width one', () => {
    expect(tileFeedback(s('我', '愛', '.'), s('我', '愛', '。'))).toEqual(['right', 'right', 'right'])
  })
  it('an answer without punctuation (a question saved before punctuation was graded) still ignores it', () => {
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
    expect(missingTiles(s('我'), s('我', '愛', '。'))).toBe(2) // the 。 is part of the answer
    expect(missingTiles(s('我', '，'), s('我', '愛'))).toBe(1) // no punctuation in this answer: the ， is not counted
  })
})

describe('isPunctTile', () => {
  it('is true only for punctuation-only tiles', () => {
    expect(isPunctTile({ h: '，', p: '' })).toBe(true)
    expect(isPunctTile({ h: '？', p: '' })).toBe(true)
    expect(isPunctTile({ h: '我', p: 'wǒ' })).toBe(false)
  })
  it('knows the dashes and the ellipsis the lessons use', () => {
    for (const h of ['─', '－', '⋯⋯', '「', '）']) expect(isPunctTile({ h, p: '' }), h).toBe(true)
    expect(isPunctTile({ h: 'ㄇ', p: '' })).toBe(false)
  })
})

describe('missingBankKeys', () => {
  const bank = (...hs: string[]) => hs.map((h, i) => ({ key: String(i), seg: { h, p: h === '，' || h === '。' ? '' : 'x' } }))
  it('marks unplaced bank words the answer needs, not distractors', () => {
    const b = bank('我', '愛', '你', '他')
    expect([...missingBankKeys(b, ['0'], s('我', '愛', '你'))].sort()).toEqual(['1', '2'])
  })
  it('marks a punctuation mark the answer needs, never one it does not', () => {
    const b = bank('我', '，', '愛', '。')
    expect([...missingBankKeys(b, [], s('我', '愛', '。'))].sort()).toEqual(['0', '2', '3'])
  })
  it('never marks punctuation for an answer without punctuation (saved before it was graded)', () => {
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

describe('answerPinyin', () => {
  const g = (...xs: [string, string][]) => xs.map(([h, p]) => ({ h, p }))
  it('punctuates the pinyin like the sentence, capitalising each sentence', () => {
    expect(answerPinyin(g(['你', 'nǐ'], ['好', 'hǎo'], ['，', ''], ['我', 'wǒ'], ['是', 'shì'], ['王', 'Wáng'], ['。', ''], ['你', 'nǐ'], ['呢', 'ne'], ['？', '']))).toBe('Nǐ hǎo, wǒ shì Wáng. Nǐ ne?')
  })
  it('opening marks go with the next word, dashes stand alone, and marks around a tile without reading are left out', () => {
    expect(answerPinyin(g(['他', 'tā'], ['說', 'shuō'], ['「', ''], ['好', 'hǎo'], ['」', '']))).toBe('Tā shuō "hǎo"')
    expect(answerPinyin(g(['北部', 'běibù'], ['─', ''], ['淡水', 'dànshuǐ']))).toBe('Běibù - dànshuǐ')
    expect(answerPinyin(g(['像', 'xiàng'], ['「', ''], ['ㄇ', ''], ['」', ''], ['的', 'de']))).toBe('Xiàng de')
    expect(answerPinyin(g(['嗯', 'en'], ['⋯⋯', ''], ['，', ''], ['好', 'hǎo']))).toBe('En..., hǎo')
  })
})

describe('keysForPlaced (the "So close!" line kept for Try again)', () => {
  const bank = [{ h: '你', p: 'nǐ' }, { h: '好', p: 'hǎo' }, { h: '我', p: 'wǒ' }, { h: '我', p: 'wǒ' }, { h: '。', p: '' }]
  it('rebuilds the line in its order; the rest stays in the bank', () => {
    expect(keysForPlaced(bank, [{ h: '好', p: 'hǎo' }, { h: '你', p: 'nǐ' }])).toEqual(['1', '0'])
  })
  it('a word the bank has twice takes both copies, in turn', () => {
    expect(keysForPlaced(bank, [{ h: '我', p: 'wǒ' }, { h: '。', p: '' }, { h: '我', p: 'wǒ' }])).toEqual(['2', '4', '3'])
  })
  it('a tile the bank does not hold (or holds no more of) is skipped', () => {
    expect(keysForPlaced(bank, [{ h: '他', p: 'tā' }, { h: '你', p: 'nǐ' }, { h: '你', p: 'nǐ' }])).toEqual(['0'])
    expect(keysForPlaced(bank, [{ h: '你', p: 'nì' }])).toEqual([])
  })
  it('an empty line stays empty', () => expect(keysForPlaced(bank, [])).toEqual([]))
  it('a line given by text only (as grading sees it) matches on the text', () => {
    expect(keysForPlaced(bank, [{ h: '我' }, { h: '好' }, { h: '我' }])).toEqual(['2', '1', '3'])
  })
})

describe('sameArrangement', () => {
  const a = [{ h: '你', p: 'nǐ' }, { h: '好', p: 'hǎo' }]
  it('the same tiles in the same order', () => expect(sameArrangement(a, a.map((x) => ({ ...x })))).toBe(true))
  it('another order, a tile more or less, or another tile is different', () => {
    expect(sameArrangement(a, [a[1], a[0]])).toBe(false)
    expect(sameArrangement(a, [a[0]])).toBe(false)
    expect(sameArrangement(a, [...a, { h: '。', p: '' }])).toBe(false)
    expect(sameArrangement(a, [a[0], { h: '好', p: 'hào' }])).toBe(false)
  })
  it('two copies of one word swapped are the same line', () => {
    const w = { h: '我', p: 'wǒ' }
    expect(sameArrangement([w, a[0], { ...w }], [{ ...w }, a[0], w])).toBe(true)
  })
})
