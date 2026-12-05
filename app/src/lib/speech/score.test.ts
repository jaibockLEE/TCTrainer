import { describe, expect, it } from 'vitest'
import {
  BAND_CLOSE, BAND_GREAT, CLOSE_TONE_CREDIT, LOW_CONFIDENCE, PARTIAL_MIN, PARTIAL_WORD_CREDIT, PASS_SCORE, RATING_HARD_FROM, TONE_WEIGHT, WORD_WEIGHT,
  bandFor, capRating, computeSpeechScore, countsForMastery, foldSyllable, isPartial, ratingFor, scoreAnnouncement, scoreCoach, scoreHeadline, scoreParts,
  speechTier, splitSyllable, toneless, TONE_FLOOR, wordCredit, WORDS_PASS_RATIO, xpForScore, type SyllableInput, type ToneVerdict,
} from './score'

const syl = (target: string, heard?: string | null, toneVerdict?: ToneVerdict, extra: Partial<SyllableInput> = {}): SyllableInput => ({ target, heard, toneVerdict, ...extra })
/** n syllables, tones only: k right and the rest wrong, so the score is the share right. */
const tonesOnly = (n: number, k: number) => computeSpeechScore({ syllables: Array.from({ length: n }, (_, i) => syl('ma', undefined, i < k ? 'right' : 'wrong')) })

describe('constants', () => {
  it('weights sum to 1 and match the owner request', () => {
    expect(WORD_WEIGHT).toBe(0.6)
    expect(TONE_WEIGHT).toBe(0.4)
    expect(WORD_WEIGHT + TONE_WEIGHT).toBeCloseTo(1, 10)
    expect(PASS_SCORE).toBe(70)
    expect(PARTIAL_MIN).toBe(40)
    expect([PARTIAL_WORD_CREDIT, CLOSE_TONE_CREDIT]).toEqual([0.5, 0.5])
    expect([BAND_CLOSE, BAND_GREAT, RATING_HARD_FROM]).toEqual([50, 90, 50])
  })
})

describe('sound folding', () => {
  it('strips tone marks and digits', () => {
    expect(toneless('Nǐ')).toBe('ni')
    expect(toneless('lǜ')).toBe('lü')
    expect(toneless('ma1')).toBe('ma')
  })
  it('splits initial and final', () => {
    expect(splitSyllable('zhong')).toEqual({ initial: 'zh', final: 'ong' })
    expect(splitSyllable('an')).toEqual({ initial: '', final: 'an' })
    expect(splitSyllable('yin')).toEqual({ initial: '', final: 'in' })
    expect(splitSyllable('ying')).toEqual({ initial: '', final: 'ing' })
    expect(splitSyllable('wo')).toEqual({ initial: '', final: 'uo' })
    expect(splitSyllable('yue')).toEqual({ initial: '', final: 'üe' })
  })
  it.each([
    ['shi', 'si'], ['zhong', 'zong'], ['chi', 'ci'], ['zhi', 'zi'], ['jing', 'jin'], ['feng', 'fen'], ['li', 'ni'], ['ri', 'li'], ['ni', 'ri'],
    ['ying', 'yin'], ['sheng', 'sen'], ['xīng', 'xin'],
  ])('%s and %s are the same sound', (a, b) => {
    expect(foldSyllable(a)).toEqual(foldSyllable(b))
    expect(wordCredit({ target: a, heard: b })).toEqual({ credit: 1, match: 'match' })
    expect(wordCredit({ target: b, heard: a })).toEqual({ credit: 1, match: 'match' })
  })
  it('does not fold anything else', () => {
    for (const [a, b] of [['ba', 'pa'], ['gan', 'gang'], ['ban', 'bang'], ['hao', 'hou'], ['ka', 'ga'], ['lu', 'lü'], ['ji', 'qi']]) {
      expect(wordCredit({ target: a, heard: b })!.credit).toBeLessThan(1)
    }
  })
})

describe('word credit', () => {
  it('is unchecked for undefined, a miss for null or empty', () => {
    expect(wordCredit({ target: 'ma' })).toBeNull()
    expect(wordCredit({ target: 'ma', heard: null })).toEqual({ credit: 0, match: 'miss' })
    expect(wordCredit({ target: 'ma', heard: '' })).toEqual({ credit: 0, match: 'miss' })
  })
  it('ignores tone: the same syllable in another tone is a full match', () => {
    expect(wordCredit({ target: 'mā', heard: 'mà' })).toEqual({ credit: 1, match: 'match' })
  })
  it('gives half when only the final matches', () => {
    expect(wordCredit({ target: 'ma', heard: 'ba' })).toEqual({ credit: 0.5, match: 'final' })
    expect(wordCredit({ target: 'tang', heard: 'dang' })).toEqual({ credit: 0.5, match: 'final' })
  })
  it('gives 0 when neither initial nor final match, half for a flagged near-homophone', () => {
    expect(wordCredit({ target: 'ma', heard: 'ni' })).toEqual({ credit: 0, match: 'miss' })
    expect(wordCredit({ target: 'ma', heard: 'ni', nearHomophone: true })).toEqual({ credit: 0.5, match: 'close' })
  })
  it('a low engine confidence lowers a full match to half', () => {
    expect(wordCredit({ target: 'ma', heard: 'ma', wordConfidence: LOW_CONFIDENCE - 0.01 })).toEqual({ credit: 0.5, match: 'close' })
    expect(wordCredit({ target: 'ma', heard: 'ma', wordConfidence: LOW_CONFIDENCE })).toEqual({ credit: 1, match: 'match' })
    expect(wordCredit({ target: 'ma', heard: 'ma', wordConfidence: null })).toEqual({ credit: 1, match: 'match' })
    expect(wordCredit({ target: 'ma', heard: 'ba', wordConfidence: 0.99 })!.credit).toBe(0.5)
  })
})

describe('computeSpeechScore: combinations', () => {
  const four = (tones: ToneVerdict[], heard: (string | null)[] = ['ni', 'hao', 'ma', 'a']) =>
    computeSpeechScore({ syllables: ['ni', 'hao', 'ma', 'a'].map((t, i) => syl(t, heard[i], tones[i])) })

  it('perfect words and tones: 100, pass, great', () => {
    const r = four(['right', 'right', 'right', 'right'])
    expect(r).toMatchObject({ score: 100, wordScore: 100, toneScore: 100, used: 'both', passed: true, band: 'great' })
  })
  it('one tone wrong of four: 90 (60 + 30)', () => {
    const r = four(['right', 'right', 'right', 'wrong'])
    expect(r).toMatchObject({ score: 90, wordScore: 100, toneScore: 75, passed: true, band: 'great' })
  })
  it('two tones wrong of four: 80', () => {
    expect(four(['right', 'right', 'wrong', 'wrong'])).toMatchObject({ score: 80, toneScore: 50, passed: true, band: 'good' })
  })
  it('three tones wrong of four: 70, still a pass at the boundary', () => {
    expect(four(['right', 'wrong', 'wrong', 'wrong'])).toMatchObject({ score: 70, toneScore: 25, passed: true, band: 'good' })
  })
  it('all tones wrong, words right: 60, partial credit rather than a hard fail', () => {
    const r = four(['wrong', 'wrong', 'wrong', 'wrong'])
    expect(r).toMatchObject({ score: 60, wordScore: 100, toneScore: 0, passed: false, band: 'close' })
    expect(isPartial(r.score)).toBe(true)
  })
  it('all tones close, words right: 80', () => {
    expect(four(['close', 'close', 'close', 'close'])).toMatchObject({ score: 80, toneScore: 50, passed: true })
  })
  it('word wrong, tone right: 40 (words 0, tones 100)', () => {
    const r = four(['right', 'right', 'right', 'right'], [null, null, null, null])
    expect(r).toMatchObject({ score: 40, wordScore: 0, toneScore: 100, passed: false, band: 'keep-trying' })
    expect(isPartial(r.score)).toBe(true)
  })
  it('one word missed of four, tones right: 85', () => {
    expect(four(['right', 'right', 'right', 'right'], ['ni', 'hao', 'ma', null])).toMatchObject({ score: 85, wordScore: 75, toneScore: 100, passed: true })
  })
  it('two words missed of four, tones right: 70 exactly', () => {
    expect(four(['right', 'right', 'right', 'right'], ['ni', 'hao', null, null])).toMatchObject({ score: 70, wordScore: 50, passed: true })
  })
  it('everything wrong: 0', () => {
    expect(four(['wrong', 'wrong', 'wrong', 'wrong'], [null, null, null, null])).toMatchObject({ score: 0, band: 'keep-trying', passed: false })
  })
  it('weights apply to unrounded parts: words 76, tones 68 give round(0.6 x 76 + 0.4 x 68)', () => {
    // 25 syllables: 17 full matches, 4 final-only (half), 4 misses = 19/25 = 76; tones 17 right of 25 = 68.
    const syllables: SyllableInput[] = Array.from({ length: 25 }, (_, i) => syl('ma', i < 17 ? 'ma' : i < 21 ? 'ba' : null, i < 17 ? 'right' : 'wrong'))
    const r = computeSpeechScore({ syllables })
    expect(r.wordScore).toBe(76)
    expect(r.toneScore).toBe(68)
    expect(r.score).toBe(73)
  })
  it('merger cases count as right words: shi/si, zhong/zong, jing/jin, feng/fen, li/ni', () => {
    for (const [a, b] of [['shì', 'si'], ['zhōng', 'zong'], ['jìng', 'jin'], ['fēng', 'fen'], ['lì', 'ni']]) {
      const r = computeSpeechScore({ syllables: [syl(a, b, 'right')] })
      expect(r).toMatchObject({ score: 100, wordScore: 100 })
    }
  })
  it('a near miss that is not a merger loses word credit', () => {
    expect(computeSpeechScore({ syllables: [syl('ba', 'pa', 'right')] })).toMatchObject({ wordScore: 50, score: 70 })
    expect(computeSpeechScore({ syllables: [syl('ban', 'bang', 'right')] })).toMatchObject({ wordScore: 0, score: 40 })
  })
})

describe('computeSpeechScore: renormalisation and unchecked', () => {
  it('words only (tones unchecked): score is the words score', () => {
    const r = computeSpeechScore({ syllables: [syl('ni', 'ni'), syl('hao', null)] })
    expect(r).toMatchObject({ used: 'words', score: 50, wordScore: 50, toneScore: null })
    expect(r.explanation).toMatch(/Only the words/)
  })
  it('tones only (word check off): score is the tones score', () => {
    const r = computeSpeechScore({ syllables: [syl('ni', undefined, 'right'), syl('hao', undefined, 'close')] })
    expect(r).toMatchObject({ used: 'tones', score: 75, wordScore: null, toneScore: 75, passed: true })
    expect(r.explanation).toMatch(/Only the tones/)
  })
  it("explicit 'unchecked' tones are excluded like missing ones", () => {
    const r = computeSpeechScore({ syllables: [syl('ni', 'ni', 'unchecked'), syl('ma', 'ma', 'right')] })
    expect(r).toMatchObject({ used: 'both', toneScore: 100, wordScore: 100, score: 100 })
    expect(r.perSyllable[0].tone).toBeNull()
    expect(r.perSyllable[0].toneVerdict).toBe('unchecked')
  })
  it('a neutral-tone syllable (unchecked) does not drag the tone part', () => {
    expect(computeSpeechScore({ syllables: [syl('ma', 'ma', 'right'), syl('ma', 'ma', 'unchecked')] }).toneScore).toBe(100)
  })
  it('syllables where words were not checked are excluded from the word part', () => {
    const r = computeSpeechScore({ syllables: [syl('ni', 'ni', 'right'), syl('ma', undefined, 'right')] })
    expect(r.wordScore).toBe(100)
    expect(r.perSyllable[1].word).toBeNull()
  })
  it('nothing checked: used none, no score, not passed', () => {
    const r = computeSpeechScore({ syllables: [syl('ni'), syl('hao', undefined, 'unchecked')] })
    expect(r).toMatchObject({ used: 'none', score: 0, wordScore: null, toneScore: null, passed: false, band: 'keep-trying' })
    expect(computeSpeechScore({ syllables: [] }).used).toBe('none')
  })
  it('custom weights are renormalised, passScore overrides the default', () => {
    const syllables = [syl('ni', 'ni', 'wrong')]
    expect(computeSpeechScore({ syllables, weights: { word: 1, tone: 1 } }).score).toBe(50)
    expect(computeSpeechScore({ syllables, weights: { word: 3, tone: 1 } }).score).toBe(75)
    expect(computeSpeechScore({ syllables, weights: { word: 0, tone: 0 } }).score).toBe(50)
    expect(computeSpeechScore({ syllables }).passed).toBe(false)
    expect(computeSpeechScore({ syllables, passScore: 60 }).passed).toBe(true)
  })
  it('the score is always an integer 0-100', () => {
    const r = computeSpeechScore({ syllables: [syl('a', 'a', 'right'), syl('a', 'a', 'wrong'), syl('a', 'a', 'wrong')] })
    expect(r.toneScore).toBe(33)
    expect(r.score).toBe(73) // 0.6 x 100 + 0.4 x 33.33 = 73.33
    for (const n of [3, 7, 9, 13]) for (let k = 0; k <= n; k++) {
      const s = tonesOnly(n, k).score
      expect(Number.isInteger(s) && s >= 0 && s <= 100).toBe(true)
    }
  })
  it('rounds half up', () => {
    // tones 1 right of 8 = 12.5 -> 13
    expect(tonesOnly(8, 1).score).toBe(13)
  })
  it('keeps one perSyllable entry per input, in order', () => {
    const r = computeSpeechScore({ syllables: [syl('ni', 'ni', 'right'), syl('hao', 'xiao', 'wrong')] })
    expect(r.perSyllable.map((s) => [s.target, s.word, s.wordMatch, s.tone])).toEqual([['ni', 1, 'match', 1], ['hao', 0, 'miss', 0]])
  })
})

describe('boundaries 49/50/69/70/89/90', () => {
  it('the calculator reaches each score exactly (100 tone-checked syllables)', () => {
    for (const k of [39, 40, 49, 50, 69, 70, 89, 90]) expect(tonesOnly(100, k).score).toBe(k)
  })
  it.each([
    [39, 'keep-trying', 'again', false, false, false],
    [40, 'keep-trying', 'again', false, true, false],
    [49, 'keep-trying', 'again', false, true, false],
    [50, 'close', 'hard', false, true, false],
    [69, 'close', 'hard', false, true, false],
    [70, 'good', 'good', true, false, true],
    [89, 'good', 'good', true, false, true],
    [90, 'great', 'good', true, false, true],
  ] as const)('score %i -> band %s, rating %s, passed %s, partial %s, mastery %s', (k, band, rating, passed, partial, mastery) => {
    const r = tonesOnly(100, k)
    expect(r.band).toBe(band)
    expect(bandFor(k)).toBe(band)
    expect(r.passed).toBe(passed)
    expect(ratingFor(k)).toBe(rating)
    expect(isPartial(k)).toBe(partial)
    expect(countsForMastery(k)).toBe(mastery)
  })
})

describe('mappings', () => {
  it('rating: Again < 50, Hard 50-69, Good >= 70, never more', () => {
    expect([0, 49].map((s) => ratingFor(s))).toEqual(['again', 'again'])
    expect([50, 69].map((s) => ratingFor(s))).toEqual(['hard', 'hard'])
    expect([70, 100].map((s) => ratingFor(s))).toEqual(['good', 'good'])
  })
  it('the existing cap lowers Good to Hard for a hint or a second try, and never raises', () => {
    expect(capRating('good', { usedHint: true })).toBe('hard')
    expect(capRating('good', { attempts: 2 })).toBe('hard')
    expect(capRating('good', { attempts: 1 })).toBe('good')
    expect(capRating('hard', { usedHint: true })).toBe('hard')
    expect(capRating('again', { attempts: 5 })).toBe('again')
  })
  it('XP: full at a pass, proportional from 40, none below', () => {
    expect(xpForScore(100, 15)).toBe(15)
    expect(xpForScore(70, 15)).toBe(15)
    expect(xpForScore(69, 15)).toBe(10)
    expect(xpForScore(60, 15)).toBe(9)
    expect(xpForScore(40, 15)).toBe(6)
    expect(xpForScore(39, 15)).toBe(0)
    expect(xpForScore(0, 15)).toBe(0)
    expect(xpForScore(65, 0)).toBe(0)
  })
  it('XP never exceeds the full award and rises with the score', () => {
    let last = 0
    for (let s = 40; s <= 100; s++) { const x = xpForScore(s, 15); expect(x).toBeGreaterThanOrEqual(last); expect(x).toBeLessThanOrEqual(15); last = x }
  })
  it('mastery: only a pass counts', () => {
    expect(countsForMastery(69)).toBe(false)
    expect(countsForMastery(70)).toBe(true)
  })
})

describe('words for the screens', () => {
  const r = (score: number, wordScore: number | null, toneScore: number | null) => ({
    score, wordScore, toneScore, passed: score >= 70, used: wordScore !== null && toneScore !== null ? 'both' as const : wordScore !== null ? 'words' as const : 'tones' as const,
  })
  it('headline', () => {
    expect(scoreHeadline(r(78, 85, 68))).toBe('Score 78 · Pass')
    expect(scoreHeadline(r(62, 85, 20))).toBe('Score 62 · Almost there')
    expect(scoreHeadline(r(35, 20, 60))).toBe('Score 35 · Keep practising')
  })
  it('parts only list what was checked', () => {
    expect(scoreParts(r(78, 85, 68))).toBe('Words 85 · Tones 68')
    expect(scoreParts(r(85, 85, null))).toBe('Words 85')
    expect(scoreParts(r(68, null, 68))).toBe('Tones 68')
  })
  it('announcement spells it out with no middle dot', () => {
    expect(scoreAnnouncement(r(78, 85, 68))).toBe('Score 78 out of 100. Pass. Words 85. Tones 68.')
    expect(scoreAnnouncement(r(62, 85, 20))).toContain('Almost there.')
    expect(scoreAnnouncement({ ...r(0, null, null), used: 'none' })).toBe('')
  })
  it('coaching is calm and never blames', () => {
    for (const x of [r(78, 85, 68), r(62, 100, 0), r(40, 0, 100), r(30, 20, 30), r(100, 100, 100), r(55, 55, null), r(55, null, 55)]) {
      const c = scoreCoach(x)
      expect(c.length).toBeGreaterThan(0)
      expect(c).not.toMatch(/fail|wrong|bad|poor|incorrect/i)
    }
    expect(scoreCoach(r(62, 100, 0))).toMatch(/words came through/)
    expect(scoreCoach(r(40, 0, 100))).toMatch(/tones sound good/)
  })
})

describe('forgiving pass and tiers (perfect / pass / not quite)', () => {
  const syls = (heard: (string | null)[], tones: ToneVerdict[]) => computeSpeechScore({ syllables: heard.map((h, i) => syl('ma', h, tones[i])) })
  it('constants: words 70%, tones floor 40%', () => {
    expect([WORDS_PASS_RATIO, TONE_FLOOR]).toEqual([0.7, 0.4])
  })
  it('before 65 (words 75 + tones 50), now a pass lifted to exactly the pass mark', () => {
    const r = syls(['ma', 'ma', 'ma', null], ['right', 'right', 'wrong', 'wrong'])
    expect(r).toMatchObject({ score: PASS_SCORE, wordScore: 75, toneScore: 50, passed: true, forgiven: true, band: 'good' })
    expect(speechTier(r)).toBe('pass')
    expect(r.explanation).toMatch(/words came through/)
  })
  it('words 100 with tones at the floor (40%) pass; below the floor (all wrong) stays not quite', () => {
    const atFloor = syls(['ma', 'ma', 'ma', 'ma', 'ma'], ['right', 'right', 'wrong', 'wrong', 'wrong'])
    expect(atFloor).toMatchObject({ toneScore: 40, passed: true })
    const none = syls(['ma', 'ma', 'ma', 'ma'], ['wrong', 'wrong', 'wrong', 'wrong'])
    expect(none).toMatchObject({ score: 60, passed: false })
    expect(none.forgiven).toBeUndefined()
    expect(speechTier(none)).toBe('not-quite')
  })
  it('words under 70% never pass by the rule (tones alone do not carry missed words)', () => {
    const r = syls(['ma', 'ma', null, null], ['right', 'right', 'close', 'close'])
    expect(r.wordScore).toBe(50)
    expect(r.forgiven).toBeUndefined()
  })
  it('a 1-2 syllable word needs all of its words for the rule', () => {
    expect(syls(['ma', null], ['right', 'right']).forgiven).toBeUndefined()
    expect(syls(['ma', 'ma'], ['right', 'wrong'])).toMatchObject({ score: 80, passed: true })
  })
  it('only words or only tones checked: no lift (the score already is that part)', () => {
    expect(computeSpeechScore({ syllables: [syl('ma', 'ma'), syl('ma', 'ma'), syl('ma', null)] })).toMatchObject({ used: 'words', score: 67, passed: false })
  })
  it('perfect: a pass of 90+ with every word heard; a high score with a missed word is a pass', () => {
    expect(speechTier(syls(['ma', 'ma', 'ma', 'ma'], ['right', 'right', 'right', 'wrong']))).toBe('perfect') // 90
    expect(speechTier(syls(['ma', 'ma', 'ma', 'ma'], ['right', 'right', 'wrong', 'wrong']))).toBe('pass') // 80
    expect(speechTier(syls(['ma', 'ma', 'ma', 'ma', 'ma', 'ma', 'ma', 'ma', 'ma', null], Array(10).fill('right')))).toBe('pass') // 94, a word missed
    expect(speechTier(tonesOnly(10, 9))).toBe('perfect')
    expect(speechTier(computeSpeechScore({ syllables: [] }))).toBe('not-quite')
  })
})
