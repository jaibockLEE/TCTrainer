// Grammar-term highlighting for the example sentences of a grammar note. Pure, no DOM (Node can import it).
// Exports: patternTerms, grammarTerms, suffixTerms, noteHighlighter, findTermSpans, syllableOfChar, highlightExample, splitSpans.
//
// The term to bold comes from the note itself: the literal Chinese of `pattern` ("S + 姓 + family name" -> 姓), or the
// authored `highlight` list when that is present (patterns with no literal Chinese, or where the literal text is wider
// than the grammar point, e.g. "今天是幾月幾號" -> ["幾月","幾號"]). Every occurrence in an example's hanzi is marked,
// and the matching pinyin syllables are marked too, but only when the hanzi -> syllable mapping is reliable.
import { parsePinyin } from '../pinyin.ts'
import type { Seg } from './types.ts'

/** Half-open range [start, end) of UTF-16 indices into the hanzi string. */
export interface Span { start: number; end: number }

export interface ExampleHighlight {
  /** Marked ranges of the hanzi, sorted and non-overlapping (adjacent ranges are merged). */
  spans: Span[]
  /** Ordinals (0-based, counting only syllable tokens of parsePinyin(pinyin)) to mark; null = no reliable mapping. */
  syllables: number[] | null
}

const CJK_CHAR = /[〇㐀-鿿豈-﫿]/
const CJK_RUN = /[〇㐀-鿿豈-﫿]+/g

/**
 * The literal Chinese words of a pattern formula, in order, without duplicates. Placeholders (S, V, Adj, NP, Complement,
 * Time ...), operators (+ / ~ ...), brackets, ellipses and Chinese punctuation separate words; Latin text is ignored.
 * An optional "(在)" counts as a term.
 */
export function patternTerms(pattern: string): string[] {
  const out: string[] = []
  for (const m of pattern.matchAll(CJK_RUN)) if (!out.includes(m[0])) out.push(m[0])
  return out
}

/**
 * Terms to mark for a note: the authored `highlight` list if there is one (an empty list means "mark nothing"), else
 * the pattern's literal Chinese.
 */
export function grammarTerms(note: { pattern: string; highlight?: readonly string[] }): string[] {
  return note.highlight ? [...new Set(note.highlight.filter((t) => t.length > 0))] : patternTerms(note.pattern)
}

const SUFFIX_CONTEXT = /(?<![A-Za-z])V[sP]?\d?(?![A-Za-z])|[Cc]omplement|[Dd]irectional verb|DV/g
const SUFFIX_STRETCH = /^[\s+/,、()（）㐀-鿿豈-﫿]*/

/**
 * Terms the pattern puts right after a verb slot ("V + 到", "V + 得 / 不 + complement (完, 懂, 到)", "V (上, 下) + 來"):
 * verb suffixes and complements. They really do occur inside compound words (搬到, 看不懂, 拿下來), so single-character
 * hits of these terms are never discarded as "part of a longer word".
 */
export function suffixTerms(pattern: string): Set<string> {
  const out = new Set<string>()
  for (const clause of pattern.split(/[;；]/)) {
    for (const m of clause.matchAll(SUFFIX_CONTEXT)) {
      const after = clause.slice(m.index + m[0].length)
      for (const r of (SUFFIX_STRETCH.exec(after)?.[0] ?? '').matchAll(CJK_RUN)) out.add(r[0])
    }
  }
  return out
}

/** Offsets of the segs inside `text`, or null when the segs do not spell the text. */
function segOffsets(text: string, segs: readonly Seg[] | undefined): Span[] | null {
  if (!segs || !segs.length) return null
  const out: Span[] = []
  let at = 0
  for (const s of segs) { out.push({ start: at, end: at + s.h.length }); at += s.h.length }
  return at === text.length && segs.map((s) => s.h).join('') === text ? out : null
}

/**
 * Every occurrence of any term in `text`, scanning left to right and always taking the longest term that starts at the
 * position (so 什麼名字 wins over 什麼 and a repeated term is found each time). Ranges never overlap; adjacent ranges are
 * merged. With `segs`, a single-character hit inside a longer word is dropped unless the whole word is made of terms
 * (現在 does not mark 在; 就是 marks both 就 and 是 when both are terms). Only vocabulary words (seg.wordId) are
 * treated as compounds; other multi-character chunks are just the book's spacing (坐著, 看完) and stay markable.
 */
export function findTermSpans(text: string, terms: readonly string[], segs?: readonly Seg[], keep?: ReadonlySet<string>): Span[] {
  const sorted = [...new Set(terms.filter((t) => t.length > 0))].sort((a, b) => b.length - a.length)
  if (!sorted.length) return []
  let raw: Span[] = []
  for (let i = 0; i < text.length;) {
    const t = sorted.find((w) => text.startsWith(w, i))
    if (t) { raw.push({ start: i, end: i + t.length }); i += t.length } else i++
  }
  const offs = segOffsets(text, segs)
  if (offs && raw.length) {
    const covered = new Array<boolean>(text.length).fill(false)
    for (const r of raw) for (let k = r.start; k < r.end; k++) covered[k] = true
    const drop = new Set<Span>()
    for (const [oi, o] of offs.entries()) {
      // only dictionary words (wordId) count as compounds; unlisted chunks are the book's spacing (坐著, 看完)
      if (o.end - o.start < 2 || !segs![oi].wordId) continue
      let whole = true
      for (let k = o.start; k < o.end; k++) if (!covered[k]) whole = false
      if (whole) continue
      for (const r of raw) if (r.end - r.start === 1 && r.start >= o.start && r.end <= o.end && !keep?.has(text[r.start])) drop.add(r)
    }
    if (drop.size) raw = raw.filter((r) => !drop.has(r))
  }
  const merged: Span[] = []
  for (const r of raw) {
    const last = merged[merged.length - 1]
    if (last && last.end === r.start) last.end = r.end
    else merged.push({ ...r })
  }
  return merged
}

const syllableCount = (pinyin: string) => parsePinyin(pinyin).filter((t) => t.kind === 'syllable').length

/**
 * For every UTF-16 index of `hanzi`, the ordinal of its pinyin syllable (counting syllable tokens of
 * parsePinyin(pinyin)), or null for characters without one (punctuation, Latin). Returns null when no reliable mapping
 * exists: segs whose pinyin does not hold one syllable per Chinese character, segs that disagree with the full pinyin line,
 * or (without segs) a character count that differs from the syllable count.
 */
export function syllableOfChar(ex: { hanzi: string; pinyin: string; segs?: readonly Seg[] }): (number | null)[] | null {
  const full = parsePinyin(ex.pinyin).filter((t) => t.kind === 'syllable')
  const map: (number | null)[] = new Array(ex.hanzi.length).fill(null)
  const segs = ex.segs && ex.segs.map((s) => s.h).join('') === ex.hanzi ? ex.segs : null
  if (segs) {
    let at = 0
    let ord = 0
    for (const s of segs) {
      const chars = [...s.h].filter((c) => CJK_CHAR.test(c)).length
      const sy = parsePinyin(s.p).filter((t) => t.kind === 'syllable')
      if (chars === 0) {
        // Latin / punctuation seg: its pseudo-syllables still occupy a place in the full line
        for (const t of sy) { if (full[ord]?.text.toLowerCase() !== t.text.toLowerCase()) return null; ord++ }
      } else {
        if (sy.length !== chars) return null
        let si = 0
        for (let k = 0; k < s.h.length; k++) {
          if (!CJK_CHAR.test(s.h[k])) continue
          if (full[ord]?.text.toLowerCase() !== sy[si].text.toLowerCase()) return null
          map[at + k] = ord
          ord++
          si++
        }
      }
      at += s.h.length
    }
    return ord === full.length ? map : null
  }
  // no segs: one syllable per Chinese character, no foreign letters or digits
  if (/[A-Za-z0-9]/.test(ex.hanzi)) return null
  const chars = [...ex.hanzi].filter((c) => CJK_CHAR.test(c)).length
  if (chars !== full.length || chars !== syllableCount(ex.pinyin)) return null
  let ord = 0
  for (let k = 0; k < ex.hanzi.length; k++) if (CJK_CHAR.test(ex.hanzi[k])) map[k] = ord++
  return map
}

/** Marked hanzi ranges and pinyin syllables of one example for the given terms. */
export function highlightExample(ex: { hanzi: string; pinyin: string; segs?: readonly Seg[] }, terms: readonly string[], keep?: ReadonlySet<string>): ExampleHighlight {
  const spans = findTermSpans(ex.hanzi, terms, ex.segs, keep)
  if (!spans.length) return { spans, syllables: [] }
  const map = syllableOfChar(ex)
  if (!map) return { spans, syllables: null }
  const set = new Set<number>()
  for (const s of spans) for (let k = s.start; k < s.end; k++) { const o = map[k]; if (o !== null) set.add(o) }
  return { spans, syllables: [...set].sort((a, b) => a - b) }
}

/** Cuts `text` at the span borders: [{text, strong}] covering the whole string. */
export function splitSpans(text: string, spans: readonly Span[]): { text: string; strong: boolean }[] {
  const out: { text: string; strong: boolean }[] = []
  let at = 0
  for (const s of spans) {
    if (s.start > at) out.push({ text: text.slice(at, s.start), strong: false })
    out.push({ text: text.slice(s.start, s.end), strong: true })
    at = s.end
  }
  if (at < text.length) out.push({ text: text.slice(at), strong: false })
  return out
}

/** Everything the renderer needs for a note: its terms and the suffix terms exempt from the whole-word check. */
export function noteHighlighter(note: { pattern: string; highlight?: readonly string[] }): { terms: string[]; keep: ReadonlySet<string> | undefined } {
  return { terms: grammarTerms(note), keep: note.highlight ? undefined : suffixTerms(note.pattern) }
}
