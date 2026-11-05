import { describe, expect, it } from 'vitest'
import words from '../data/words.json'
import { parsePinyin, toZhuyin } from './pinyin'

describe('pinyin', () => {
  it('splits and converts common words', () => {
    expect(toZhuyin('lǎoshī')).toBe('ㄌㄠˇ ㄕ')
    expect(toZhuyin('jiějie')).toBe('ㄐㄧㄝˇ ˙ㄐㄧㄝ')
    expect(toZhuyin('nǎr')).toBe('ㄋㄚˇㄦ')
    expect(toZhuyin('xīngqí')).toBe('ㄒㄧㄥ ㄑㄧˊ')
    expect(toZhuyin('nǚ\'ér')).toBe('ㄋㄩˇ ㄦˊ')
    expect(toZhuyin('yínháng')).toBe('ㄧㄣˊ ㄏㄤˊ')
    expect(toZhuyin('Měiguórén')).toBe('ㄇㄟˇ ㄍㄨㄛˊ ㄖㄣˊ')
    expect(toZhuyin('yǒu yìdiǎn')).toBe('ㄧㄡˇ ㄧˋ ㄉㄧㄢˇ')
    expect(toZhuyin('qù')).toBe('ㄑㄩˋ')
    expect(toZhuyin('shì')).toBe('ㄕˋ')
  })
  it('parses every word list entry', () => {
    const bad = words.filter((w) =>
      parsePinyin(w.pinyin).some((t) => t.kind === 'other' && /[a-zà-ǜ]/i.test(t.text)))
    expect(bad.map((w) => `${w.hanzi} ${w.pinyin}`)).toEqual([])
  })
})

describe('retone', () => {
  it('moves tone marks to the right vowel', async () => {
    const { retone } = await import('./pinyin')
    expect(retone('hǎo', 'hao', 4)).toBe('hào')
    expect(retone('dōu', 'dou', 2)).toBe('dóu')
    expect(retone('guì', 'gui', 3)).toBe('guǐ')
    expect(retone('Táiwān'.slice(0, 3), 'tai', 1)).toBe('Tāi')
    expect(retone('nǚ', 'nü', 4)).toBe('nǜ')
    expect(retone('ma', 'ma', 3)).toBe('mǎ')
    expect(retone('mā', 'ma', 5)).toBe('ma')
  })
})

describe('distractors', () => {
  it('gives a tile bank with the own syllables of the word and distinct distractors for every word', async () => {
    const { syllablesOf } = await import('./pinyinPick')
    const { pinyinTilesFor, meaningOptions, displayPinyin } = await import('./distractors')
    const { STUDY_WORDS } = await import('./vocab')
    for (const w of STUDY_WORDS) {
      const own = syllablesOf(displayPinyin(w).split('/')[0])
      if (!own.length) continue
      const tiles = pinyinTilesFor(w)
      for (const s of own) expect(tiles.filter((t) => t === s.plain).length, w.hanzi).toBe(own.filter((x) => x.plain === s.plain).length)
      const rest = [...tiles]
      for (const s of own) rest.splice(rest.indexOf(s.plain), 1)
      expect(new Set(rest).size, w.hanzi).toBe(rest.length)
      const m = meaningOptions(w)
      expect(new Set(m).size, w.hanzi).toBe(4)
      expect(m).toContain(w.english)
    }
  }, 30_000)
})
