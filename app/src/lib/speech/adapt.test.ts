import { describe, expect, it } from 'vitest'
import { matchTexts } from '../speechMatch'
import { expectedSyllables, type SyllableResult } from '../tones/classify'
import { CLOSE_TONE_OVER, speechScoreFor, syllablesFromChars, toneVerdictOf } from './adapt'

const tone = (correct: boolean | null, over?: number): SyllableResult =>
  ({ text: 'x', expected: 1, heard: 1, correct, shape: null, ...(over === undefined ? {} : { over }) })

describe('toneVerdictOf', () => {
  it('maps the tone check to right / close / wrong / unchecked', () => {
    expect(toneVerdictOf(tone(true, -0.5))).toBe('right')
    expect(toneVerdictOf(tone(false, 0.4))).toBe('close')
    expect(toneVerdictOf(tone(false, CLOSE_TONE_OVER))).toBe('close')
    expect(toneVerdictOf(tone(false, CLOSE_TONE_OVER + 0.01))).toBe('wrong')
    expect(toneVerdictOf(tone(false))).toBe('wrong')
    expect(toneVerdictOf(tone(null))).toBe('unchecked')
    expect(toneVerdictOf(undefined)).toBe('unchecked')
  })
})

describe('syllablesFromChars', () => {
  it('is unchecked without a character check', () => {
    expect(syllablesFromChars(['nǐ', 'hǎo'], null)).toEqual([undefined, undefined])
  })
  it('heard and sound-alike characters give the target syllable, missed ones null', () => {
    const m = matchTexts('你好嗎', ['你號'])
    const out = syllablesFromChars(['nǐ', 'hǎo', 'ma'], m)
    expect(out[0]).toBe('nǐ')
    expect(out[1]).toBe('hǎo') // 號 is a sound-alike of 好
    expect(out[2]).toBeNull()
  })
  it('maps by relative position when counts differ (digits)', () => {
    const m = matchTexts('2020年', ['二零二零年'])
    const out = syllablesFromChars(['èr', 'líng', 'èr', 'líng', 'nián'], m)
    expect(out.every((x) => x !== null && x !== undefined)).toBe(true)
  })
})

describe('speechScoreFor', () => {
  const expected = expectedSyllables('nǐ hǎo ma')
  const allRight = { syllables: [tone(true), tone(true), tone(true)] }
  it('words right and tones right: 100', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), allRight)
    expect(r).toMatchObject({ score: 100, used: 'both', passed: true })
  })
  it('words right, every tone wrong: 60, partial rather than a hard fail', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), { syllables: [tone(false, 5), tone(false, 5), tone(false, 5)] })
    expect(r).toMatchObject({ score: 60, wordScore: 100, toneScore: 0, passed: false })
  })
  it('a sound-alike homophone (merger) counts as a right word', () => {
    // 事 (shi) heard for 四 (si): the Taiwan merger.
    const r = speechScoreFor(expectedSyllables('sì'), matchTexts('四', ['事']), { syllables: [tone(true)] })
    expect(r).toMatchObject({ wordScore: 100, score: 100 })
  })
  it('no word check: tones only', () => {
    expect(speechScoreFor(expected, null, allRight)).toMatchObject({ used: 'tones', score: 100, wordScore: null })
  })
  it('no tone analysis: words only', () => {
    expect(speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), null)).toMatchObject({ used: 'words', score: 100, toneScore: null })
  })
  it('neutral-tone syllables are never tone-checked', () => {
    const neutral = expectedSyllables('ma') // "ma" has no mark: neutral
    expect(neutral[0].tone).toBe(5)
    expect(speechScoreFor(neutral, null, { syllables: [tone(true)] }).used).toBe('none')
  })
  it('nothing: none', () => {
    expect(speechScoreFor(expected, null, null).used).toBe('none')
  })
})
