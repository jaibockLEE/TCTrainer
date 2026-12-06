import { describe, expect, it } from 'vitest'
import { matchSegments, matchTexts, latinNoteText } from '../speechMatch'
import { speechScoreFor, latinStandIns } from './adapt'
import { englishKey, keysMatch, latinSoundsLike, markedSyllable, pinyinKey } from './latinSound'
import { classifyHeard } from './wordRound'

describe('sound keys', () => {
  it('pinyin syllables', () => {
    expect(pinyinKey('ji')).toBe('SV')
    expect(pinyinKey('rou')).toBe('RV')
    expect(pinyinKey('ming')).toBe('MVN')
    expect(pinyinKey('zhi')).toBe('SV')
    expect(pinyinKey('an')).toBe('VN')
    expect(pinyinKey('yi')).toBe('V')
    expect(pinyinKey('er')).toBe('VR')
  })

  it('English words', () => {
    expect(englishKey('Zero')).toBe('SVRV')
    expect(englishKey('hello')).toBe('GVLV')
    expect(englishKey('she')).toBe('SV')
    expect(englishKey('phone')).toBe('FVN') // ph = f, silent final e
    expect(englishKey('a')).toBe('') // too short to mean anything
  })

  it('keys must be equal when short; one class off is allowed only for long keys; vowels alone never match', () => {
    expect(keysMatch('SVRV', 'SVRV')).toBe(true)
    expect(keysMatch('SVRV', 'SVLV')).toBe(false)
    expect(keysMatch('SVNMVNSV', 'SVNMVNS')).toBe(true)
    expect(keysMatch('V', 'V')).toBe(false)
    expect(keysMatch('VV', 'VV')).toBe(false)
  })
})

describe('latinSoundsLike', () => {
  it('"Zero" sounds like jī ròu (雞肉), the owner\'s example', () => {
    expect(latinSoundsLike('Zero', [['ji'], ['rou']])).toBe(true)
  })

  it('random English against unrelated syllables does not', () => {
    expect(latinSoundsLike('hello', [['ji'], ['rou']])).toBe(false)
    expect(latinSoundsLike('Zero', [['san'], ['ming'], ['zhi']])).toBe(false)
    expect(latinSoundsLike('computer', [['ni'], ['hao']])).toBe(false)
    expect(latinSoundsLike('OK', [['ni'], ['hao']])).toBe(false)
  })

  it('any reading of a character may be meant', () => {
    expect(latinSoundsLike('Zero', [['qi', 'ji'], ['rou']])).toBe(true)
  })
})

describe('Latin stand-ins in the character check', () => {
  it('"Zero三明治" for 雞肉三明治: 雞肉 sounded like it (≈), the rest heard; never "heard" for the English', () => {
    const m = matchTexts('雞肉三明治', ['Zero三明治'])
    expect(m.chars.map((c) => c.status)).toEqual(['sound-alike', 'sound-alike', 'heard', 'heard', 'heard'])
    expect(m.heard).toBe(3)
    expect(m.latin).toEqual([{ heard: 'Zero', chars: [0, 1], pinyin: 'jīròu' }])
    expect(latinNoteText(m)).toBe('Zero ≈ jīròu')
    expect(m.recognized).toBe('Zero三明治')
  })

  it('unrelated English stays missed and adds no note', () => {
    const m = matchTexts('雞肉三明治', ['hello三明治'])
    expect(m.chars.slice(0, 2).map((c) => c.status)).toEqual(['missed', 'missed'])
    expect(m.latin).toBeUndefined()
    expect(latinNoteText(m)).toBe('')
  })

  it('the English must sit where the characters belong (not after the part that was heard after them)', () => {
    const m = matchTexts('雞肉三明治', ['三明治 zero'])
    expect(m.chars[0].status).toBe('missed')
    expect(m.chars[1].status).toBe('missed')
  })

  it('an alternative with the real characters wins over one with English', () => {
    const m = matchSegments('雞肉三明治', [{ alternatives: ['Zero三明治', '雞肉三明治'] }])
    expect(m.heard).toBe(5)
    expect(m.latin).toBeUndefined()
  })

  it('a line with nothing missed is never touched by English in it', () => {
    const m = matchTexts('三明治', ['OK三明治'])
    expect(m.heard).toBe(3)
    expect(m.latin).toBeUndefined()
  })

  it('the speech score gives such characters half the word credit, not full', () => {
    const syl = (text: string, tone: 1 | 2 | 3 | 4 | 5) => ({ text, tone }) as never
    const expected = [syl('jī', 1), syl('ròu', 4), syl('sān', 1), syl('míng', 2), syl('zhì', 4)]
    const m = matchTexts('雞肉三明治', ['Zero三明治'])
    expect(latinStandIns(['jī', 'ròu', 'sān', 'míng', 'zhì'], m)).toEqual([true, true, false, false, false])
    const score = speechScoreFor(expected, m, null)
    expect(score.perSyllable.map((s) => s.word)).toEqual([0.5, 0.5, 1, 1, 1])
    expect(score.wordScore).toBe(80)
    const exact = speechScoreFor(expected, matchTexts('雞肉三明治', ['雞肉三明治']), null)
    expect(exact.wordScore).toBe(100)
  })

  it('"Say it in Chinese": English alone that sounds like the whole word is close, never right; unrelated English keeps listening', () => {
    expect(classifyHeard('雞肉', [{ alternatives: ['Zero'] }])).toBe('close')
    expect(classifyHeard('雞肉', [{ alternatives: ['hello'] }])).toBeNull()
    expect(classifyHeard('雞肉', [{ alternatives: ['雞肉'] }])).toBe('right')
  })
})

describe('markedSyllable', () => {
  it('puts the tone mark on the right vowel', () => {
    expect(markedSyllable('ji1')).toBe('jī')
    expect(markedSyllable('rou4')).toBe('ròu')
    expect(markedSyllable('hao3')).toBe('hǎo')
    expect(markedSyllable('gui4')).toBe('guì')
    expect(markedSyllable('lv3')).toBe('lǚ')
    expect(markedSyllable('ma5')).toBe('ma')
  })
})
