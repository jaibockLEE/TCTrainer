// The Dictionary tool (Tools tab): every word of the book series, searchable by hanzi, pinyin or English, filterable by book
// and lesson, sortable. Pure functions over words.json so the search and the sorting are unit-tested (dictionary.test.ts).
import { tr } from './i18n'
import { WORDS, type Word } from './vocab'

export interface Place { book: number; lesson: number }

export interface DictEntry {
  /** The id of the word's first appearance (its audio file and cards use it). */
  id: string
  hanzi: string
  pinyin: string
  english: string
  /** Every lesson that lists this word, first appearance first (repeats in later lessons are merged in). */
  places: Place[]
  /** Position in the series: book, lesson and order of the first appearance. */
  rank: number
  // Precomputed search and sort keys.
  tonelessPinyin: string
  numberedPinyin: string
  englishLower: string
  englishKey: string
}

export type SearchField = 'all' | 'hanzi' | 'pinyin' | 'english'
export type SortKey = 'book' | 'pinyin' | 'english' | 'hanzi'

export const SORTS: { id: SortKey; label: string }[] = [
  { id: 'book', label: tr('Book order', '課本順序') },
  { id: 'pinyin', label: tr('Pinyin (A to Z)', '拼音（A 到 Z）') },
  { id: 'english', label: tr('English (A to Z)', '英文（A 到 Z）') },
  { id: 'hanzi', label: tr('Hanzi (fewest strokes first)', '漢字（筆畫少的在前）') },
]

export const FIELDS: { id: SearchField; label: string }[] = [
  { id: 'all', label: tr('All', '全部') },
  { id: 'hanzi', label: tr('Hanzi', '漢字') },
  { id: 'pinyin', label: tr('Pinyin', '拼音') },
  { id: 'english', label: tr('English', '英文') },
]

const CJK = /[㐀-鿿豈-﫿]/
const TONE_MARK: Record<string, number> = { '̄': 1, '́': 2, '̌': 3, '̀': 4 }

/** "Nǐ hǎo" → "nihao"; ü and v count as u, tone marks, tone numbers, spaces and punctuation are ignored. */
export function toneless(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/v/g, 'u').replace(/[^a-z]/g, '')
}

/**
 * Tie-break key for the pinyin sort: letters with each tone as a digit right after its marked vowel ("mǎ" → "ma3").
 * The toneless string decides the order first, so this only orders words with the same letters by tone (mā, má, mǎ, mà).
 */
export function numberedKey(s: string): string {
  let out = ''
  for (const ch of s.normalize('NFD').toLowerCase()) {
    if (TONE_MARK[ch]) out += TONE_MARK[ch]
    else if (/[a-z]/.test(ch)) out += ch === 'v' ? 'u' : ch
  }
  return out
}

/** English sort key: "to eat" sorts under e, "(measure word) ..." and "[Ordinal prefix]" under their first real word. */
export function englishSortKey(english: string): string {
  return english
    .toLowerCase()
    .replace(/^[\s([{"'“‘]+/, '')
    .replace(/^(to|a|an|the)\s+/, '')
    .replace(/^[^a-z0-9]+/, '')
}

const rankOf = (w: Word) => w.book * 1_000_000 + w.lesson * 1_000 + w.order

/** Builds the dictionary from a word list: one entry per word, repeats merged into the first appearance. */
export function buildEntries(words: Word[]): DictEntry[] {
  const byId = new Map<string, DictEntry>()
  const entries: DictEntry[] = []
  const sorted = [...words].sort((a, b) => rankOf(a) - rankOf(b))
  for (const w of sorted) {
    const base = w.repeatOf ? byId.get(w.repeatOf) : undefined
    if (base) {
      if (!base.places.some((p) => p.book === w.book && p.lesson === w.lesson)) base.places.push({ book: w.book, lesson: w.lesson })
      continue
    }
    const e: DictEntry = {
      id: w.id, hanzi: w.hanzi, pinyin: w.pinyin, english: w.english,
      places: [{ book: w.book, lesson: w.lesson }],
      rank: rankOf(w),
      tonelessPinyin: toneless(w.pinyin),
      numberedPinyin: numberedKey(w.pinyin),
      englishLower: w.english.toLowerCase(),
      englishKey: englishSortKey(w.english),
    }
    byId.set(w.id, e)
    entries.push(e)
  }
  return entries
}

let cached: DictEntry[] | null = null
/** The whole series (built on first use). */
export function allEntries(): DictEntry[] {
  return (cached ??= buildEntries(WORDS))
}

/** Every book in the dictionary, ascending. */
export const booksOf = (entries: DictEntry[]): number[] => [...new Set(entries.flatMap((e) => e.places.map((p) => p.book)))].sort((a, b) => a - b)

/** The lessons of one book, ascending. */
export const lessonsOf = (entries: DictEntry[], book: number): number[] =>
  [...new Set(entries.flatMap((e) => e.places.filter((p) => p.book === book).map((p) => p.lesson)))].sort((a, b) => a - b)

export interface Query {
  text?: string
  field?: SearchField
  /** Books to show; empty or missing = every book. */
  books?: number[]
  /** One lesson of the single chosen book (ignored unless exactly one book is chosen). */
  lesson?: number | null
  sort?: SortKey
}

/** How closely an entry matches: 0 = exact, 1 = starts with, 2 = a whole word inside, 3 = anywhere, null = no match. */
type Tier = 0 | 1 | 2 | 3

function tierOf(hay: string, needle: string, wordStart?: RegExp): Tier | null {
  if (!needle) return null
  if (hay === needle) return 0
  if (hay.startsWith(needle)) return 1
  if (wordStart?.test(hay)) return 2
  return hay.includes(needle) ? 3 : null
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The best tier among hanzi, pinyin and English for this query, or null when nothing matches. */
export function matchTier(e: DictEntry, text: string, field: SearchField = 'all'): Tier | null {
  const q = text.trim()
  if (!q) return 3
  const tiers: (Tier | null)[] = []
  const isHanzi = CJK.test(q)
  if (field === 'hanzi' || (field === 'all' && isHanzi)) {
    const variants = e.hanzi.split('/').map((v) => v.trim())
    for (const v of variants) tiers.push(tierOf(v, q))
    tiers.push(tierOf(e.hanzi, q))
  }
  if (field === 'pinyin' || (field === 'all' && !isHanzi)) {
    const t = toneless(q)
    if (t) {
      const variants = e.pinyin.split('/').map(toneless)
      for (const v of variants) tiers.push(tierOf(v, t))
      tiers.push(tierOf(e.tonelessPinyin, t))
    }
  }
  if (field === 'english' || (field === 'all' && !isHanzi)) {
    const lower = q.toLowerCase()
    // "eat" (or "to eat") is exact for "to eat" and for "eat; to have a meal"; a whole word inside counts above a fragment.
    const bare = (s: string) => s.trim().replace(/^(to|a|an|the)\s+/, '').trim()
    const want = bare(lower)
    const senses = e.englishLower.replace(/\s*[([].*?[)\]]/g, '').split(/[;,]/).map(bare)
    for (const s of senses) {
      if (s === want) tiers.push(0)
      else if (want && s.startsWith(want)) tiers.push(1)
    }
    tiers.push(tierOf(e.englishLower, lower, new RegExp(`(^|[^a-z])${escapeRe(lower)}($|[^a-z])`)))
  }
  const found = tiers.filter((t): t is Tier => t !== null)
  return found.length ? (Math.min(...found) as Tier) : null
}

let strokeCollator: Intl.Collator | null = null
const strokes = () => (strokeCollator ??= new Intl.Collator('zh-Hant-TW-u-co-stroke'))
let englishCollator: Intl.Collator | null = null
/** Numbers in number order ("2; two" before "10; ten"), case ignored. */
const english = () => (englishCollator ??= new Intl.Collator('en', { numeric: true, sensitivity: 'base' }))
/** Hanzi sort key from the first hanzi on ("……的時候" sorts under 的). */
const hanziKey = (h: string) => h.slice(Math.max(0, h.search(CJK)))

export function compareBy(sort: SortKey): (a: DictEntry, b: DictEntry) => number {
  switch (sort) {
    case 'pinyin':
      return (a, b) => cmp(a.tonelessPinyin, b.tonelessPinyin) || cmp(a.numberedPinyin, b.numberedPinyin) || a.rank - b.rank
    case 'english':
      return (a, b) => english().compare(a.englishKey, b.englishKey) || cmp(a.englishLower, b.englishLower) || a.rank - b.rank
    case 'hanzi':
      return (a, b) => strokes().compare(hanziKey(a.hanzi), hanziKey(b.hanzi)) || a.rank - b.rank
    default:
      return (a, b) => a.rank - b.rank
  }
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Filters and sorts. While searching, closer matches come first (exact, then starts with, ...), each group in the chosen order. */
export function searchEntries(entries: DictEntry[], q: Query): DictEntry[] {
  const books = q.books?.length ? new Set(q.books) : null
  const lesson = books?.size === 1 && q.lesson ? q.lesson : null
  const text = q.text?.trim() ?? ''
  const order = compareBy(q.sort ?? 'book')
  const rows: { e: DictEntry; tier: number }[] = []
  for (const e of entries) {
    if (books && !e.places.some((p) => books.has(p.book) && (lesson === null || p.lesson === lesson))) continue
    const tier = text ? matchTier(e, text, q.field ?? 'all') : 0
    if (tier === null) continue
    rows.push({ e, tier })
  }
  rows.sort((a, b) => a.tier - b.tier || order(a.e, b.e))
  return rows.map((r) => r.e)
}

/** "Book 2, lesson 5" for the first place, plus "also in ..." for the others. */
export const placeLabel = (p: Place): string => tr(`Book ${p.book}, lesson ${p.lesson}`, `第 ${p.book} 冊第 ${p.lesson} 課`)
