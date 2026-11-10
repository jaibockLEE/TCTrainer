import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CEDICT_FILE } from './cedict'
import { bookLexicon, cleanOcrText, hanziCount, mergeLexicons, numberedToMarks, parseCedict, segment, type Lexicon } from './words'

describe('numberedToMarks', () => {
  it.each([
    ['ni3 hao3', 'nǐ hǎo'],
    ['lao3 shi1', 'lǎo shī'],
    ['lv4', 'lǜ'],
    ['nu:3 er2', 'nǚ ér'],
    ['xiu1', 'xiū'],
    ['gui4', 'guì'],
    ['dou1', 'dōu'],
    ['ma5', 'ma'],
    ['de', 'de'],
    ['Wang2', 'Wáng'],
    ['Ou1 zhou1', 'Ōu zhōu'],
    ['yi1 dian3 r5', 'yī diǎnr'],
    ['A1 li3 shan1', 'Ā lǐ shān'],
    ['er4', 'èr'],
  ])('%s → %s', (a, b) => expect(numberedToMarks(a)).toBe(b))
  it('keeps separators', () => {
    expect(numberedToMarks('yi1 , er4')).toBe('yī, èr')
  })
})

describe('parseCedict', () => {
  it('reads lines, several readings per word, skips comments', () => {
    const lex = parseCedict('# header\n好\thao3\tgood/appropriate; proper\n好\thao4\tto be fond of\n老師\tlao3 shi1\tteacher\n')
    expect(lex.get('好')).toEqual([{ pinyin: 'hǎo', english: 'good; appropriate; proper' }, { pinyin: 'hào', english: 'to be fond of' }])
    expect(lex.get('老師')?.[0].pinyin).toBe('lǎo shī')
    expect(lex.size).toBe(2)
  })
  it('the shipped file parses, has the licence header and common words', () => {
    const dir = resolve(__dirname, '../../../public/cedict')
    expect(readdirSync(dir)).toContain(CEDICT_FILE)
    const text = readFileSync(resolve(dir, CEDICT_FILE), 'utf8')
    expect(text).toMatch(/Creative Commons Attribution-ShareAlike 4\.0/)
    expect(text).toMatch(/Adapted from CC-CEDICT/)
    const lex = parseCedict(text)
    expect(lex.size).toBeGreaterThan(100_000)
    expect(lex.get('你好')?.[0].pinyin).toBe('nǐ hǎo')
    expect(lex.get('天氣')?.[0].english).toMatch(/weather/)
  })
})

describe('cleanOcrText', () => {
  it('removes the reader\'s spaces between hanzi and makes Latin marks full-width', () => {
    expect(cleanOcrText('你 好 , 我 是 老師 。\n今天 天 氣 很 好\n')).toBe('你好，我是老師。\n今天天氣很好')
  })
  it('keeps spaces inside Latin text and drops blank lines', () => {
    expect(cleanOcrText('  Taipei 101  \n\n台 北')).toBe('Taipei 101\n台北')
  })
})

describe('segment', () => {
  const lex: Lexicon = parseCedict('今天\tjin1 tian1\ttoday\n天\ttian1\tday\n天氣\ttian1 qi4\tweather\n很\then3\tvery\n好\thao3\tgood\n老師\tlao3 shi1\tteacher\n')
  it('longest match first', () => {
    expect(segment('今天天氣很好', lex).map((t) => t.text)).toEqual(['今天', '天氣', '很', '好'])
  })
  it('unknown hanzi become single tokens without senses; other text is grouped', () => {
    const t = segment('我是老師, OK!', lex)
    expect(t.map((x) => [x.text, x.hanzi, !!x.senses])).toEqual([['我', true, false], ['是', true, false], ['老師', true, true], [', OK!', false, false]])
  })
  it('book words come first, with our wording, then the dictionary\'s other readings', () => {
    const merged = mergeLexicons(bookLexicon(), parseCedict('好\thao3\tgood/well\n好\thao4\tto be fond of\n老師\tlao3 shi1\tteacher\n'))
    const hao = merged.get('好')!
    expect(hao[0].word?.id).toBe('b1-1-2')
    expect(hao[0].english).toBe('good; fine')
    expect(hao.filter((s) => !s.word).map((s) => s.pinyin)).toEqual(['hào'])
    expect(hao.every((s, i) => !s.word || hao.slice(0, i).every((x) => x.word))).toBe(true)
    expect(merged.get('老師')![0].word).toBeDefined()
    // 'lǎoshī' (book) and 'lǎo shī' (CC-CEDICT) are the same reading: listed once.
    expect(merged.get('老師')).toHaveLength(1)
  })
  it('book phrases with variants and brackets are found by their written form', () => {
    const book = bookLexicon()
    expect(book.get('什麼')?.[0].pinyin).toBe('shénme')
    for (const [k] of book) expect([...k].every((c) => /[㐀-鿿豈-﫿]/.test(c)), k).toBe(true)
  })
  it('hanziCount', () => {
    expect(hanziCount('abc 你好!')).toBe(2)
  })
})
