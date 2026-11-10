// The Camera tool's text side (pure, unit-tested in words.test.ts): CC-CEDICT parsing, tone-number pinyin to tone marks,
// tidying the text reader's output and splitting a line of hanzi into dictionary words (longest match first).
import { WORDS, writtenForm, type Word } from '../vocab'

export interface Sense {
  pinyin: string
  english: string
  /** Set when the word is in the books: our own translation and pinyin, and where it is taught. */
  word?: Word
}

/** A dictionary: headword (traditional) → its readings, book words first. */
export type Lexicon = Map<string, Sense[]>

export interface Token {
  text: string
  /** Present for Chinese words found in the dictionary; a single character not found has none. */
  senses?: Sense[]
  /** True for Chinese characters (found or not); false for punctuation, Latin text, digits, spaces. */
  hanzi: boolean
}

const CJK = /[㐀-鿿豈-﫿]/
const CJK_G = /[㐀-鿿豈-﫿]/g
export const isHanzi = (ch: string) => CJK.test(ch)
export const hasHanzi = (s: string) => CJK.test(s)

const MARKS: Record<string, string> = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' }

/** One syllable: "hao3" → "hǎo", "lv4" → "lǜ", "ma5"/"ma" → "ma". Rule: a or e takes the mark, else o in "ou", else the last vowel. */
function syllable(s: string): string {
  const m = /^([a-zü:]+)([1-5])$/i.exec(s)
  const base = (m ? m[1] : s).replace(/u:|v/gi, (x) => (x[0] === 'V' || x[0] === 'U' ? 'Ü' : 'ü'))
  const tone = m ? Number(m[2]) : 5
  if (tone === 5) return base
  const lower = base.toLowerCase()
  let at = lower.search(/[ae]/)
  if (at < 0) at = lower.indexOf('ou')
  if (at < 0) {
    for (let i = lower.length - 1; i >= 0; i--) if ('iouü'.includes(lower[i])) { at = i; break }
  }
  if (at < 0) return base
  const v = lower[at]
  const marked = MARKS[v]?.[tone - 1]
  if (!marked) return base
  return base.slice(0, at) + (base[at] === v ? marked : marked.toUpperCase()) + base.slice(at + 1)
}

/** CC-CEDICT pinyin to tone marks: "ni3 hao3" → "nǐ hǎo"; "r5" (erhua) joins the syllable before; "," and "·" kept. */
export function numberedToMarks(py: string): string {
  const out: string[] = []
  for (const part of py.trim().split(/\s+/)) {
    if (/^r5$/i.test(part) && out.length) { out[out.length - 1] += 'r'; continue }
    out.push(/[1-5]$/.test(part) || /^[a-zü:]+$/i.test(part) ? syllable(part) : part)
  }
  return out.join(' ').replace(/ ([,·]) /g, '$1 ')
}

/** Parses the converted CC-CEDICT file (app/scripts/build-cedict.mjs): "trad<TAB>pinyin<TAB>sense/sense". */
export function parseCedict(text: string, into: Lexicon = new Map()): Lexicon {
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const [trad, py, defs] = line.split('\t')
    if (!trad || py === undefined || defs === undefined) continue
    const list = into.get(trad) ?? []
    list.push({ pinyin: numberedToMarks(py), english: defs.split('/').join('; ') })
    into.set(trad, list)
  }
  return into
}

/** The book words as a lexicon, each under every written form (variants split on "/", no brackets or punctuation). */
export function bookLexicon(words: Word[] = WORDS): Lexicon {
  const lex: Lexicon = new Map()
  for (const w of words) {
    if (w.repeatOf) continue
    const forms = new Set([writtenForm(w), ...w.hanzi.split('/').map((v) => v.replace(/（.*?）|\(.*?\)/g, '').replace(/[？?！!，,。～~…]/g, '').trim())])
    for (const f of forms) {
      // Only all-hanzi forms: segment() matches runs of hanzi ("臺北 101 大樓" is found as 臺北 and 大樓).
      if (!f || ![...f].every(isHanzi)) continue
      const list = lex.get(f) ?? []
      if (!list.some((s) => s.word?.id === w.id)) list.push({ pinyin: w.pinyin, english: w.english, word: w })
      lex.set(f, list)
    }
  }
  return lex
}

/** Book senses first (our wording), then CC-CEDICT's, without repeating a reading the book already gives. */
export function mergeLexicons(book: Lexicon, dict: Lexicon): Lexicon {
  const out: Lexicon = new Map(dict)
  for (const [k, senses] of book) {
    const rest = (dict.get(k) ?? []).filter((d) => !senses.some((s) => samePinyin(s.pinyin, d.pinyin)))
    out.set(k, [...senses, ...rest])
  }
  return out
}
/** Same reading, tones included (好 hǎo vs hào differ), ignoring spaces, case and punctuation. */
const samePinyin = (a: string, b: string) => key(a) === key(b)
const key = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s'’·,-]/g, '')

/**
 * Tidies the text reader's output: it puts spaces between Chinese characters ("你 好 , 我"), uses Latin commas and stops
 * next to hanzi, and leaves blank lines. Spaces next to a hanzi go; Latin , . ? ! : ; next to a hanzi become full-width.
 */
export function cleanOcrText(text: string): string {
  const FULL: Record<string, string> = { ',': '，', '.': '。', '?': '？', '!': '！', ':': '：', ';': '；' }
  return text
    .split(/\r?\n/)
    .map((line) => {
      let s = line.replace(/[ \t　]+/g, ' ').trim()
      // Remove spaces that touch a hanzi or full-width punctuation on either side.
      s = s.replace(/ (?=[㐀-鿿豈-﫿，。、？！：；「」『』（）《》〈〉…—])/g, '').replace(/(?<=[㐀-鿿豈-﫿，。、？！：；「」『』（）《》〈〉…—]) /g, '')
      s = s.replace(/(?<=[㐀-鿿豈-﫿])[,.?!:;]|[,.?!:;](?=[㐀-鿿豈-﫿])/g, (c) => FULL[c] ?? c)
      return s
    })
    .filter((l) => l !== '')
    .join('\n')
}

/** The longest headword length worth trying (CC-CEDICT has some long idioms; book phrases are shorter). */
export const MAX_WORD = 8

/**
 * Splits a line into tokens by forward maximum matching: at each hanzi, the longest dictionary word starting there.
 * A hanzi that starts no word becomes a one-character token with no senses; anything else (Latin, digits, punctuation,
 * spaces) is grouped into plain tokens.
 */
export function segment(line: string, lex: Lexicon, maxWord = MAX_WORD): Token[] {
  const chars = [...line]
  const out: Token[] = []
  let i = 0
  while (i < chars.length) {
    if (!isHanzi(chars[i])) {
      let j = i
      while (j < chars.length && !isHanzi(chars[j])) j++
      out.push({ text: chars.slice(i, j).join(''), hanzi: false })
      i = j
      continue
    }
    let found = false
    for (let n = Math.min(maxWord, chars.length - i); n >= 1; n--) {
      const piece = chars.slice(i, i + n)
      if (n > 1 && !piece.every(isHanzi)) continue
      const text = piece.join('')
      const senses = lex.get(text)
      if (senses?.length) {
        out.push({ text, senses, hanzi: true })
        i += n
        found = true
        break
      }
    }
    if (!found) {
      out.push({ text: chars[i], hanzi: true })
      i++
    }
  }
  return out
}

/** How many hanzi a text has (to tell "nothing Chinese was found" from a real result). */
export const hanziCount = (s: string) => (s.match(CJK_G) ?? []).length
