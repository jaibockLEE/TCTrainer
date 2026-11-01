import { describe, expect, it } from 'vitest'
import type { LessonFile } from './lesson/types'
import {
  capHistory, composeSentences, HISTORY_CAP, HISTORY_KEY, loadHistory, recordSentence, scoreSentence, selectSentences, sentenceBudget,
  usableLines, type SentenceHistory,
} from './sentences'
import { sentenceSession } from './sentenceSession'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 5, 10, 12)

/** A seeded generator, so ordering ties are reproducible. */
function seeded(seed: number) {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 }
}

function mem(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[HISTORY_KEY, initial]])
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, data }
}

type L = { id: string; hanzi: string; practice?: boolean; speaker?: string; wordIds?: string[] }
function lesson(id: string, lines: L[]): LessonFile {
  const [book, lessonNo] = id.split('-').map(Number)
  return {
    schema: 1, id, book, lesson: lessonNo,
    dialogues: [{
      id: 'd1',
      speakers: { A: { name: { zh: '甲', pinyin: 'jia', en: 'A' }, side: 'left' }, N: { name: { zh: '旁白', pinyin: 'pangbai', en: 'Narrator' }, side: 'left' } },
      lines: lines.map((l) => ({
        id: l.id, speaker: l.speaker ?? 'A', hanzi: l.hanzi, pinyin: 'x', english: 'e', practice: l.practice,
        segs: (l.wordIds ?? []).map((w) => ({ h: '字', p: 'zi', wordId: w })),
      })),
    }],
  } as unknown as LessonFile
}
const items = (l: LessonFile) => usableLines(l)

describe('sentenceBudget', () => {
  it('is one per three words, at least 2 and at most 6', () => {
    expect(sentenceBudget(9, true)).toBe(3)
    expect(sentenceBudget(3, true)).toBe(2)
    expect(sentenceBudget(1, true)).toBe(2)
    expect(sentenceBudget(30, true)).toBe(6)
    expect(sentenceBudget(16, true)).toBe(5)
  })
  it('is zero when the setting is off', () => {
    expect(sentenceBudget(30, false)).toBe(0)
  })
})

describe('usableLines', () => {
  const l = lesson('4-1', [
    { id: 'ok', hanzi: '我今天很高興。' },
    { id: 'short', hanzi: '好啊！' },
    { id: 'long', hanzi: '我'.repeat(26) },
    { id: 'edge4', hanzi: '我們走吧。' },
    { id: 'off', hanzi: '今天天氣很好。', practice: false },
    { id: 'narr', hanzi: '他們走進了夜市裡。', speaker: 'N' },
  ])
  it('keeps only practice-able dialogue lines of 4 to 25 hanzi', () => {
    expect(usableLines(l).map((i) => i.line.id)).toEqual(['ok', 'edge4'])
  })
  it('counts hanzi only, not punctuation', () => {
    expect(usableLines(lesson('4-1', [{ id: 'p', hanzi: '好，好，好！' }]))).toEqual([])
  })
})

describe('selectSentences', () => {
  const l = lesson('4-1', [
    { id: 'a', hanzi: '我今天很高興。', wordIds: ['b1-1-3'] },
    { id: 'b', hanzi: '你明天有空嗎？', wordIds: [] },
    { id: 'c', hanzi: '我們一起去吃飯。', wordIds: [] },
    { id: 'd', hanzi: '他在家看電視。', wordIds: [] },
  ])
  const cands = items(l)
  const key = (id: string) => `4-1:${id}`

  it('takes at most count, none for 0', () => {
    expect(selectSentences({ candidates: cands, count: 2, rng: seeded(1) })).toHaveLength(2)
    expect(selectSentences({ candidates: cands, count: 0 })).toEqual([])
    expect(selectSentences({ candidates: cands, count: 9, rng: seeded(1) })).toHaveLength(4)
  })

  it('prefers lines with words being practised, then weak words', () => {
    const pick = selectSentences({ candidates: cands, count: 1, practising: new Set(['b1-1-3']), rng: seeded(2) })
    expect(pick[0].line.id).toBe('a')
    const weak = items(lesson('4-1', [{ id: 'x', hanzi: '我今天很高興。', wordIds: [] }, { id: 'y', hanzi: '你明天有空嗎？', wordIds: ['b1-1-3'] }]))
    expect(selectSentences({ candidates: weak, count: 1, weak: new Set(['b1-1-3']), rng: seeded(2) })[0].line.id).toBe('y')
  })

  it('avoids lines practised in the last hours but still offers them when nothing else is left', () => {
    const history: SentenceHistory = { [key('b')]: { t: NOW - 1000, ok: 1, n: 1 } }
    const two = selectSentences({ candidates: cands, count: 3, history, now: NOW, rng: seeded(3) })
    expect(two.map((i) => i.line.id)).not.toContain('b')
    expect(selectSentences({ candidates: cands, count: 4, history, now: NOW, rng: seeded(3) })).toHaveLength(4)
  })

  it('brings back old and often-missed lines first (history decay)', () => {
    const history: SentenceHistory = {
      [key('a')]: { t: NOW - 2 * DAY, ok: 3, n: 3 },
      [key('b')]: { t: NOW - 20 * DAY, ok: 3, n: 3 },
      [key('c')]: { t: NOW - 2 * DAY, ok: 0, n: 3 },
      [key('d')]: { t: NOW - 2 * DAY, ok: 3, n: 3 },
    }
    const order = selectSentences({ candidates: cands, count: 4, history, now: NOW, rng: () => 0 }).map((i) => i.line.id)
    // c has a 0% success rate, b was last practised longest ago, a and d are fresh successes.
    expect(order.slice(0, 2).sort()).toEqual(['b', 'c'])
    expect(scoreSentence(cands[1], { history, now: NOW })).toBeGreaterThan(scoreSentence(cands[0], { history, now: NOW }))
  })

  it('never offers the same line, or the same sentence from two lessons, twice', () => {
    const dup = [...cands, ...cands, ...items(lesson('4-2', [{ id: 'a', hanzi: '我今天很高興。' }]))]
    const out = selectSentences({ candidates: dup, count: 9, rng: seeded(4) })
    expect(new Set(out.map((i) => i.key)).size).toBe(out.length)
    expect(new Set(out.map((i) => i.line.hanzi)).size).toBe(out.length)
    expect(out).toHaveLength(4)
  })

  it('is deterministic for a given rng and changes with it', () => {
    const many = items(lesson('4-1', Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, hanzi: `我們今天去第${'一二三四五六七八九十甲乙'[i]}家。` }))))
    const run = (seed: number) => selectSentences({ candidates: many, count: 4, now: NOW, rng: seeded(seed) }).map((i) => i.key)
    expect(run(7)).toEqual(run(7))
    expect(new Set([1, 2, 3, 4, 5].map((s) => run(s).join()))).not.toHaveProperty('size', 1)
  })
})

describe('history store', () => {
  it('records attempts, passes and the XP-once-a-day rule', () => {
    const st = mem()
    expect(recordSentence('k', true, '2026-06-10', NOW, st)).toEqual({ xp: true })
    expect(recordSentence('k', true, '2026-06-10', NOW + 1, st)).toEqual({ xp: false })
    expect(recordSentence('k', false, '2026-06-11', NOW + DAY, st)).toEqual({ xp: false })
    expect(recordSentence('k', true, '2026-06-11', NOW + DAY, st)).toEqual({ xp: true })
    expect(loadHistory(st).k).toMatchObject({ ok: 3, n: 4, d: '2026-06-11' })
  })

  it('a failed attempt earns no XP and keeps the last XP day', () => {
    const st = mem()
    recordSentence('k', true, '2026-06-10', NOW, st)
    expect(recordSentence('k', false, '2026-06-10', NOW + 5, st)).toEqual({ xp: false })
    expect(loadHistory(st).k.d).toBe('2026-06-10')
  })

  it('keeps at most HISTORY_CAP lines, dropping the least recently practised', () => {
    const st = mem()
    const big: SentenceHistory = {}
    for (let i = 0; i < HISTORY_CAP + 20; i++) big[`k${i}`] = { t: i, ok: 1, n: 1 }
    st.setItem(HISTORY_KEY, JSON.stringify(big))
    recordSentence('fresh', true, '2026-06-10', NOW, st)
    const h = loadHistory(st)
    expect(Object.keys(h)).toHaveLength(HISTORY_CAP)
    expect(h.fresh).toBeDefined()
    expect(h.k0).toBeUndefined()
    expect(capHistory({ a: { t: 1, ok: 0, n: 1 } })).toEqual({ a: { t: 1, ok: 0, n: 1 } })
  })

  it('survives corrupt or odd stored data', () => {
    expect(loadHistory(mem('{not json'))).toEqual({})
    expect(loadHistory(mem('[1,2]'))).toEqual({})
    expect(loadHistory(mem('"x"'))).toEqual({})
    expect(loadHistory(mem(JSON.stringify({ good: { t: 1, ok: 1, n: 1 }, bad: { t: 'x' }, worse: 5 })))).toEqual({ good: { t: 1, ok: 1, n: 1 } })
    expect(loadHistory(null)).toEqual({})
    const st = mem('{oops')
    expect(recordSentence('k', true, 'd', NOW, st).xp).toBe(true) // starts over
    expect(loadHistory(st).k.n).toBe(1)
  })

  it('swallows storage errors (quota, private mode)', () => {
    const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new DOMException('full', 'QuotaExceededError') } }
    expect(loadHistory(throwing)).toEqual({})
    expect(() => recordSentence('k', true, 'd', NOW, throwing)).not.toThrow()
    expect(recordSentence('k', true, 'd', NOW, null)).toEqual({ xp: true })
  })
})

describe('composeSentences', () => {
  const l1 = lesson('4-1', Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, hanzi: `我們今天去第${'一二三四五六七八'[i]}家。` })))
  const l2 = lesson('4-2', [{ id: 'b0', hanzi: '你明天有空嗎？', wordIds: ['b1-1-3'] }])
  const files: Record<string, LessonFile> = { '4-1': l1, '4-2': l2 }
  const base = {
    enabled: true, words: 9, activeLessons: ['4-1', '4-2', '4-9'], rng: seeded(5), now: NOW,
    loadIndex: async () => [{ id: '4-1' }, { id: '4-2' }],
    loadLesson: async (id: string) => files[id] ?? null,
  }

  it('gives the budgeted number from ticked lessons that have files', async () => {
    const out = await composeSentences(base)
    expect(out).toHaveLength(3)
    expect(out.every((i) => ['4-1', '4-2'].includes(i.lessonId))).toBe(true)
  })
  it('puts a line with a practised word first', async () => {
    const out = await composeSentences({ ...base, practising: new Set(['b1-1-3']) })
    expect(out[0].key).toBe('4-2:b0')
  })
  it('is none when the setting is off, nothing is ticked, or nothing has a file', async () => {
    expect(await composeSentences({ ...base, enabled: false })).toEqual([])
    expect(await composeSentences({ ...base, activeLessons: [] })).toEqual([])
    expect(await composeSentences({ ...base, activeLessons: ['9-9'] })).toEqual([])
  })
  it('is none when offline (index empty or loads fail) and never throws', async () => {
    expect(await composeSentences({ ...base, loadIndex: async () => [] })).toEqual([])
    expect(await composeSentences({ ...base, loadLesson: async () => { throw new Error('offline') } })).toEqual([])
    expect(await composeSentences({ ...base, loadIndex: async () => { throw new Error('boom') } })).toEqual([])
  })
  it('uses what loads when one lesson fails', async () => {
    const out = await composeSentences({ ...base, loadLesson: async (id) => { if (id === '4-1') throw new Error('x'); return files[id] } })
    expect(out.map((i) => i.key)).toEqual(['4-2:b0'])
  })
  it('leaves out excluded lines', async () => {
    const out = await composeSentences({ ...base, words: 30, exclude: new Set(['4-2:b0']) })
    expect(out).toHaveLength(6)
    expect(out.map((i) => i.key)).not.toContain('4-2:b0')
  })
  it('is reproducible for the same rng', async () => {
    const a = await composeSentences({ ...base, rng: seeded(11) })
    const b = await composeSentences({ ...base, rng: seeded(11) })
    expect(a.map((i) => i.key)).toEqual(b.map((i) => i.key))
  })
})

describe('sentenceSession (composition for a Speaking session)', () => {
  const l1 = lesson('4-1', [
    { id: 'a', hanzi: '我今天很高興。', wordIds: ['b1-1-3'] },
    { id: 'b', hanzi: '你明天有空嗎？', wordIds: [] },
    { id: 'c', hanzi: '我們一起去吃飯。', wordIds: [] },
  ])
  const deps = {
    enabled: true, activeLessons: ['4-1'], rng: seeded(9), now: NOW, history: {} as SentenceHistory,
    allCards: async () => [],
    loadIndex: async () => [{ id: '4-1' }],
    loadLesson: async () => l1,
  }
  const words = (n: number, first = 'b1-1-3') => Array.from({ length: n }, (_, i) => ({ wordId: i === 0 ? first : `w${i}` }))

  it('adds about one sentence per three word cards (min 2) and prefers lines with the session words', async () => {
    const out = await sentenceSession(words(3), deps)
    expect(out).toHaveLength(2)
    expect(out[0].line.id).toBe('a')
  })
  it('counts a word once even when it has several cards', async () => {
    const out = await sentenceSession([{ wordId: 'x' }, { wordId: 'x' }, { wordId: 'x' }, { wordId: 'y' }], deps)
    expect(out).toHaveLength(2)
  })
  it('weak words (missed repeatedly in speaking) pull their lines forward', async () => {
    const out = await sentenceSession(words(3, 'zz'), { ...deps, allCards: async () => [{ wordId: 'b1-1-3', skill: 'speaking' as const, lapses: 3 }] })
    expect(out[0].line.id).toBe('a')
  })
  it('is empty when disabled, with no word cards, or when the card query fails gracefully', async () => {
    expect(await sentenceSession(words(3), { ...deps, enabled: false })).toEqual([])
    expect(await sentenceSession([], deps)).toEqual([])
    expect(await sentenceSession(words(3), { ...deps, allCards: async () => { throw new Error('db') } })).toHaveLength(2)
  })
})
