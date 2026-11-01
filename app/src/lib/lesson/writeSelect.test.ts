import { describe, expect, it } from 'vitest'
import type { Word } from '../vocab'
import { applyAttempt, emptyProfile, type WritingProfile } from '../writing'
import { selectWriteChars, WRITE_CHARS_PER_RUN, type WriteCandidates } from './writeSelect'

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
const chars = (xs: { char: string }[]) => xs.map((x) => x.char).join('')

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

  it('writes a shared character once', () => {
    const list = items([['a', '一二'], ['b', '二三']])
    expect(chars(selectWriteChars(list, cands('一二三')))).toBe('一二三')
  })

  it('a word contributes at most its 2 weakest characters, kept together in word order', () => {
    const list = items([['w', '一二三', true]])
    const c = cands('一二三', { 一: prof(3), 二: prof(0), 三: prof(1) })
    const out = selectWriteChars(list, c)
    expect(chars(out)).toBe('二三')   // 一 is the strongest and drops out
    expect(out.every((x) => x.wordId === 'w')).toBe(true)
    // Interleaved ranking across words still yields a word's characters side by side.
    const two = items([['p', '一二', true], ['q', '三四']])
    expect(selectWriteChars(two, cands('一二三四'), 4).map((x) => `${x.wordId}${x.char}`)).toEqual(['p一', 'p二', 'q三', 'q四'])
  })

  it('skips characters without stroke data', () => {
    const list = items([['a', '嚐'], ['b', '一']])
    expect(chars(selectWriteChars(list, cands('一')))).toBe('一')
    expect(selectWriteChars(items([['a', '嚐']]), cands('一'))).toEqual([])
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
