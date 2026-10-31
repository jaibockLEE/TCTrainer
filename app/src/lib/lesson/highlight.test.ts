import { describe, expect, it } from 'vitest'
import { findTermSpans, grammarTerms, highlightExample, noteHighlighter, patternTerms, splitSpans, suffixTerms, syllableOfChar } from './highlight'
import { parsePinyin } from '../pinyin'
import type { Seg } from './types'

const seg = (h: string, p: string, wordId?: string): Seg => (wordId ? { h, p, wordId } : { h, p })
const marked = (text: string, spans: { start: number; end: number }[]) => spans.map((s) => text.slice(s.start, s.end))

describe('patternTerms', () => {
  it('takes the literal Chinese and ignores placeholders and operators', () => {
    expect(patternTerms('S + 姓 + family name;  S + 叫 + given name / full name')).toEqual(['姓', '叫'])
    expect(patternTerms('S + 在 + place + V (+ O)')).toEqual(['在'])
    expect(patternTerms('A + 比 + B + stative verb (adjective)')).toEqual(['比'])
  })
  it('keeps multi-part terms apart, in order, without duplicates', () => {
    expect(patternTerms('(S) 不但 A，而且 B')).toEqual(['不但', '而且'])
    expect(patternTerms('不管……，都……')).toEqual(['不管', '都'])
    expect(patternTerms('⋯⋯的 modifier + 的')).toEqual(['的'])
    expect(patternTerms('因為 + cause clause，所以 + result clause')).toEqual(['因為', '所以'])
  })
  it('treats an optional literal as a term', () => {
    expect(patternTerms('( 在) NP 上')).toEqual(['在', '上'])
    expect(patternTerms('尤其（是）')).toEqual(['尤其', '是'])
  })
  it('splits on slashes and fullwidth brackets', () => {
    expect(patternTerms('（如果 / 要是）……的話')).toEqual(['如果', '要是', '的話'])
    expect(patternTerms('一點 ﹝都 / 也 ﹞﹝不 / 沒 ﹞')).toEqual(['一點', '都', '也', '不', '沒'])
  })
  it('returns nothing for a pattern without Chinese', () => {
    expect(patternTerms('Topic, comment')).toEqual([])
    expect(patternTerms('Interrogative Pronouns used as Adverbs or Adjectives')).toEqual([])
  })
  it('keeps the numeral zero 〇 inside a term', () => {
    expect(patternTerms('二〇二一 + 年')).toEqual(['二〇二一', '年'])
  })
})

describe('grammarTerms', () => {
  it('uses the pattern when there is no authored highlight', () => {
    expect(grammarTerms({ pattern: 'S + 也 + V' })).toEqual(['也'])
  })
  it('prefers an authored highlight, de-duplicated and without empty fragments', () => {
    expect(grammarTerms({ pattern: 'Topic, comment', highlight: ['哪裡', '誰', '誰', ''] })).toEqual(['哪裡', '誰'])
    expect(grammarTerms({ pattern: 'S + 也 + V', highlight: ['也都'] })).toEqual(['也都'])
  })
  it('lets an empty highlight mean "mark nothing"', () => {
    expect(grammarTerms({ pattern: 'S + 了 + V', highlight: [] })).toEqual([])
  })
})

describe('suffixTerms', () => {
  it('finds terms right after a verb slot', () => {
    expect([...suffixTerms('V + 到 + place / time')]).toEqual(['到'])
    expect([...suffixTerms('V + 得 / 不 + complement (完, 懂, 到, 好...)')].sort()).toEqual(['不', '到', '好', '完', '得', '懂'].sort())
    expect([...suffixTerms('S + 把 + O + V + directional verb + 來 / 去')].sort()).toEqual(['來', '去'])
  })
  it('does not exempt terms that come before the verb', () => {
    expect([...suffixTerms('S + 也 + V + O')]).toEqual([])
    expect([...suffixTerms('S + 給 + someone + V + O')]).toEqual([])
  })
})

describe('findTermSpans', () => {
  it('finds every occurrence of a repeated term', () => {
    const t = '他喜歡吃，我也喜歡吃，也喜歡喝'
    expect(marked(t, findTermSpans(t, ['也']))).toEqual(['也', '也'])
  })
  it('marks both parts of a multi-part term', () => {
    const t = '他不但會說華語，而且會寫字。'
    expect(marked(t, findTermSpans(t, ['不但', '而且']))).toEqual(['不但', '而且'])
  })
  it('takes the longest term at a position and never overlaps', () => {
    const t = '你叫什麼名字？你喜歡什麼？'
    expect(marked(t, findTermSpans(t, ['什麼', '什麼名字']))).toEqual(['什麼名字', '什麼'])
    expect(marked('ABC', findTermSpans('ABC', ['AB', 'BC']))).toEqual(['AB'])
  })
  it('merges adjacent hits into one range', () => {
    const t = '我們都不去。'
    const spans = findTermSpans(t, ['都', '不'])
    expect(marked(t, spans)).toEqual(['都不'])
  })
  it('ignores punctuation and finds nothing when absent or when there are no terms', () => {
    expect(findTermSpans('你好嗎？', ['不但'])).toEqual([])
    expect(findTermSpans('你好嗎？', [])).toEqual([])
    expect(marked('你好嗎？', findTermSpans('你好嗎？', ['嗎？']))).toEqual(['嗎？'])
  })
  it('drops a single character inside a vocabulary word unless the whole word is made of terms', () => {
    const t = '現在他在家。'
    const segs = [seg('現在', 'xiànzài', 'w1'), seg('他', 'tā'), seg('在', 'zài'), seg('家', 'jiā'), seg('。', '')]
    expect(marked(t, findTermSpans(t, ['在']))).toEqual(['在', '在'])
    expect(marked(t, findTermSpans(t, ['在'], segs))).toEqual(['在'])
    const t2 = '他就是張先生。'
    const segs2 = [seg('他', 'tā'), seg('就是', 'jiùshì', 'w2'), seg('張先生', 'Zhāng xiānshēng'), seg('。', '')]
    expect(marked(t2, findTermSpans(t2, ['就', '是'], segs2))).toEqual(['就是'])
  })
  it('keeps chunks the book merely spaced together, and suffix terms inside vocabulary words', () => {
    const t = '你別一直坐著。'
    const segs = [seg('你', 'nǐ'), seg('別', 'bié'), seg('一直', 'yìzhí', 'w3'), seg('坐著', 'zuòzhe'), seg('。', '')]
    expect(marked(t, findTermSpans(t, ['著'], segs))).toEqual(['著'])
    const t2 = '他搬到臺北。'
    const segs2 = [seg('他', 'tā'), seg('搬到', 'bāndào', 'w4'), seg('臺北', 'Táiběi'), seg('。', '')]
    expect(marked(t2, findTermSpans(t2, ['到'], segs2))).toEqual([])
    expect(marked(t2, findTermSpans(t2, ['到'], segs2, new Set(['到'])))).toEqual(['到'])
  })
  it('ignores segs that do not spell the text', () => {
    expect(marked('現在', findTermSpans('現在', ['在'], [seg('現', 'xiàn'), seg('哉', 'zāi')]))).toEqual(['在'])
  })
})

describe('syllableOfChar', () => {
  it('maps characters to syllable ordinals through segs, skipping punctuation and foreign words', () => {
    const ex = {
      hanzi: '我姓Lee，叫明文。',
      pinyin: 'Wǒ xìng Lee, jiào Míngwén.',
      segs: [seg('我', 'wǒ'), seg('姓', 'xìng'), seg('Lee', 'Lee'), seg('，', ''), seg('叫', 'jiào'), seg('明文', 'Míngwén'), seg('。', '')],
    }
    const m = syllableOfChar(ex)!
    expect(m).not.toBeNull()
    expect(m[0]).toBe(0)
    expect(m[1]).toBe(1)
    // chars after the Latin word keep counting from the pinyin line's own syllables
    const bold = highlightExample(ex, ['叫'])
    expect(marked(ex.hanzi, bold.spans)).toEqual(['叫'])
    expect(bold.syllables).toHaveLength(1)
    const toks = parsePinyin(ex.pinyin).filter((t) => t.kind === 'syllable')
    expect(toks[bold.syllables![0]].text).toBe('jiào')
  })
  it('maps multi-character segs written without spaces', () => {
    const ex = { hanzi: '你很忙。', pinyin: 'Nǐ hěn máng.', segs: [seg('你', 'nǐ'), seg('很', 'hěn'), seg('忙', 'máng'), seg('。', '')] }
    expect(syllableOfChar(ex)).toEqual([0, 1, 2, null])
    const ex2 = { hanzi: '因為我忙。', pinyin: 'Yīnwèi wǒ máng.', segs: [seg('因為', 'yīnwèi'), seg('我', 'wǒ'), seg('忙', 'máng'), seg('。', '')] }
    expect(syllableOfChar(ex2)).toEqual([0, 1, 2, 3, null])
  })
  it('falls back to one syllable per character without segs', () => {
    expect(syllableOfChar({ hanzi: '你好嗎？', pinyin: 'Nǐ hǎo ma?' })).toEqual([0, 1, 2, null])
    expect(syllableOfChar({ hanzi: '你好嗎？', pinyin: 'Nǐ hǎo?' })).toBeNull()
    expect(syllableOfChar({ hanzi: '我姓Lee。', pinyin: 'Wǒ xìng Lee.' })).toBeNull()
  })
  it('refuses a mapping the segs cannot back up', () => {
    // seg pinyin has fewer syllables than characters
    expect(syllableOfChar({ hanzi: '不得了', pinyin: 'bùdéliǎo', segs: [seg('不得了', 'bù')] })).toBeNull()
    // segs disagree with the pinyin line
    expect(syllableOfChar({ hanzi: '你好', pinyin: 'Nǐ hǎo', segs: [seg('你', 'nǐ'), seg('好', 'hào')] })).toBeNull()
    // segs that do not spell the hanzi are ignored, then the plain count must still match
    expect(syllableOfChar({ hanzi: '你好', pinyin: 'Nǐ hǎo', segs: [seg('你', 'nǐ')] })).toEqual([0, 1])
  })
  it('counts the numeral zero 〇 as a character', () => {
    const ex = { hanzi: '二〇二一年', pinyin: 'èr líng èr yī nián', segs: [seg('二〇二一', 'èrlíngèryī'), seg('年', 'nián')] }
    expect(syllableOfChar(ex)).toEqual([0, 1, 2, 3, 4])
  })
})

describe('highlightExample', () => {
  const ex = {
    hanzi: '他不但會說華語，而且會寫字。',
    pinyin: 'Tā búdàn huì shuō Huáyǔ, érqiě huì xiě zì.',
    segs: [
      seg('他', 'tā'), seg('不但', 'búdàn'), seg('會', 'huì'), seg('說', 'shuō'), seg('華語', 'Huáyǔ'), seg('，', ''),
      seg('而且', 'érqiě'), seg('會', 'huì'), seg('寫', 'xiě'), seg('字', 'zì'), seg('。', ''),
    ],
  }
  it('marks the hanzi and the matching pinyin syllables of a multi-part term', () => {
    const h = highlightExample(ex, ['不但', '而且'])
    expect(marked(ex.hanzi, h.spans)).toEqual(['不但', '而且'])
    // 他(0) 不(1) 但(2) 會(3) 說(4) 華(5) 語(6) 而(7) 且(8)
    expect(h.syllables).toEqual([1, 2, 7, 8])
  })
  it('marks only the hanzi when the pinyin cannot be mapped, never a guessed syllable', () => {
    const h = highlightExample({ ...ex, pinyin: 'Tā búdàn huì shuō Huáyǔ' }, ['不但'])
    expect(marked(ex.hanzi, h.spans)).toEqual(['不但'])
    expect(h.syllables).toBeNull()
  })
  it('reports nothing for an example without the term', () => {
    expect(highlightExample(ex, ['雖然'])).toEqual({ spans: [], syllables: [] })
  })
  it('marks every syllable of a repeated term', () => {
    const e2 = { hanzi: '我也去，他也去。', pinyin: 'Wǒ yě qù, tā yě qù.' }
    const h = highlightExample(e2, ['也'])
    expect(h.syllables).toEqual([1, 4])
  })
})

describe('splitSpans', () => {
  it('cuts text into plain and strong parts that join back', () => {
    const parts = splitSpans('我也去。', [{ start: 1, end: 2 }])
    expect(parts).toEqual([{ text: '我', strong: false }, { text: '也', strong: true }, { text: '去。', strong: false }])
    expect(parts.map((p) => p.text).join('')).toBe('我也去。')
    expect(splitSpans('你好', [])).toEqual([{ text: '你好', strong: false }])
  })
})

describe('noteHighlighter', () => {
  it('derives terms and the suffix exemption from the pattern, but not for authored lists', () => {
    const n = noteHighlighter({ pattern: 'V + 到 + place / time' })
    expect(n.terms).toEqual(['到'])
    expect(n.keep?.has('到')).toBe(true)
    const a = noteHighlighter({ pattern: 'Topic', highlight: ['誰'] })
    expect(a.terms).toEqual(['誰'])
    expect(a.keep).toBeUndefined()
  })
})
