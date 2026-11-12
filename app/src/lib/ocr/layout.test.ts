import { describe, expect, it } from 'vitest'
import { charAt, layoutChars, lineRange, textOf, wordBoxes, lineBoxes, keptWords, type OcrBlock } from './layout'

const sym = (text: string, x0: number, y0: number) => ({ text, bbox: { x0, y0, x1: x0 + 40, y1: y0 + 40 } })
// Two lines on a 400 x 200 image: 今天好 at y 20, 老師 at y 120, with an empty symbol and a space word.
const blocks: OcrBlock[] = [{
  paragraphs: [{
    lines: [
      { words: [{ symbols: [sym('今', 10, 20), sym('天', 60, 20)] }, { symbols: [sym(' ', 100, 20), sym('好', 110, 20)] }] },
      { words: [{ symbols: [] }] },
      { words: [{ symbols: [sym('老', 10, 120), sym('師', 60, 120)] }] },
    ],
  }],
}]

describe('wordBoxes', () => {
  const bb = (x0: number, x1: number) => ({ x0, y0: 0, x1, y1: 40 })
  it('keeps the reader\'s character boxes when they look right', () => {
    const syms = [{ text: '今', bbox: bb(0, 38) }, { text: '天', bbox: bb(40, 78) }]
    expect(wordBoxes(bb(0, 78), syms)).toEqual(syms)
  })
  it('shares the word box out evenly when a character box covers its neighbours', () => {
    const got = wordBoxes(bb(0, 120), [{ text: '今', bbox: bb(0, 40) }, { text: '天', bbox: bb(40, 120) }, { text: '好', bbox: bb(80, 120) }])
    expect(got.map((c) => [c.text, c.bbox.x0, c.bbox.x1])).toEqual([['今', 0, 40], ['天', 40, 80], ['好', 80, 120]])
  })
  it('gives Latin letters and digits a narrower share, and splits multi-character symbols', () => {
    const got = wordBoxes(bb(0, 255), [{ text: '好', bbox: bb(0, 255) }, { text: '10', bbox: bb(0, 255) }])
    expect(got.map((c) => c.text)).toEqual(['好', '1', '0'])
    expect(got[0].bbox.x1 - got[0].bbox.x0).toBeCloseTo(255 / 2.1)
    expect(got[2].bbox.x1).toBeCloseTo(255)
  })
  it('skips blank symbols', () => {
    expect(wordBoxes(undefined, [{ text: ' ', bbox: bb(0, 10) }])).toEqual([])
  })
})

describe('keptWords', () => {
  const w = (text: string, confidence: number) => ({ text, confidence, symbols: [...text].map((c) => ({ text: c, bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } })) })
  const texts = (ws: { text?: string }[]) => ws.map((x) => x.text)
  it('keeps confident Chinese words and the punctuation beside them, not labels, pinyin or English', () => {
    // As read from a textbook photo: "1) A: 家 文 ... 嗎 ?"
    expect(texts(keptWords([w('1)', 84), w('A:', 84), w('家', 95), w('臺灣', 96), w('嗎', 72), w('?', 46)]))).toEqual(['家', '臺灣', '嗎', '?'])
  })
  it('drops low-confidence guesses (shadows and page lines read as characters) and stray symbols', () => {
    expect(texts(keptWords([w('飼', 0), w('家', 96), w('=', 85), w('|', 60), w('廚', 30), w('。', 93)]))).toEqual(['家', '。'])
  })
  it('drops a line with no confident Chinese at all', () => {
    expect(keptWords([w('Jiawen', 91), w('xia', 77), w('ma?', 92)])).toEqual([])
    expect(keptWords([w('。', 88), w('窗', 0), w('臺', 40), w('汐', 0)])).toEqual([])
  })
  it('layoutChars only marks the kept characters', () => {
    const bb = (x0: number) => ({ x0, y0: 0, x1: x0 + 40, y1: 40 })
    const chars = layoutChars([{ paragraphs: [{ lines: [
      { words: [{ text: 'A:', confidence: 90, bbox: bb(0), symbols: [{ text: 'A', bbox: bb(0) }, { text: ':', bbox: bb(20) }] }, { text: '你好', confidence: 95, bbox: { x0: 50, y0: 0, x1: 130, y1: 40 }, symbols: [{ text: '你', bbox: bb(50) }, { text: '好', bbox: bb(90) }] }] },
      { words: [{ text: 'nihao', confidence: 95, bbox: bb(0), symbols: [{ text: 'n', bbox: bb(0) }] }] },
      { words: [{ text: '人', confidence: 9, bbox: bb(0), symbols: [{ text: '人', bbox: bb(0) }] }] },
    ] }] }], 400, 100)
    expect(chars.map((c) => c.text).join('')).toBe('你好')
    expect(chars[0].box.x).toBeCloseTo(50 / 400)
  })
})

describe('lineBoxes', () => {
  const bb = (x0: number, x1: number) => ({ x0, y0: 0, x1, y1: 40 })
  it('shares the whole line out when its words overlap each other', () => {
    // As read from a real photo: the first word's box runs over the next word.
    const got = lineBoxes([
      { bbox: bb(0, 160), symbols: [{ text: '今', bbox: bb(0, 40) }, { text: '天', bbox: bb(40, 160) }] },
      { bbox: bb(60, 160), symbols: [{ text: '很', bbox: bb(60, 100) }, { text: '好', bbox: bb(100, 160) }] },
    ])
    expect(got.map((c) => [c.text, c.bbox.x0, c.bbox.x1])).toEqual([['今', 0, 40], ['天', 40, 80], ['很', 80, 120], ['好', 120, 160]])
  })
  it('keeps words apart when they are in order (a gap between them stays)', () => {
    const got = lineBoxes([
      { bbox: bb(0, 80), symbols: [{ text: '牛', bbox: bb(0, 80) }, { text: '肉', bbox: bb(0, 80) }] },
      { bbox: bb(300, 340), symbols: [{ text: '麵', bbox: bb(300, 340) }] },
    ])
    expect(got.map((c) => [c.text, c.bbox.x0, c.bbox.x1])).toEqual([['牛', 0, 40], ['肉', 40, 80], ['麵', 300, 340]])
  })
})

describe('layoutChars', () => {
  const chars = layoutChars(blocks, 400, 200)
  it('lists characters in reading order with boxes as fractions, skipping blanks and empty lines', () => {
    expect(chars.map((c) => c.text).join('')).toBe('今天好老師')
    expect(chars.map((c) => c.line)).toEqual([0, 0, 0, 1, 1])
    expect(chars[0].box).toEqual({ x: 10 / 400, y: 20 / 200, w: 40 / 400, h: 40 / 200 })
  })
  it('copes with no blocks', () => {
    expect(layoutChars(null, 10, 10)).toEqual([])
  })

  it('textOf joins a range with a new line between photo lines', () => {
    expect(textOf(chars)).toBe('今天好\n老師')
    expect(textOf(chars, 1, 3)).toBe('天好\n老')
    expect(textOf(chars, 4, 4)).toBe('師')
    expect(textOf([])).toBe('')
  })

  it('lineRange gives the first and last index of a line', () => {
    expect(lineRange(chars, 0)).toEqual([0, 2])
    expect(lineRange(chars, 1)).toEqual([3, 4])
    expect(lineRange(chars, 5)).toBeNull()
  })

  it('charAt finds the character under or next to a finger, and nothing far away', () => {
    const aspect = 200 / 400
    expect(charAt(chars, 70 / 400, 40 / 200, aspect)).toBe(1) // on 天
    expect(charAt(chars, 155 / 400, 40 / 200, aspect)).toBe(2) // just right of 好
    expect(charAt(chars, 30 / 400, 175 / 200, aspect)).toBe(3) // just under 老
    expect(charAt(chars, 380 / 400, 100 / 200, aspect)).toBe(-1) // empty corner
    expect(charAt([], 0.5, 0.5, 1)).toBe(-1)
  })
})
