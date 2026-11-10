import { describe, expect, it } from 'vitest'
import { allEntries, booksOf, buildEntries, englishSortKey, lessonsOf, matchTier, numberedKey, searchEntries, toneless } from './dictionary'
import { WORDS, type Word } from './vocab'

const w = (id: string, hanzi: string, pinyin: string, english: string, extra: Partial<Word> = {}): Word => {
  const [, b, l, o] = /^b(\d+)-(\d+)-(\d+)$/.exec(id)!.map(Number)
  return { id, book: b, lesson: l, order: o, hanzi, pinyin, english, ...extra }
}

const SAMPLE: Word[] = [
  w('b1-1-1', '您', 'nín', 'you (polite)'),
  w('b1-1-2', '好', 'hǎo', 'good; fine'),
  w('b1-2-1', '你好', 'nǐ hǎo', 'hello'),
  w('b1-2-2', '吃', 'chī', 'to eat'),
  w('b2-1-1', '媽媽', 'māma', 'mother'),
  w('b2-1-2', '馬', 'mǎ', 'horse'),
  w('b2-1-3', '罵', 'mà', 'to scold'),
  w('b2-3-1', '好', 'hǎo', 'good; fine', { repeatOf: 'b1-1-2' }),
  w('b3-1-1', '綠', 'lǜ', 'green'),
  w('b3-1-2', '吃飯', 'chīfàn', 'to eat a meal'),
]
const E = buildEntries(SAMPLE)
const ids = (q: Parameters<typeof searchEntries>[1]) => searchEntries(E, q).map((e) => e.id)

describe('keys', () => {
  it('toneless ignores tones, case, spaces and treats ü/v as u', () => {
    expect(toneless('Nǐ hǎo')).toBe('nihao')
    expect(toneless('ni3 hao3')).toBe('nihao')
    expect(toneless('lǜ')).toBe('lu')
    expect(toneless('lv4')).toBe('lu')
  })
  it('numberedKey orders same letters by tone', () => {
    expect(numberedKey('mǎ')).toBe('ma3')
    expect([numberedKey('mà'), numberedKey('mā'), numberedKey('mǎ')].sort()).toEqual(['ma1', 'ma3', 'ma4'])
  })
  it('englishSortKey drops "to", articles and leading brackets', () => {
    expect(englishSortKey('to eat')).toBe('eat')
    expect(englishSortKey('[Ordinal prefix]')).toBe('ordinal prefix]')
    expect(englishSortKey('(measure word) for books')).toBe('measure word) for books')
    expect(englishSortKey('the end')).toBe('end')
  })
})

describe('buildEntries', () => {
  it('merges repeats into the first appearance and lists every lesson', () => {
    const hao = E.filter((e) => e.hanzi === '好')
    expect(hao).toHaveLength(1)
    expect(hao[0].places).toEqual([{ book: 1, lesson: 1 }, { book: 2, lesson: 3 }])
  })
  it('the real series: one entry per study word, every book, no repeats listed twice', () => {
    const all = allEntries()
    expect(all.length).toBe(WORDS.filter((x) => !x.repeatOf).length)
    expect(booksOf(all)).toEqual([...new Set(WORDS.map((x) => x.book))].sort((a, b) => a - b))
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length)
    // Every word of every lesson can be found under its book and lesson.
    for (const x of WORDS) {
      const id = x.repeatOf ?? x.id
      expect(searchEntries(all, { books: [x.book], lesson: x.lesson }).some((e) => e.id === id), x.id).toBe(true)
    }
  })
})

describe('search', () => {
  it('pinyin with or without tones, with tone numbers', () => {
    expect(ids({ text: 'hao' })).toEqual(['b1-1-2', 'b1-2-1'])
    expect(ids({ text: 'hǎo' })).toEqual(['b1-1-2', 'b1-2-1'])
    expect(ids({ text: 'ni3hao3' })).toEqual(['b1-2-1'])
    expect(ids({ text: 'nihao' })).toEqual(['b1-2-1'])
    expect(ids({ text: 'lv' })).toEqual(['b3-1-1'])
  })
  it('hanzi: exact first, then words containing it', () => {
    expect(ids({ text: '好' })).toEqual(['b1-1-2', 'b1-2-1'])
    expect(ids({ text: '吃' })).toEqual(['b1-2-2', 'b3-1-2'])
  })
  it('English: exact sense first ("to eat" is exact for eat), whole words before fragments', () => {
    expect(ids({ text: 'eat' })).toEqual(['b1-2-2', 'b3-1-2'])
    expect(ids({ text: 'fine' })).toEqual(['b1-1-2'])
    expect(matchTier(E.find((e) => e.id === 'b1-1-2')!, 'fine')).toBe(0)
    expect(ids({ text: 'GOOD' })).toEqual(['b1-1-2'])
    expect(ids({ text: 'to eat' })).toEqual(['b1-2-2', 'b3-1-2'])
    const be = buildEntries([w('b1-1-1', '姓', 'xìng', 'to be surnamed'), w('b1-1-2', '是', 'shì', 'to be (am; is; are)')])
    expect(searchEntries(be, { text: 'to be' }).map((e) => e.hanzi)).toEqual(['是', '姓'])
  })
  it('the search field limits where it looks', () => {
    // mǎ and mà are exact matches for "ma"; māma only starts with it.
    expect(ids({ text: 'ma', field: 'pinyin' })).toEqual(['b2-1-2', 'b2-1-3', 'b2-1-1'])
    expect(ids({ text: 'mother', field: 'pinyin' })).toEqual([])
    expect(ids({ text: 'hao', field: 'english' })).toEqual([])
    expect(ids({ text: '好', field: 'english' })).toEqual([])
    expect(ids({ text: 'hello', field: 'english' })).toEqual(['b1-2-1'])
  })
  it('no match gives an empty list; blank text gives everything', () => {
    expect(ids({ text: 'zzzz' })).toEqual([])
    expect(ids({ text: '   ' })).toHaveLength(E.length)
  })
})

describe('filters', () => {
  it('books: several at once; a repeat counts in its later book', () => {
    expect(ids({ books: [2] })).toEqual(['b1-1-2', 'b2-1-1', 'b2-1-2', 'b2-1-3'])
    expect(ids({ books: [1, 3] })).toEqual(['b1-1-1', 'b1-1-2', 'b1-2-1', 'b1-2-2', 'b3-1-1', 'b3-1-2'])
  })
  it('lesson applies only when exactly one book is chosen', () => {
    expect(ids({ books: [1], lesson: 2 })).toEqual(['b1-2-1', 'b1-2-2'])
    expect(ids({ books: [1, 2], lesson: 2 })).toHaveLength(ids({ books: [1, 2] }).length)
    expect(lessonsOf(E, 2)).toEqual([1, 3])
  })
  it('search and filters combine', () => {
    expect(ids({ text: 'eat', books: [3] })).toEqual(['b3-1-2'])
  })
})

describe('sort', () => {
  it('book order by default', () => {
    expect(ids({})).toEqual(E.map((e) => e.id))
  })
  it('pinyin: letters first, then tone', () => {
    expect(ids({ sort: 'pinyin', books: [2] })).toEqual(['b1-1-2', 'b2-1-2', 'b2-1-3', 'b2-1-1'])
  })
  it('English: ignores "to" and articles', () => {
    expect(searchEntries(E, { sort: 'english' }).map((e) => e.english)).toEqual([
      'to eat', 'to eat a meal', 'good; fine', 'green', 'hello', 'horse', 'mother', 'to scold', 'you (polite)',
    ])
  })
  it('English: numbers in number order', () => {
    const nums = buildEntries([w('b1-1-1', '十', 'shí', '10; ten'), w('b1-1-2', '二', 'èr', '2; two'), w('b1-1-3', '百', 'bǎi', '100; hundred')])
    expect(searchEntries(nums, { sort: 'english' }).map((e) => e.hanzi)).toEqual(['二', '十', '百'])
  })
  it('hanzi: leading marks do not count', () => {
    const marks = buildEntries([w('b1-1-1', '……的時候', 'de shíhòu', 'when'), w('b1-1-2', '一', 'yī', 'one'), w('b1-1-3', '人', 'rén', 'person')])
    expect(searchEntries(marks, { sort: 'hanzi' }).map((e) => e.hanzi)).toEqual(['一', '人', '……的時候'])
  })
  it('hanzi: fewest strokes first', () => {
    const order = searchEntries(E, { sort: 'hanzi', books: [1] }).map((e) => e.hanzi)
    // 好 (6) < 吃 (6, same count, Unicode order breaks the tie in ICU) < 你好 (7) < 您 (11)
    expect(order.indexOf('您')).toBe(order.length - 1)
    expect(order.indexOf('你好')).toBeGreaterThan(order.indexOf('好'))
  })
  it('a search keeps closest matches first, each group in the chosen order', () => {
    // "hao": 好 is exact, 你好 only contains it, whatever the sort.
    expect(ids({ text: 'hao', sort: 'english' })).toEqual(['b1-1-2', 'b1-2-1'])
    expect(ids({ text: 'eat', sort: 'pinyin' })).toEqual(['b1-2-2', 'b3-1-2'])
  })
})
