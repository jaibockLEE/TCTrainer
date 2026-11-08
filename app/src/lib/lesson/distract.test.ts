import { describe, expect, it } from 'vitest'
import { WORDS } from '../vocab'
import { displayPinyin } from '../distractors'
import { syllablesOf } from '../pinyinPick'
import type { Word } from '../vocab'
import mini from './__fixtures__/mini.json'
import { buildBank, clozeOptions, hanziLength, hanziOptions, hanziText, lineDistractors, meaningChoices, pinyinTileChoices, type DistractCtx } from './distract'
import { mulberry32 } from './rng'
import type { DialogueLine, LessonFile, Seg } from './types'

const lesson = mini as unknown as LessonFile
const STUDY = WORDS.filter((w) => !w.repeatOf)
const dc = (seed = 1, over: Partial<DistractCtx> = {}): DistractCtx => ({ rng: mulberry32(seed), pool: STUDY, ...over })
const l45 = WORDS.filter((w) => w.book === 4 && w.lesson === 5)
const seg = (h: string, p = h, wordId?: string): Seg => ({ h, p, ...(wordId ? { wordId } : {}) })
const mkWord = (id: string, hanzi: string, pinyin: string, english: string, extra: Partial<Word> = {}): Word => ({ id, book: 7, lesson: 1, order: 1, hanzi, pinyin, english, ...extra })

describe('pinyinTileChoices', () => {
  const ownOf = (w: Word) => syllablesOf(displayPinyin(w).split('/')[0])
  it('is the word\'s own toneless syllables plus different look-alikes (4-6 tiles), deterministically', () => {
    for (const w of l45) {
      const own = ownOf(w)
      const tiles = pinyinTileChoices(dc(3), w)
      expect(tiles.length, w.id).toBeGreaterThanOrEqual(Math.max(4, own.length + 1))
      for (const s of own) expect(tiles.filter((t) => t === s.plain).length).toBe(own.filter((x) => x.plain === s.plain).length)
      for (const t of tiles) expect(t).not.toMatch(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/)
      expect(pinyinTileChoices(dc(3), w)).toEqual(tiles)
    }
  })
  it('never holds a distractor that is the word\'s own syllable or a duplicate of another, over many words', () => {
    for (const w of STUDY.filter((x) => x.lesson % 4 === 0)) {
      const own = ownOf(w)
      if (!own.length) continue
      const tiles = pinyinTileChoices(dc(w.order + 1), w)
      const rest = [...tiles]
      for (const s of own) rest.splice(rest.indexOf(s.plain), 1)
      expect(new Set(rest).size, w.id).toBe(rest.length)
      for (const d of rest) expect(own.map((s) => s.base), w.id).not.toContain(syllablesOf(d)[0].base)
    }
  }, 30_000)
  it('a word that repeats a syllable gets that many tiles', () => {
    const tiles = pinyinTileChoices(dc(1), mkWord('m', '媽媽', 'māma', 'mom'))
    expect(tiles.filter((t) => t === 'ma')).toHaveLength(2)
  })
  it('varies the order between seeds', () => {
    const w = l45[0]
    expect(new Set(Array.from({ length: 30 }, (_, i) => pinyinTileChoices(dc(i + 1), w).join(','))).size).toBeGreaterThan(5)
  })
  it('handles the neutral tone, erhua and a two-reading answer (the first reading counts)', () => {
    expect(pinyinTileChoices(dc(1), mkWord('n', '嗎', 'ma', 'question particle'))).toContain('ma')
    expect(pinyinTileChoices(dc(1), mkWord('e', '花兒', 'huār', 'flower'))).toContain('huar')
    const o = pinyinTileChoices(dc(1), mkWord('p', '行', 'xíng / háng', 'to walk / row'))
    expect(o).toContain('xing')
    expect(o).not.toContain('hang')
  })
  it('falls back to the syllable inventory when the pool has nothing else (a tiny lesson)', () => {
    const w = mkWord('x', '好', 'hǎo', 'good')
    const o = pinyinTileChoices(dc(1, { pool: [w] }), w)
    expect(o).toHaveLength(4)
    expect(new Set(o).size).toBe(4)
    expect(o).toContain('hao')
    expect(pinyinTileChoices(dc(1, { pool: [w] }), w)).toEqual(o)
  })
})

describe('meaningChoices', () => {
  it('contain the answer once, are unique, at most four, and are deterministic', () => {
    for (const w of l45) {
      const m = meaningChoices(dc(3), w)
      expect(m).toHaveLength(4)
      expect(new Set(m).size).toBe(4)
      expect(m).toContain(w.english)
    }
  })
  it('never offer a word with the same hanzi or meaning as the answer', () => {
    const w = mkWord('x', '好', 'hǎo', 'good')
    const pool = [mkWord('a', '好', 'hǎo', 'fine'), mkWord('b', '大', 'dà', 'good'), mkWord('c', '小', 'xiǎo', 'small'), mkWord('d', '多', 'duō', 'many'), mkWord('e', '少', 'shǎo', 'few')]
    const m = meaningChoices(dc(1, { pool }), w)
    expect(m).not.toContain('fine')
    expect(m.filter((x) => x === 'good')).toHaveLength(1)
  })
  it('honor the never list', () => {
    const w = l45[0]
    const never = new Set(STUDY.filter((x) => x.book === 4 && x.lesson === 4).map((x) => x.id))
    const banned = new Set(STUDY.filter((x) => never.has(x.id)).map((x) => x.english))
    for (let seed = 1; seed < 6; seed++)
      for (const o of meaningChoices(dc(seed, { never }), w)) if (o !== w.english) expect(banned.has(o) && !l45.some((x) => x.english === o)).toBe(false)
  })
  it('degrade to fewer options with a tiny pool, never to duplicates', () => {
    const w = mkWord('x', '好', 'hǎo', 'good')
    expect(meaningChoices(dc(1, { pool: [w] }), w)).toEqual(['good'])
  })
})

describe('hanziOptions', () => {
  it('has the answer once and no duplicate texts', () => {
    for (const w of l45) {
      const o = hanziOptions(dc(4), w)
      expect(o).toContain(hanziText(w))
      expect(new Set(o).size).toBe(o.length)
      expect(o.length).toBeGreaterThanOrEqual(2)
    }
  })
  it('prefers the same character count and a shared character', () => {
    const w = mkWord('x', '夜市', 'yèshì', 'night market')
    const pool = [
      mkWord('a', '市場', 'shìchǎng', 'market'), mkWord('b', '好', 'hǎo', 'good'), mkWord('c', '朋友', 'péngyǒu', 'friend'),
      mkWord('d', '夜晚', 'yèwǎn', 'night'), mkWord('e', '喜歡逛街', 'xǐhuān guàngjiē', 'shop'), mkWord('f', '你好嗎', 'nǐ hǎo ma', 'how are you'),
    ]
    for (let seed = 1; seed < 6; seed++) {
      const o = hanziOptions(dc(seed, { pool }), w)
      expect(o).toContain('市場')
      expect(o).toContain('夜晚')
      expect(o).toHaveLength(4)
    }
  })
  it('never returns the answer hanzi as a distractor even if another word shares it', () => {
    const w = mkWord('x', '好', 'hǎo', 'good')
    const o = hanziOptions(dc(1, { pool: [mkWord('y', '好', 'hǎo', 'fine'), mkWord('z', '大', 'dà', 'big')] }), w)
    expect(o.filter((x) => x === '好')).toHaveLength(1)
  })
  it('uses the written form for words with variants or punctuation', () => {
    expect(hanziText(mkWord('x', '台/臺（灣）', 'tái', 't'))).toBe('台')
  })
})

describe('clozeOptions', () => {
  const lw = l45
  it('keeps the answer once and excludes chunks already in the sentence', () => {
    const line = lesson.dialogues[0].lines[0]
    const blank = line.segs!.findIndex((s) => s.wordId)
    for (let seed = 1; seed < 8; seed++) {
      const o = clozeOptions(dc(seed), lesson, lw, line.segs!, blank)
      expect(o.filter((x) => x === line.segs![blank].h)).toHaveLength(1)
      expect(o.length).toBeGreaterThanOrEqual(3)
      expect(o.length).toBeLessThanOrEqual(4)
      for (const x of o) if (x !== line.segs![blank].h) expect(line.segs!.some((s) => s.h === x)).toBe(false)
    }
  })
  it('grammar particles come from other chunks of the lesson, of the same length', () => {
    const line = lesson.dialogues[0].lines[1]
    const blank = line.segs!.findIndex((s) => s.h === '都')
    const o = clozeOptions(dc(1, { pool: [] }), lesson, lw, line.segs!, blank)
    expect(o).toContain('都')
    expect(o.length).toBeGreaterThanOrEqual(2)
    for (const x of o) expect(hanziLength(x)).toBe(1)
  })
  it('prefers same part-of-speech lesson words', () => {
    const words = [mkWord('a', '水果', 'shuǐguǒ', 'fruit', { pos: 'noun' }), mkWord('b', '蘋果', 'píngguǒ', 'apple', { pos: 'noun' }), mkWord('c', '香蕉', 'xiāngjiāo', 'banana', { pos: 'noun' }), mkWord('d', '跑', 'pǎo', 'run', { pos: 'verb' })]
    const segs = [seg('我', 'wǒ'), seg('吃', 'chī'), seg('水果', 'shuǐguǒ', 'a')]
    const empty = { ...lesson, dialogues: [], grammar: [] }
    for (let seed = 1; seed < 5; seed++) {
      const o = clozeOptions(dc(seed, { pool: words }), empty, words, segs, 2)
      expect(o).toContain('蘋果')
      expect(o).toContain('香蕉')
    }
  })
  it('honors the never list for word-sourced options', () => {
    const words = [mkWord('a', '水果', 'x', 'fruit', { pos: 'noun' }), mkWord('b', '蘋果', 'x', 'apple', { pos: 'noun' }), mkWord('c', '香蕉', 'x', 'banana', { pos: 'noun' })]
    const empty = { ...lesson, dialogues: [], grammar: [] }
    const o = clozeOptions(dc(1, { pool: words, never: new Set(['b']) }), empty, words, [seg('水果', 'x', 'a')], 0)
    expect(o).not.toContain('蘋果')
  })
  it('returns just the answer when there is nothing to borrow (caller must skip)', () => {
    const empty = { ...lesson, dialogues: [], grammar: [] }
    expect(clozeOptions(dc(1, { pool: [] }), empty, [], [seg('好', 'hǎo')], 0)).toEqual(['好'])
  })
})

describe('lineDistractors', () => {
  const line = (id: string, hanzi: string, english: string): DialogueLine => ({ id, speaker: 'A', hanzi, pinyin: hanzi, english })
  const two: LessonFile = {
    ...lesson,
    dialogues: [
      { id: 'd1', speakers: lesson.dialogues[0].speakers, lines: [line('1', '甲', 'a'), line('2', '乙', 'b'), line('3', '丙', 'c')] },
      { id: 'd2', speakers: lesson.dialogues[0].speakers, lines: [line('4', '丁', 'd'), line('5', '甲', 'e')] },
    ],
  }
  it('prefers lines of the same dialogue, never the line itself', () => {
    for (let seed = 1; seed < 10; seed++) {
      const out = lineDistractors(dc(seed), two, two.dialogues[0].lines[0], 2)
      expect(out.map((l) => l.id).sort()).toEqual(['2', '3'])
    }
  })
  it('falls back to other dialogues and skips identical hanzi', () => {
    const out = lineDistractors(dc(1), two, two.dialogues[0].lines[0], 4)
    expect(out.map((l) => l.id).sort()).toEqual(['2', '3', '4'])
  })
  it('by english, skips lines with the same translation', () => {
    const lessonDup = { ...two, dialogues: [{ ...two.dialogues[0], lines: [line('1', '甲', 'same'), line('2', '乙', 'same'), line('3', '丙', 'c')] }] }
    const out = lineDistractors(dc(1), lessonDup, lessonDup.dialogues[0].lines[0], 3, 'english')
    expect(out.map((l) => l.id)).toEqual(['3'])
  })
  it('returns fewer than asked when the lesson is small, and none for one line', () => {
    expect(lineDistractors(dc(1), two, two.dialogues[0].lines[0], 99)).toHaveLength(3)
    const one = { ...two, dialogues: [{ ...two.dialogues[0], lines: [line('1', '甲', 'a')] }] }
    expect(lineDistractors(dc(1), one, one.dialogues[0].lines[0], 2)).toEqual([])
  })
  it('is deterministic for a seed', () => {
    const a = lineDistractors(dc(7), two, two.dialogues[0].lines[0], 2).map((l) => l.id)
    expect(lineDistractors(dc(7), two, two.dialogues[0].lines[0], 2).map((l) => l.id)).toEqual(a)
  })
})

describe('buildBank', () => {
  const answer = [seg('你', 'nǐ'), seg('喜歡', 'xǐhuān'), seg('夜市', 'yèshì')]
  it('contains every answer tile plus 1-3 extras, none of which repeat an answer chunk', () => {
    for (let seed = 1; seed < 8; seed++) {
      const bank = buildBank(dc(seed), lesson, answer)
      expect(bank.length).toBeGreaterThanOrEqual(4)
      expect(bank.length).toBeLessThanOrEqual(6)
      for (const a of answer) expect(bank.filter((b) => b.h === a.h)).toHaveLength(1)
      for (const b of bank) expect(b.p).not.toBe('')
    }
  })
  it('scales extras with the sentence length', () => {
    const short = buildBank(dc(1), lesson, answer.slice(0, 2))
    expect(short.length).toBe(3)
    const long = Array.from({ length: 8 }, (_, i) => seg(`字${i}`, `z${i}`))
    expect(buildBank(dc(1), lesson, long)).toHaveLength(11)
  })
  it('keeps duplicate answer tiles', () => {
    const dup = [seg('很', 'hěn'), seg('很', 'hěn'), seg('好', 'hǎo')]
    const bank = buildBank(dc(1), lesson, dup)
    expect(bank.filter((b) => b.h === '很')).toHaveLength(2)
  })
  it('falls back to pool words when the lesson has no other chunks', () => {
    const empty = { ...lesson, dialogues: [], grammar: [] }
    const bank = buildBank(dc(1), empty, answer)
    expect(bank.length).toBe(4)
    for (const b of bank) expect(b.p).not.toContain(' ')
  })
  it('does not mutate the answer', () => {
    const copy = JSON.stringify(answer)
    buildBank(dc(1), lesson, answer)
    expect(JSON.stringify(answer)).toBe(copy)
  })
  it('can be given zero extras', () => {
    expect(buildBank(dc(1), lesson, answer, 0)).toHaveLength(3)
  })
  it('adds the sentence punctuation as tiles, exactly as many of each mark as given, on top of the extras', () => {
    const marks = [seg('，', ''), seg('，', ''), seg('？', '')]
    for (let seed = 1; seed < 6; seed++) {
      const bank = buildBank(dc(seed), lesson, answer, 1, marks)
      expect(bank).toHaveLength(3 + 1 + 3)
      expect(bank.filter((b) => b.h === '，')).toHaveLength(2)
      expect(bank.filter((b) => b.h === '？')).toHaveLength(1)
      expect(bank.filter((b) => b.p === '')).toHaveLength(3)
    }
    expect(buildBank(dc(1), lesson, answer, 0, [])).toHaveLength(3)
  })
  it('ignores non-punctuation segs passed as punctuation and never invents other marks', () => {
    const bank = buildBank(dc(1), lesson, answer, 0, [seg('，', ''), seg('好', 'hǎo')])
    expect(bank.map((b) => b.h).sort()).toEqual(['你', '夜市', '喜歡', '，'].sort())
  })
})
