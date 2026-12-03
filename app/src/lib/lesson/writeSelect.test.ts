import { describe, expect, it } from 'vitest'
import type { Word } from '../vocab'
import { applyAttempt, emptyProfile, type WritingProfile } from '../writing'
import { selectWriteChars, writeChars, writeRepsFor, WRITE_CHARS_MAX_PER_RUN, WRITE_CHARS_PER_RUN, WRITE_REPS_LONG, type WriteCandidates } from './writeSelect'
import { WRITE_REPS } from './writeScore'

const word = (id: string, hanzi: string): Word => ({ id, book: 1, lesson: 1, order: 0, hanzi, pinyin: '', english: id })
const items = (specs: [string, string, boolean?][]) => specs.map(([id, hanzi, isNew]) => ({ word: word(id, hanzi), isNew: !!isNew }))
const strokes = (s: string) => new Set([...s])
const cands = (chars: string, profiles: Record<string, WritingProfile> = {}, extra: Partial<WriteCandidates> = {}): WriteCandidates => ({
  profiles: new Map(Object.entries(profiles)), strokeChars: strokes(chars), ...extra,
})
/** n reliable guided reps on `day` (2-stroke character: 3 needed). */
const prof = (n: number, day = '2026-10-01', bad = 0): WritingProfile => {
  let p: WritingProfile | undefined
  for (let i = 0; i < n; i++) p = applyAttempt(p, { mode: 'guided', mistakes: 0, day, strokes: 2 }).profile
  for (let i = 0; i < bad; i++) p = applyAttempt(p, { mode: 'guided', mistakes: 5, day, strokes: 2 }).profile
  return p ?? emptyProfile(2)
}
const chars = (xs: { chars: string[] }[]) => xs.flatMap((x) => x.chars).join('')

describe('selectWriteChars', () => {
  it('takes at most WRITE_CHARS_PER_RUN characters, in lesson order, and the budget can be overridden', () => {
    const it6 = items([['a', '一'], ['b', '二'], ['c', '三'], ['d', '四'], ['e', '五'], ['f', '六']])
    const c = cands('一二三四五六')
    expect(WRITE_CHARS_PER_RUN).toBe(4)
    expect(chars(selectWriteChars(it6, c))).toBe('一二三四')
    expect(chars(selectWriteChars(it6, { ...c, perRun: 2 }))).toBe('一二')
    expect(selectWriteChars(it6, { ...c, perRun: 0 })).toEqual([])
    expect(selectWriteChars(it6, { ...c, enabled: false })).toEqual([])
  })

  it('puts characters of newly introduced words first', () => {
    const list = items([['a', '一'], ['b', '二'], ['c', '三'], ['d', '四', true], ['e', '五', true]])
    expect(chars(selectWriteChars(list, cands('一二三四五'), 2))).toBe('四五')
  })

  it('then prefers the least guided progress, then the most missed, then the least recently written', () => {
    const list = items([['a', '一'], ['b', '二'], ['c', '三'], ['d', '四']])
    const c = cands('一二三四', { 一: prof(3), 二: prof(1), 三: prof(0) /* none */ })
    // 一 is done (3/3), 二 has 1/3, 三 and 四 have no profile (0): the two untouched ones come first.
    expect(chars(selectWriteChars(list, c, 2))).toBe('三四')
    const missed = cands('一二三', { 一: prof(1, '2026-10-01', 0), 二: prof(1, '2026-10-01', 1) })
    // Same progress (1 of 3 reliable); 二 also has a missed attempt, which breaks the tie.
    const l2 = items([['a', '一'], ['b', '二']])
    expect(chars(selectWriteChars(l2, missed, 1))).toBe('二')
    const old = cands('一二', { 一: prof(1, '2026-10-05'), 二: prof(1, '2026-10-02') })
    expect(chars(selectWriteChars(l2, old, 1))).toBe('二')
  })

  it('a character shared by two words is written in each picked word (owner: the whole word, every time)', () => {
    const list = items([['a', '一二'], ['b', '二三']])
    expect(selectWriteChars(list, cands('一二三'))).toEqual([{ wordId: 'a', chars: ['一', '二'] }, { wordId: 'b', chars: ['二', '三'] }])
  })

  it('結婚了 after 畢業了 in the same run is written 結, 婚, 了 (the trigger case)', () => {
    const list = items([['b1-3-a', '畢業了', true], ['b1-3-b', '結婚了', true]])
    expect(selectWriteChars(list, cands('畢業了結婚'))).toEqual([
      { wordId: 'b1-3-a', chars: ['畢', '業', '了'] }, { wordId: 'b1-3-b', chars: ['結', '婚', '了'] },
    ])
  })

  it('a repeated character is written at each of its positions (謝謝 = 謝 then 謝), and both count', () => {
    expect(writeChars(word('x', '謝謝'))).toEqual(['謝', '謝'])
    expect(selectWriteChars(items([['x', '謝謝', true]]), cands('謝'))).toEqual([{ wordId: 'x', chars: ['謝', '謝'] }])
    // 謝謝 (2) + 看看 (2) uses the budget of 4: a third word is not added.
    const list = items([['x', '謝謝', true], ['y', '看看', true], ['z', '一', true]])
    expect(selectWriteChars(list, cands('謝看一')).map((s) => s.wordId)).toEqual(['x', 'y'])
  })

  it('a character already covered does not pull in a second word, but a word picked for another character keeps it', () => {
    // 一 is the weakest and is covered by a; b (一三) is not pulled in by 一 again, only by 三 when it ranks.
    const list = items([['a', '一二', true], ['b', '一三'], ['c', '四']])
    const c = cands('一二三四', { 三: prof(2), 四: prof(1) })
    expect(selectWriteChars(list, c, 3)).toEqual([{ wordId: 'a', chars: ['一', '二'] }, { wordId: 'c', chars: ['四'] }])
  })

  it('writes a word of up to 4 characters whole, in word order, even its strongest characters', () => {
    const list = items([['w', '一二三', true]])
    const c = cands('一二三', { 一: prof(3), 二: prof(0), 三: prof(1) })
    expect(selectWriteChars(list, c)).toEqual([{ wordId: 'w', chars: ['一', '二', '三'] }])
    // Interleaved ranking across words still yields a word's characters side by side, one selection per word.
    const two = items([['p', '一二', true], ['q', '三四']])
    expect(selectWriteChars(two, cands('一二三四'), 4)).toEqual([{ wordId: 'p', chars: ['一', '二'] }, { wordId: 'q', chars: ['三', '四'] }])
  })

  it('a 5- or 6-character word is written whole, every character (no "weakest two" any more)', () => {
    const list = items([['w', '一二三四五', true]])
    const c = cands('一二三四五', { 一: prof(3), 二: prof(0), 三: prof(1), 四: prof(3), 五: prof(0, '2026-10-01', 1) })
    expect(selectWriteChars(list, c)).toEqual([{ wordId: 'w', chars: ['一', '二', '三', '四', '五'] }])
    expect(writeRepsFor(5)).toBe(WRITE_REPS)
    expect(writeRepsFor(6)).toBe(WRITE_REPS)
  })

  it('a word longer than 6 characters is only ever the run\'s single word, with fewer reps', () => {
    const long = '臺灣原住民族文化園區'
    const strokeAll = cands(`${long}一二`)
    // Ranked first (new): written whole and alone, nothing else is added.
    const first = selectWriteChars(items([['L', long, true], ['a', '一', true]]), strokeAll)
    expect(first).toEqual([{ wordId: 'L', chars: [...long] }])
    // Something was picked already: the long word is skipped for words that fit.
    const later = selectWriteChars(items([['a', '一', true], ['L', long, true], ['b', '二']]), strokeAll)
    expect(later.map((s) => s.wordId)).toEqual(['a', 'b'])
    // 10 characters x 3 reps = 30 writes, the most a run of 6 characters x 5 reps has.
    expect(WRITE_REPS_LONG).toBe(3)
    expect(writeRepsFor(long.length)).toBe(3)
    expect(writeRepsFor(7) * 10).toBeLessThanOrEqual(WRITE_CHARS_MAX_PER_RUN * WRITE_REPS)
    expect(writeRepsFor(10) * 10).toBeLessThanOrEqual(WRITE_CHARS_MAX_PER_RUN * WRITE_REPS)
  })

  it('counts every character against the budget, may overshoot 4 with the last word, and never exceeds 6', () => {
    expect(WRITE_CHARS_MAX_PER_RUN).toBe(6)
    // 3 + 3: the second word starts under the budget (3 < 4) and lands on 6.
    const list = items([['a', '一二三', true], ['b', '四五六', true], ['c', '七', true]])
    const c = cands('一二三四五六七')
    expect(selectWriteChars(list, c).map((x) => x.wordId)).toEqual(['a', 'b'])
    // 3 + 4 would be 7: the 4-character word is skipped for the next one that fits.
    const big = items([['a', '一二三', true], ['b', '四五六七', true], ['c', '八', true]])
    const out = selectWriteChars(big, cands('一二三四五六七八'))
    expect(out.map((x) => x.wordId)).toEqual(['a', 'c'])
    expect(out.flatMap((x) => x.chars).length).toBeLessThanOrEqual(WRITE_CHARS_MAX_PER_RUN)
    // 2 + 2 stops at the budget of 4 (no third word).
    const pairs = items([['a', '一二'], ['b', '三四'], ['c', '五六']])
    expect(selectWriteChars(pairs, cands('一二三四五六')).map((x) => x.wordId)).toEqual(['a', 'b'])
  })

  it('a character already written by an earlier word of the run is written again in the later word', () => {
    const list = items([['a', '一二', true], ['b', '二三', true]])
    expect(selectWriteChars(list, cands('一二三'))).toEqual([{ wordId: 'a', chars: ['一', '二'] }, { wordId: 'b', chars: ['二', '三'] }])
  })

  it('a character without stroke data stays in the word, filled in (form + fixed), and is not written or counted', () => {
    const list = items([['a', '嚐'], ['b', '一']])
    expect(chars(selectWriteChars(list, cands('一')))).toBe('一')
    expect(selectWriteChars(items([['a', '嚐']]), cands('一'))).toEqual([])   // nothing drawable: never picked
    expect(selectWriteChars(items([['p', '品嚐', true]]), cands('品'))).toEqual([{ wordId: 'p', chars: ['品'], form: '品嚐', fixed: [1] }])
    expect(selectWriteChars(items([['q', '潮溼', true]]), cands('潮'))).toEqual([{ wordId: 'q', chars: ['潮'], form: '潮溼', fixed: [1] }])
    // Budget: 品嚐 costs 1 write, so 一二三 (3) still fits under 4.
    const both = selectWriteChars(items([['p', '品嚐', true], ['w', '一二三', true]]), cands('品一二三'))
    expect(both.map((s) => s.wordId)).toEqual(['p', 'w'])
  })

  it('skips graduated characters unless nothing else qualifies', () => {
    const grad: WritingProfile = { ...prof(5), blindDays: ['2026-10-01', '2026-10-02'] }
    const list = items([['a', '一'], ['b', '二']])
    expect(chars(selectWriteChars(list, cands('一二', { 一: grad })))).toBe('二')
    expect(chars(selectWriteChars(list, cands('一二', { 一: grad, 二: grad })))).toBe('一二')
  })

  it('uses a word\'s written form (first variant, no parentheses or punctuation)', () => {
    const list = items([['a', '一（二）/三']])
    expect(chars(selectWriteChars(list, cands('一二三')))).toBe('一')
  })
})
