import { describe, expect, it } from 'vitest'
import { matchTexts } from '../speechMatch'
import { expectedSyllables, type SyllableResult } from '../tones/classify'
import { allGood, charMark, charMarks } from './marks'
import { speechScoreFor } from './adapt'
import { speechTier } from './score'

const tone = (correct: boolean | null, over?: number): SyllableResult =>
  ({ text: 'x', expected: 1, heard: 1, correct, shape: null, ...(over === undefined ? {} : { over }) })

describe('charMark', () => {
  it('heard with the tone right (or not judged at all: neutral tone, no pitch analysis): green', () => {
    expect(charMark({ status: 'heard', tone: 'right' })).toEqual({ mark: 'good', reason: 'right' })
    expect(charMark({ status: 'heard', tone: 'unchecked' })).toEqual({ mark: 'good', reason: 'right' })
    expect(charMark({ status: 'heard' })).toEqual({ mark: 'good', reason: 'right' })
  })
  // Deliberate change (owner, 2026-12, "Amber is good"): a heard character whose pitch the analysis could not measure
  // (the grey "·" chip) was green; it is amber now, so "Perfect!" needs every tone confirmed.
  it('heard but the pitch could not be measured (unclear): amber, not green', () => {
    expect(charMark({ status: 'heard', tone: 'unchecked', unclear: true })).toEqual({ mark: 'close', reason: 'tone-unclear' })
    expect(charMark({ status: 'heard', unclear: true })).toEqual({ mark: 'close', reason: 'tone-unclear' })
    // A sound-alike or a miss keeps its own reason.
    expect(charMark({ status: 'sound-alike', tone: 'unchecked', unclear: true })).toEqual({ mark: 'close', reason: 'sound-alike' })
    expect(charMark({ status: 'missed', tone: 'unchecked', unclear: true })).toEqual({ mark: 'bad', reason: 'missed' })
  })
  it('heard with a tone tip: amber', () => {
    expect(charMark({ status: 'heard', tone: 'right', hint: true })).toEqual({ mark: 'close', reason: 'tone-tip' })
  })
  it('heard with the tone just missed (or off): amber, never red (the recogniser wrote the character)', () => {
    expect(charMark({ status: 'heard', tone: 'close' })).toEqual({ mark: 'close', reason: 'tone-close' })
    expect(charMark({ status: 'heard', tone: 'wrong' })).toEqual({ mark: 'close', reason: 'tone-close' })
  })
  it('a sound-alike: amber, whatever the tone unless it is clearly wrong', () => {
    expect(charMark({ status: 'sound-alike', tone: 'right' })).toEqual({ mark: 'close', reason: 'sound-alike' })
    expect(charMark({ status: 'sound-alike', tone: 'close' })).toEqual({ mark: 'close', reason: 'sound-alike' })
    expect(charMark({ status: 'sound-alike' })).toEqual({ mark: 'close', reason: 'sound-alike' })
  })
  it('a sound-alike with a clearly wrong tone (a homophone with another tone): red', () => {
    expect(charMark({ status: 'sound-alike', tone: 'wrong' })).toEqual({ mark: 'bad', reason: 'tone-wrong' })
  })
  it('an English stand-in ("Zero" for 雞肉): amber', () => {
    expect(charMark({ status: 'sound-alike', latin: true, tone: 'right' })).toEqual({ mark: 'close', reason: 'latin' })
    expect(charMark({ status: 'sound-alike', latin: true, tone: 'wrong' })).toEqual({ mark: 'close', reason: 'latin' })
  })
  it('not heard: red', () => {
    expect(charMark({ status: 'missed' })).toEqual({ mark: 'bad', reason: 'missed' })
    expect(charMark({ status: 'missed', tone: 'right' })).toEqual({ mark: 'bad', reason: 'missed' })
  })
})

describe('charMarks', () => {
  it('pairs each character with its syllable; punctuation gets no mark', () => {
    const m = matchTexts('你好，嗎', ['你好嗎'])
    const marks = charMarks(m, [{ verdict: 'right', hint: false }, { verdict: 'right', hint: true }, { verdict: 'unchecked', hint: false }])
    expect(marks.map((x) => x?.mark ?? null)).toEqual(['good', 'close', null, 'good'])
  })
  it('without tone calls only the word check counts', () => {
    const m = matchTexts('你好嗎', ['你壕'])
    expect(charMarks(m, []).map((x) => x?.mark)).toEqual(['good', 'close', 'bad'])
  })
  it('a character paired with several syllables (a digit) takes the worst', () => {
    const m = matchTexts('2020年', ['二零二零年'])
    const calls = [{ verdict: 'right', hint: false }, { verdict: 'right', hint: true }, { verdict: 'right', hint: false }, { verdict: 'right', hint: false }, { verdict: 'right', hint: false }] as const
    const marks = charMarks(m, calls).filter((x) => x !== null)
    expect(marks.some((x) => x!.mark === 'close')).toBe(true)
  })
  it('allGood: every scored character green; nothing scored is not "all good"', () => {
    expect(allGood([{ mark: 'good', reason: 'right' }, null])).toBe(true)
    expect(allGood([{ mark: 'good', reason: 'right' }, { mark: 'close', reason: 'tone-tip' }])).toBe(false)
    expect(allGood([null])).toBe(false)
  })
})

describe('Perfect only when every character is green (owner, 2026-12)', () => {
  const expected = expectedSyllables('nǐ hǎo ma')
  it('words and tones right: perfect, all green', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), { syllables: [tone(true), tone(true), tone(true)] })
    expect(r.marks?.map((x) => x?.mark)).toEqual(['good', 'good', 'good'])
    expect(speechTier(r)).toBe('perfect')
  })
  it('words heard exactly but the pitch disagreed (tone tips): score 100, yet "pass", not "Perfect!", and the marks amber', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), { syllables: [tone(false, 5), tone(true), tone(true)] })
    expect(r.score).toBe(100)
    expect(r.marks?.map((x) => x?.mark)).toEqual(['close', 'good', 'good'])
    expect(speechTier(r)).toBe('pass')
  })
  it('a sound-alike: amber and not perfect', () => {
    const r = speechScoreFor(expectedSyllables('sì'), matchTexts('四', ['事']), { syllables: [tone(true)] })
    expect(r.marks?.map((x) => x?.mark)).toEqual(['close'])
    expect(speechTier(r)).toBe('pass')
  })
  it('a missed character: red', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好']), { syllables: [tone(true), tone(true), tone(true)] })
    expect(r.marks?.map((x) => x?.mark)).toEqual(['good', 'good', 'bad'])
    expect(speechTier(r)).not.toBe('perfect')
  })
  it('a tone the pitch analysis could not measure: its character amber (grey chip), not perfect', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), { syllables: [tone(true), tone(null), tone(null)] })
    // 好 (tone 3) unmeasured: amber; 嗎 (neutral tone) is never tone-checked: green.
    expect(r.marks?.map((x) => x?.mark)).toEqual(['good', 'close', 'good'])
    expect(r.marks?.[1]?.reason).toBe('tone-unclear')
    expect(r.toneVerdicts[1]).toBe('unchecked')
    expect(speechTier(r)).toBe('pass')
  })
  it('a pitch analysis with fewer syllables than expected: the missing ones count as unmeasured (amber)', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), { syllables: [tone(true)] })
    expect(r.marks?.map((x) => x?.mark)).toEqual(['good', 'close', 'good'])
  })
  it('no pitch analysis at all (word check only): marks judge the words only, all green and Perfect stays possible', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), null)
    expect(r.marks?.map((x) => x?.mark)).toEqual(['good', 'good', 'good'])
    expect(speechTier(r)).toBe('perfect')
  })
  it('no word check: no marks, the tier is decided by the score as before', () => {
    const r = speechScoreFor(expected, null, { syllables: [tone(true), tone(true), tone(true)] })
    expect(r.marks).toBeNull()
    expect(speechTier(r)).toBe('perfect')
  })
  it('speechTier without marks keeps the old rule', () => {
    expect(speechTier({ score: 95, passed: true, wordScore: 100, used: 'both' })).toBe('perfect')
    expect(speechTier({ score: 95, passed: true, wordScore: 100, used: 'both', marks: [{ mark: 'close' }] })).toBe('pass')
  })
})
