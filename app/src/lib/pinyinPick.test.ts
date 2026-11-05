import { describe, expect, it } from 'vitest'
import { composePinyin, gradePinyinPick, optionText, pinyinPickOptions, readingsOf, syllablesOf } from './pinyinPick'
import { mulberry32 } from './lesson/rng'

const rng = (seed = 1) => mulberry32(seed)
const base = (p: string) => syllablesOf(p).map((s) => s.base).join(' ')

describe('syllablesOf / optionText / composePinyin', () => {
  it('reads tones and strips them', () => {
    expect(syllablesOf('nǐ hǎo').map((s) => [s.plain, s.tone])).toEqual([['ni', 3], ['hao', 3]])
    expect(optionText('Nǐ hǎo')).toBe('ni hao')
    expect(syllablesOf('ma')[0].tone).toBe(5)
    expect(optionText('nǚ')).toBe('nü')
    expect(optionText('huār')).toBe('huar')
  })
  it('puts a tone on a toneless option', () => {
    expect(composePinyin('ma', [2])).toBe('má')
    expect(composePinyin('ni hao', [3, 3])).toBe('nǐ hǎo')
    expect(composePinyin('ma', [5])).toBe('ma')
    expect(composePinyin('lü', [3])).toBe('lǚ')
    expect(composePinyin('xue sheng', [2, 1])).toBe('xué shēng')
  })
  it('lists the readings of a two-reading answer', () => {
    expect(readingsOf('hàn / hé')).toEqual(['hàn', 'hé'])
    expect(readingsOf('mā')).toEqual(['mā'])
  })
})

describe('gradePinyinPick', () => {
  it('is right only when the sound and the tone are right', () => {
    expect(gradePinyinPick('mā', 'ma', [1])).toEqual({ correct: true })
    expect(gradePinyinPick('mā', 'ma', [2])).toEqual({ correct: false, fault: 'tone' })
    expect(gradePinyinPick('mā', 'ba', [1])).toEqual({ correct: false, fault: 'sound' })
    expect(gradePinyinPick('mā', 'ba', [2])).toEqual({ correct: false, fault: 'sound' })
  })
  it('needs every syllable right', () => {
    expect(gradePinyinPick('nǐ hǎo', 'ni hao', [3, 3]).correct).toBe(true)
    expect(gradePinyinPick('nǐ hǎo', 'ni hao', [3, 4])).toEqual({ correct: false, fault: 'tone' })
    expect(gradePinyinPick('nǐ hǎo', 'ni hao', [3])).toEqual({ correct: false, fault: 'tone' })
  })
  it('knows the neutral tone (5) and accepts either reading of a two-reading answer', () => {
    expect(gradePinyinPick('ma', 'ma', [5]).correct).toBe(true)
    expect(gradePinyinPick('ma', 'ma', [1]).correct).toBe(false)
    expect(gradePinyinPick('hàn / hé', 'han', [4]).correct).toBe(true)
    expect(gradePinyinPick('hàn / hé', 'he', [2]).correct).toBe(true)
    expect(gradePinyinPick('hàn / hé', 'he', [4])).toEqual({ correct: false, fault: 'tone' })
  })
  it('handles erhua', () => {
    expect(gradePinyinPick('huār', 'huar', [1]).correct).toBe(true)
  })
})

describe('pinyinPickOptions', () => {
  const cands = ['má', 'mǎ', 'mà', 'bā', 'pá', 'fǎ', 'dà', 'nǐ', 'lái', 'wǒ', 'tā', 'mèi', 'mén']
  it('gives the answer once plus different pinyin, never a tone variant of it', () => {
    for (let seed = 1; seed < 25; seed++) {
      const o = pinyinPickOptions('mā', cands, rng(seed))
      expect(o).toHaveLength(4)
      expect(o.filter((x) => x === 'ma')).toHaveLength(1)
      expect(new Set(o.map(base)).size).toBe(4)
      for (const x of o) expect(x).not.toMatch(/[āáǎà]/)
    }
  })
  it('is deterministic per seed and moves the answer around', () => {
    expect(pinyinPickOptions('mā', cands, rng(5))).toEqual(pinyinPickOptions('mā', cands, rng(5)))
    const at = new Set(Array.from({ length: 40 }, (_, i) => pinyinPickOptions('mā', cands, rng(i + 1)).indexOf('ma')))
    expect(at.size).toBeGreaterThan(2)
  })
  it('prefers look-alikes of the same length', () => {
    const o = pinyinPickOptions('nǐ hǎo', ['nǐ', 'lái', 'ní hǎo', 'lǐ hào', 'bā bā', 'wǒ men', 'dà', 'wǒ'], rng(1))
    expect(o.filter((x) => syllablesOf(x).length === 2)).toHaveLength(4)
  })
  it('skips candidates that only differ by tone from the answer or each other', () => {
    const o = pinyinPickOptions('mā', ['má', 'mǎ', 'bā', 'bá', 'pā'], rng(2), ['ma', 'ba', 'pa', 'da', 'ta', 'na', 'la', 'ga', 'ka', 'ha', 'fa', 'sa'])
    expect(new Set(o.map(base)).size).toBe(o.length)
    expect(o).toHaveLength(4)
  })
  it('falls back to the syllable inventory when there are no other candidates', () => {
    const o = pinyinPickOptions('mā', [], rng(3), ['ma', 'ba', 'pa', 'na', 'da', 'ta', 'la', 'ga', 'ka', 'ha', 'fa', 'sa'])
    expect(o).toHaveLength(4)
    expect(o).toContain('ma')
    expect(new Set(o).size).toBe(4)
    // With no inventory at all it still finds look-alikes among the syllables the parser knows.
    expect(pinyinPickOptions('mā', [], rng(3))).toHaveLength(4)
  })
  it('builds two-syllable fallbacks, one look-alike per syllable', () => {
    const o = pinyinPickOptions('xué shēng', [], rng(4))
    expect(o).toHaveLength(4)
    for (const x of o) expect(syllablesOf(x)).toHaveLength(2)
  })
  it('returns nothing for text that is not pinyin', () => {
    expect(pinyinPickOptions('…', ['má'], rng(1))).toEqual([])
  })
})
