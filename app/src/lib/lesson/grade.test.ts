import { describe, expect, it } from 'vitest'
import { matchTexts } from '../speechMatch'
import { gradeStep, MATCH_MAX_MISTAKES, normalizeZh, SENTENCE_TONE_PASS, type SpeakResponse } from './grade'
import type { ExerciseStep } from './steps'

type Of<T extends ExerciseStep['type']> = Extract<ExerciseStep, { type: T }>
const base = { id: 'x', phase: 'dialogue' as const, attempt: 0 }
const t = (h: string, p = h) => ({ h, p })

describe('normalizeZh', () => {
  it('strips spaces and Chinese and ASCII punctuation, and unifies 台/臺', () => {
    expect(normalizeZh('你 好，嗎？！、。')).toBe('你好嗎')
    expect(normalizeZh('台灣, 臺灣.')).toBe('臺灣臺灣')
    expect(normalizeZh('「不管」…（都）')).toBe('不管都')
    expect(normalizeZh('')).toBe('')
  })
  it('agrees with speechMatch.ts normalization on its character set', () => {
    for (const [a, b] of [['台北', '臺北'], ['你，好。', '你好'], ['好 嗎？', '好嗎'], ['好!', '好']]) {
      expect(normalizeZh(a) === normalizeZh(b)).toBe(true)
      expect(matchTexts(b, [a]).pass).toBe(true)
    }
  })
})

describe('choice steps', () => {
  const vc: Of<'vocab-choice'> = { ...base, type: 'vocab-choice', wordId: 'w', mode: 'hanzi-meaning', options: ['a', 'b', 'c', 'd'], answer: 'b' }
  const tc: Of<'translate-choice'> = { ...base, type: 'translate-choice', lineId: 'l', hanzi: '好', pinyin: 'hǎo', options: ['x', 'y'], answer: 'y' }
  it('vocab-choice and translate-choice compare the option text exactly', () => {
    expect(gradeStep(vc, { picked: 'b' })).toEqual({ correct: true, expected: 'b' })
    expect(gradeStep(vc, { picked: 'B' })).toEqual({ correct: false, expected: 'b' })
    expect(gradeStep(tc, { picked: 'y' }).correct).toBe(true)
    expect(gradeStep(tc, { picked: 'x' }).correct).toBe(false)
  })
  it('a response of the wrong shape is wrong, not an exception', () => {
    expect(gradeStep(vc, { index: 1 }).correct).toBe(false)
    expect(gradeStep(vc, { placed: [] }).correct).toBe(false)
  })
  it('cloze compares with the blanked chunk', () => {
    const c: Of<'cloze'> = { ...base, type: 'cloze', segs: [t('我'), t('都'), t('。', '')], blank: 1, options: ['都', '才'], english: 'I all' }
    expect(gradeStep(c, { picked: '都' })).toEqual({ correct: true, expected: '都' })
    expect(gradeStep(c, { picked: '才' }).correct).toBe(false)
  })
  it('listen-pick and comprehension compare the index; expected follows ask', () => {
    const opts = [{ hanzi: '甲', pinyin: 'jiǎ', english: 'A' }, { hanzi: '乙', pinyin: 'yǐ', english: 'B' }, { hanzi: '丙', pinyin: 'bǐng', english: 'C' }]
    const lp: Of<'listen-pick'> = { ...base, type: 'listen-pick', lineId: 'l', ask: 'line', options: opts, answerIndex: 2 }
    expect(gradeStep(lp, { index: 2 })).toEqual({ correct: true, expected: '丙' })
    expect(gradeStep(lp, { index: 0 }).correct).toBe(false)
    expect(gradeStep({ ...lp, ask: 'translation' }, { index: 1 })).toEqual({ correct: false, expected: 'C' })
    const cp: Of<'comprehension'> = { ...base, type: 'comprehension', dialogueId: 'd', question: 'q', options: ['p', 'q'], answerIndex: 1 }
    expect(gradeStep(cp, { index: 1 })).toEqual({ correct: true, expected: 'q' })
    expect(gradeStep(cp, { index: 0 }).correct).toBe(false)
  })
})

describe('word-order', () => {
  const wo: Of<'word-order'> = {
    ...base, type: 'word-order', prompt: { english: 'Is it good?' },
    answer: [t('你'), t('好'), t('嗎')], bank: [t('你'), t('好'), t('嗎'), t('不')], accept: ['您好嗎'],
  }
  it('accepts the exact order', () => expect(gradeStep(wo, { placed: [t('你'), t('好'), t('嗎')] })).toEqual({ correct: true, expected: '你好嗎' }))
  it('ignores punctuation tiles when the answer has none (a question saved before punctuation was graded)', () => expect(gradeStep(wo, { placed: [t('你'), t('好'), { h: '，', p: '' }, t('嗎'), { h: '？', p: '' }] }).correct).toBe(true))
  describe('with punctuation in the answer', () => {
    const P = (h: string) => ({ h, p: '' })
    const wp: Of<'word-order'> = { ...wo, answer: [t('你'), t('好'), P('，'), t('嗎'), P('？')], bank: [t('你'), t('好'), P('，'), t('嗎'), P('？'), t('不')], accept: undefined }
    it('is right with every mark in place, and the expected answer shows the marks', () =>
      expect(gradeStep(wp, { placed: wp.answer })).toEqual({ correct: true, expected: '你好，嗎？' }))
    it('accepts the ASCII form of a mark', () => expect(gradeStep(wp, { placed: [t('你'), t('好'), P(','), t('嗎'), P('?')] }).correct).toBe(true))
    it('is wrong with a mark left out or misplaced, and says only the punctuation is wrong', () => {
      for (const placed of [[t('你'), t('好'), t('嗎'), P('？')], [t('你'), P('，'), t('好'), t('嗎'), P('？')], [t('你'), t('好'), t('嗎')]]) {
        expect(gradeStep(wp, { placed })).toEqual({ correct: false, expected: '你好，嗎？', punctOnly: true, almost: 'order' })
      }
    })
    it('a reordered answer with every tile is a near miss, not punctuation-only', () =>
      expect(gradeStep(wp, { placed: [t('好'), t('你'), P('，'), t('嗎'), P('？')] })).toEqual({ correct: false, expected: '你好，嗎？', nearMiss: true, almost: 'order' }))
  })
  it('accepts a listed alternative', () => expect(gradeStep(wo, { placed: [t('您'), t('好'), t('嗎')] }).correct).toBe(true))
  it('accepts tiles that join to the same text with different chunking', () => {
    const w2: Of<'word-order'> = { ...wo, answer: [t('夜市'), t('好')], accept: undefined }
    expect(gradeStep(w2, { placed: [t('夜'), t('市'), t('好')] }).correct).toBe(true)
  })
  it('same tiles in a wrong order is a near miss and wrong', () => {
    expect(gradeStep(wo, { placed: [t('好'), t('你'), t('嗎')] })).toEqual({ correct: false, expected: '你好嗎', nearMiss: true, almost: 'order' })
  })
  it('an extra tile or a missing tile is wrong and not a near miss', () => {
    expect(gradeStep(wo, { placed: [t('你'), t('好'), t('嗎'), t('不')] })).toEqual({ correct: false, expected: '你好嗎', almost: 'order' })
    expect(gradeStep(wo, { placed: [t('你'), t('好')] }).nearMiss).toBeUndefined()
  })
  it('nothing placed is wrong', () => expect(gradeStep(wo, { placed: [] })).toEqual({ correct: false, expected: '你好嗎' }))
  it('台 and 臺 are the same', () => {
    const w3: Of<'word-order'> = { ...wo, answer: [t('台灣')], accept: undefined }
    expect(gradeStep(w3, { placed: [t('臺灣')] }).correct).toBe(true)
  })
})

describe('almost: one more try for a nearly right answer', () => {
  const P = (h: string) => ({ h, p: '' })
  // 我 / 喜歡 / 喝 / 咖啡 / 。 with distractors 茶 and 不
  const ans = [t('我'), t('喜歡'), t('喝'), t('咖啡'), P('。')]
  const wo: Of<'word-order'> = {
    ...base, type: 'word-order', prompt: { english: 'I like to drink coffee.' },
    answer: ans, bank: [...ans, t('茶'), t('不')],
  }
  const g = (placed: { h: string }[], step: Of<'word-order'> = wo) => gradeStep(step, { placed })
  const almost = (placed: { h: string }[], step: Of<'word-order'> = wo) => g(placed, step).almost === 'order'

  it('a right answer is not almost', () => expect(g(ans)).toEqual({ correct: true, expected: '我喜歡喝咖啡。' }))
  it('one tile substituted', () => expect(almost([t('我'), t('喜歡'), t('喝'), t('茶'), P('。')])).toBe(true))
  it('one tile missing, or one extra', () => {
    expect(almost([t('我'), t('喝'), t('咖啡'), P('。')])).toBe(true)
    expect(almost([t('我'), t('不'), t('喜歡'), t('喝'), t('咖啡'), P('。')])).toBe(true)
  })
  it('two neighbouring tiles swapped', () => expect(almost([t('喜歡'), t('我'), t('喝'), t('咖啡'), P('。')])).toBe(true))
  it('one tile moved to another place', () => {
    expect(almost([t('喜歡'), t('喝'), t('咖啡'), t('我'), P('。')])).toBe(true)
    expect(almost([t('咖啡'), t('我'), t('喜歡'), t('喝'), P('。')])).toBe(true)
  })
  it('only the punctuation wrong is almost (and punctuation-only)', () => {
    expect(g([t('我'), t('喜歡'), t('喝'), t('咖啡')])).toMatchObject({ correct: false, punctOnly: true, almost: 'order' })
    expect(g([t('我'), t('喜歡'), P('。'), t('喝'), t('咖啡')])).toMatchObject({ correct: false, punctOnly: true, almost: 'order' })
  })
  it('two slips are not almost "order"', () => {
    expect(almost([t('我'), t('不'), t('喝'), t('茶'), P('。')])).toBe(false) // two substitutions
    expect(almost([t('喜歡'), t('我'), t('咖啡'), t('喝'), P('。')])).toBe(false) // two swaps
    expect(almost([t('我'), t('喝'), P('。')])).toBe(false) // two missing
    expect(almost([P('。'), t('咖啡'), t('喝'), t('喜歡'), t('我')])).toBe(false) // reversed
    expect(almost([t('我')])).toBe(false)
    expect(almost([])).toBe(false)
  })
  it('two slips with other words, or words missing, are not almost at all', () => {
    expect(g([t('我'), t('不'), t('喝'), t('茶'), P('。')]).almost).toBeUndefined()
    expect(g([t('我'), t('喝'), P('。')]).almost).toBeUndefined()
    expect(g([t('我'), t('喜歡'), t('喝')]).almost).toBeUndefined()
    expect(g([t('我')]).almost).toBeUndefined()
    expect(g([]).almost).toBeUndefined()
  })
  it('exactly the right words in a wrong order is almost "shuffled" (owner rule), however far apart', () => {
    expect(g([t('喜歡'), t('我'), t('咖啡'), t('喝'), P('。')])).toMatchObject({ correct: false, nearMiss: true, almost: 'shuffled' }) // two swaps
    expect(g([P('。'), t('咖啡'), t('喝'), t('喜歡'), t('我')])).toMatchObject({ correct: false, nearMiss: true, almost: 'shuffled' }) // reversed
    // A one-tile slip keeps the "one word is off" kind.
    expect(g([t('喜歡'), t('我'), t('喝'), t('咖啡'), P('。')])).toMatchObject({ nearMiss: true, almost: 'order' })
  })
  it('the reported case: 信用卡。這是我的刷卡。 for 刷卡。這是我的信用卡。 (two "。" tiles, far swap) is almost "shuffled"', () => {
    const card = [t('刷卡'), P('。'), t('這'), t('是'), t('我'), t('的'), t('信用卡'), P('。')]
    const step: Of<'word-order'> = {
      ...base, type: 'word-order', prompt: { english: 'By card. This is my credit card.' },
      answer: card, bank: [...card, t('裙子'), t('貴')],
    }
    const placed = [t('信用卡'), P('。'), t('這'), t('是'), t('我'), t('的'), t('刷卡'), P('。')]
    expect(gradeStep(step, { placed })).toEqual({ correct: false, expected: '刷卡。這是我的信用卡。', nearMiss: true, almost: 'shuffled' })
    // A distractor in place of a word is not the right words: no second chance by this rule.
    expect(gradeStep(step, { placed: [t('裙子'), P('。'), t('這'), t('是'), t('我'), t('的'), t('刷卡'), P('。')] }).almost).toBeUndefined()
  })
  it('a missing word plus a missing mark is two slips', () => expect(almost([t('我'), t('喜歡'), t('喝')])).toBe(false))
  it('a two-tile sentence is never almost by a slip', () => {
    const two: Of<'word-order'> = { ...wo, answer: [t('你'), t('好')], bank: [t('你'), t('好'), t('他')] }
    expect(almost([t('好'), t('你')], two)).toBe(false)
    expect(almost([t('你')], two)).toBe(false)
    expect(almost([t('他'), t('好')], two)).toBe(false)
  })
  it('compares tile texts, duplicates included', () => {
    const dup: Of<'word-order'> = { ...wo, answer: [t('我'), t('看'), t('看'), t('書'), P('。')], bank: [t('我'), t('看'), t('看'), t('書'), P('。'), t('你')] }
    expect(g([t('我'), t('看'), t('看'), t('書'), P('。')], dup).correct).toBe(true)
    expect(almost([t('我'), t('看'), t('書'), P('。')], dup)).toBe(true) // one 看 missing
    expect(almost([t('看'), t('我'), t('看'), t('書'), P('。')], dup)).toBe(true) // swap
    expect(almost([t('看'), t('看'), t('我'), t('書'), P('。')], dup)).toBe(true) // 我 moved
    expect(almost([t('我'), t('看'), t('看'), t('看'), t('書'), P('。')], dup)).toBe(true) // an extra 看
    expect(almost([t('書'), t('看'), t('看'), t('我'), P('。')], dup)).toBe(false) // 我 and 書 swapped far apart: not "order"...
    expect(g([t('書'), t('看'), t('看'), t('我'), P('。')], dup).almost).toBe('shuffled') // ...but the right words: "shuffled"
  })
  it('ignores punctuation when the answer has none (a run saved before punctuation was graded)', () => {
    const old: Of<'word-order'> = { ...wo, answer: [t('我'), t('喜歡'), t('喝'), t('咖啡')], bank: [t('我'), t('喜歡'), t('喝'), t('咖啡'), t('茶')] }
    expect(almost([t('我'), P('，'), t('喜歡'), t('咖啡'), t('喝')], old)).toBe(true)
    expect(almost([t('喜歡'), t('我')], old)).toBe(false)
  })
  it('is checked against an accept alternative too (cut into the bank tiles)', () => {
    const alt: Of<'word-order'> = {
      ...wo, answer: [t('我'), t('很'), t('喜歡'), t('他'), P('。')], bank: [t('我'), t('很'), t('喜歡'), t('他'), P('。'), t('她'), t('不')],
      accept: ['他很喜歡我。'],
    }
    expect(g([t('他'), t('很'), t('喜歡'), t('我'), P('。')], alt).correct).toBe(true)
    // one tile off the alternative, three off the answer
    expect(almost([t('他'), t('很'), t('喜歡'), t('她'), P('。')], alt)).toBe(true)
    expect(almost([t('他'), t('不'), t('喜歡'), t('她'), P('。')], alt)).toBe(false)
  })
  it('the pinyin line: every sound right and one or two tones off is almost "tones"; a wrong sound or three tones is not', () => {
    const vc: Of<'vocab-choice'> = { ...base, type: 'vocab-choice', wordId: 'w', mode: 'hanzi-pinyin', pick: 'tiles', options: ['zhong', 'guo', 'ren', 'ba'], answer: 'zhōngguórén' }
    const b = (tones: number[], sounds = ['zhong', 'guo', 'ren']) => gradeStep(vc, { built: sounds.map((s, i) => ({ s, tone: tones[i] })) })
    expect(b([1, 2, 2])).toEqual({ correct: true, expected: 'zhōngguórén', pinyinSlots: ['right', 'right', 'right'] })
    expect(b([1, 2, 3])).toMatchObject({ correct: false, almost: 'tones', pinyinFault: 'tone' })
    expect(b([4, 2, 3])).toMatchObject({ correct: false, almost: 'tones' })
    expect(b([4, 1, 3]).almost).toBeUndefined()
    expect(b([1, 2, 2], ['zhong', 'ba', 'ren']).almost).toBeUndefined()
    expect(b([1, 2, 3], ['zhong', 'ba', 'ren']).almost).toBeUndefined()
  })
  it('other step types are never almost', () => {
    const vc: Of<'vocab-choice'> = { ...base, type: 'vocab-choice', wordId: 'w', mode: 'hanzi-pinyin', options: ['mā', 'má', 'mǎ', 'mà'], answer: 'mā' }
    expect(gradeStep(vc, { picked: 'má' }).almost).toBeUndefined()
  })
})

describe('match-pairs', () => {
  const mp: Of<'match-pairs'> = { ...base, type: 'match-pairs', rightKind: 'english', pairs: [{ id: 'a', left: '好', right: 'good' }, { id: 'b', left: '大', right: 'big' }, { id: 'c', left: '小', right: 'small' }] }
  it('passes with up to the allowed number of wrong pairings once all are matched', () => {
    expect(MATCH_MAX_MISTAKES).toBe(2)
    expect(gradeStep(mp, { mistakes: 0, matched: 3 }).correct).toBe(true)
    expect(gradeStep(mp, { mistakes: 2, matched: 3 })).toMatchObject({ correct: true, mistakes: 2 })
  })
  it('fails with 3 mistakes or when pairs are left unmatched', () => {
    expect(gradeStep(mp, { mistakes: 3, matched: 3 }).correct).toBe(false)
    expect(gradeStep(mp, { mistakes: 0, matched: 2 }).correct).toBe(false)
  })
  it('lists the pairs as the expected answer', () => expect(gradeStep(mp, { mistakes: 0, matched: 3 }).expected).toBe('好 = good; 大 = big; 小 = small'))
})

describe('speak-line', () => {
  const sp: Of<'speak-line'> = { ...base, phase: 'speak', type: 'speak-line', lineId: 'l', hanzi: '你好嗎', pinyin: 'nǐ hǎo ma', english: 'How are you?' }
  const r = (o: Partial<SpeakResponse>): SpeakResponse => ({ tonesRight: 0, tonesChecked: 0, attempts: 1, usedHint: false, ...o })
  it('passes at or above the 0.6 tone ratio and fails below', () => {
    expect(SENTENCE_TONE_PASS).toBe(0.6)
    expect(gradeStep(sp, r({ tonesRight: 3, tonesChecked: 5 })).correct).toBe(true)
    expect(gradeStep(sp, r({ tonesRight: 5, tonesChecked: 5 })).correct).toBe(true)
    expect(gradeStep(sp, r({ tonesRight: 5, tonesChecked: 9 })).correct).toBe(false)
    expect(gradeStep(sp, r({ tonesRight: 0, tonesChecked: 3 })).correct).toBe(false)
    expect(gradeStep(sp, r({ tonesRight: 2, tonesChecked: 3 })).correct).toBe(true)
  })
  it('a hint or a second try does not fail a passing ratio', () => {
    expect(gradeStep(sp, r({ tonesRight: 3, tonesChecked: 3, usedHint: true, attempts: 3 })).correct).toBe(true)
  })
  it('speech recognition hearing another sentence fails even with good tones', () => {
    expect(gradeStep(sp, r({ tonesRight: 3, tonesChecked: 3, recognized: false })).correct).toBe(false)
  })
  it('nothing measured: asks for a self-report, then uses it', () => {
    expect(gradeStep(sp, r({}))).toEqual({ correct: false, expected: '你好嗎', needsSelfReport: true })
    expect(gradeStep(sp, r({ selfReport: true }))).toEqual({ correct: true, expected: '你好嗎' })
    expect(gradeStep(sp, r({ selfReport: false })).correct).toBe(false)
  })
  it('recognition alone, with no tones to check, decides', () => {
    expect(gradeStep(sp, r({ recognized: true })).correct).toBe(true)
  })
  describe('with a character check', () => {
    const chars = (pass: boolean) => ({ pass, accuracy: pass ? 1 : 0.3, total: 3, heard: pass ? 3 : 1, soundAlike: 0 })
    const table: [boolean, number, number, boolean][] = [
      // words pass, tones right, tones checked, correct
      [true, 3, 3, true],
      [true, 2, 3, true],     // 0.67 >= 0.6
      [true, 1, 3, false],    // right words, poor tones
      [false, 3, 3, false],   // good tones, words missed
      [false, 0, 3, false],   // neither
      [true, 0, 0, true],     // words only (neutral tones)
      [false, 0, 0, false],
    ]
    it.each(table)('words %s, tones %i/%i -> %s', (pass, right, checked, correct) => {
      expect(gradeStep(sp, r({ chars: chars(pass), recognized: pass, tonesRight: right, tonesChecked: checked })).correct).toBe(correct)
    })
    it('the character result decides over the old recognized flag', () => {
      expect(gradeStep(sp, r({ chars: chars(true), recognized: false, tonesRight: 3, tonesChecked: 3 })).correct).toBe(true)
    })
  })
  describe('with a speech score (words 60% + tones 40%)', () => {
    it('a score at or above 70 is correct, with the score kept', () => {
      expect(gradeStep(sp, r({ score: 70 }))).toEqual({ correct: true, expected: '你好嗎', score: 70 })
      expect(gradeStep(sp, r({ score: 100 })).correct).toBe(true)
    })
    it('40-69 is not correct but earns partial credit', () => {
      expect(gradeStep(sp, r({ score: 69 }))).toEqual({ correct: false, expected: '你好嗎', score: 69, partial: true })
      expect(gradeStep(sp, r({ score: 40 })).partial).toBe(true)
    })
    it('below 40 is not correct and has no partial credit', () => {
      expect(gradeStep(sp, r({ score: 39 }))).toEqual({ correct: false, expected: '你好嗎', score: 39 })
      expect(gradeStep(sp, r({ score: 0 })).partial).toBeUndefined()
    })
    it('the score decides over the old fields and never asks for a self-report', () => {
      const v = gradeStep(sp, r({ score: 60, tonesRight: 3, tonesChecked: 3, recognized: true }))
      expect(v.correct).toBe(false)
      expect(v.needsSelfReport).toBeUndefined()
    })
    it('a right-words / wrong-tones line (60) is partial, not a hard fail', () => {
      expect(gradeStep(sp, r({ score: 60 }))).toMatchObject({ correct: false, partial: true })
    })
  })
  it('a wrong-shaped response asks for a self-report', () => {
    expect(gradeStep(sp, { picked: 'x' }).needsSelfReport).toBe(true)
  })
})
