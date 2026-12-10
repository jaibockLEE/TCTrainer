import { describe, expect, it } from 'vitest'
import { matchTexts } from '../speechMatch'
import { classifyTones, expectedSyllables, lateLowRise, type SyllableResult } from '../tones/classify'
import { CLOSE_TONE_OVER, modelAgrees, speechScoreFor, syllablesFromChars, toneCalls, toneVerdictOf } from './adapt'
import { speechTier } from './score'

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
  it('words heard exactly, every tone "wrong" by pitch: the recogniser overrules, tones shown as hints (owner, 2026-12)', () => {
    // Before: 60, "Almost there" next to green characters. After: the tones count, each with a soft hint and no cross.
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['你好嗎']), { syllables: [tone(false, 5), tone(false, 5), tone(false, 5)] })
    expect(r).toMatchObject({ score: 100, wordScore: 100, toneScore: 100, passed: true })
    expect(r.toneHints).toEqual([true, true, false]) // 嗎 is neutral: never checked, never a hint
  })
  it('words only sound-alike (another tone), every tone wrong: the pitch check stands (60, not a pass)', () => {
    const r = speechScoreFor(expected, matchTexts('你好嗎', ['泥豪嗎']), { syllables: [tone(false, 5), tone(false, 5), tone(false, 5)] })
    expect(r).toMatchObject({ wordScore: 100, toneScore: 0, score: 60, passed: false })
    expect(r.toneHints).toEqual([false, false, false])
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

describe('tone 3 vs tone 2, and the model voice (owner, 2026-12: 好 hǎo marked "sounded rising")', () => {
  const hao = expectedSyllables('hǎo')
  // Low and level, then rising at the end: the learner's contour from the owner's screenshot (template units, 0 = mid voice).
  const lowLevelRise = [-2.2, -2.4, -2.5, -1.6, 0.6]
  // A true tone 2: rising from early on, from the middle of the voice.
  const trueRise = [-0.6, 0.3, 1.2, 2.2, 3.2]
  // The model voice's 好: the full dip and rise.
  const modelDip = [-3.6, -4.4, -5, -3.9, -0.9]

  it('lateLowRise: a low level start with a late rise; not a rise from early on', () => {
    expect(lateLowRise(lowLevelRise)).toBe(true)
    expect(lateLowRise(modelDip)).toBe(true)
    expect(lateLowRise(trueRise)).toBe(false)
    expect(lateLowRise([1.5, 1.4, 1.5, 1.6, 3])).toBe(false) // starts high
  })
  it('the classifier accepts a low-level-then-rise 好 as tone 3', () => {
    const r = classifyTones([lowLevelRise], hao, { shiftRange: 0 })
    expect(r.syllables[0]).toMatchObject({ correct: true, heard: 3 })
  })
  it('the classifier still flags a true tone 2 on a tone-3 target', () => {
    const r = classifyTones([trueRise], hao, { shiftRange: 0 })
    expect(r.syllables[0].correct).toBe(false)
    expect(r.syllables[0].heard).not.toBe(3)
  })
  it('modelAgrees: same shape agrees (any height), an opposite movement does not', () => {
    expect(modelAgrees(lowLevelRise, modelDip)).toBe(true)
    expect(modelAgrees(modelDip.map((v) => v + 3), modelDip)).toBe(true)
    expect(modelAgrees([3, 2, 1, 0, -1], [-1, 0, 1, 2, 3])).toBe(false)
    expect(modelAgrees([0.1, 0, 0.2, 0.1, 0], [0, 0.1, 0, 0.2, 0.1])).toBe(true) // both level
    expect(modelAgrees(null, modelDip)).toBe(false)
  })
  it('the screenshot case: 好 heard as 好, pitch said "rising" -> a pass, no cross, at most a hint (amber, so not "Perfect!")', () => {
    const pitchWrong = { syllables: [{ text: 'hǎo', expected: 3 as const, heard: 2 as const, correct: false, shape: lowLevelRise, over: 3 }] }
    const r = speechScoreFor(hao, matchTexts('好', ['好']), pitchWrong)
    expect(r).toMatchObject({ wordScore: 100, toneScore: 100, score: 100, passed: true })
    // Owner, 2026-12: "Perfect!" only when every character is green; the tone tip makes 好 amber.
    expect(r.marks?.map((m) => m?.mark)).toEqual(['close'])
    expect(speechTier(r)).toBe('pass')
    expect(r.toneHints).toEqual([true])
    // The model voice settles it (the pitch moves like the model's): no tip, green, perfect.
    const settled = speechScoreFor(hao, matchTexts('好', ['好']), pitchWrong, { model: { syllables: [{ ...pitchWrong.syllables[0], heard: 3, correct: true, shape: lowLevelRise }] } })
    expect(settled.toneHints).toEqual([false])
    expect(settled.marks?.map((m) => m?.mark)).toEqual(['good'])
    expect(speechTier(settled)).toBe('perfect')
    // With the model voice's contour as well, the pitch agrees with it: right, and not even a hint.
    expect(toneCalls(hao, null, pitchWrong, { syllables: [{ ...pitchWrong.syllables[0], heard: 3, correct: true, shape: modelDip }] })).toEqual([{ verdict: 'right', hint: false }])
  })
  it('a true tone 2 where the recogniser wrote a tone-2 homophone (豪 háo) is flagged', () => {
    const rising = classifyTones([trueRise], hao, { shiftRange: 0 })
    const r = speechScoreFor(hao, matchTexts('好', ['豪']), rising)
    expect(r.toneScore).toBe(0)
    expect(r.passed).toBe(false)
    expect(r.toneHints).toEqual([false])
    expect(speechTier(r)).toBe('not-quite')
  })
})
