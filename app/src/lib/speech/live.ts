// Live feedback while the learner speaks (owner, 2026-12, after Duolingo's speaking questions). PURE: no DOM.
//
// liveHeard: the characters of the line that speech recognition has already heard, from its INTERIM results, matched with
// the same tolerant character matcher as the final check (lib/speechMatch.ts matchSegments: homophones and sound-alikes
// count). Indices are positions in SpeechMatch.chars (one per character, a digit run is one). Only 'heard' and
// 'sound-alike' light up; a character is never shown as missed while the learner is still speaking (the engine keeps
// revising its guess, and the end of the line simply has not been said yet). LiveMatcher keeps what lit up lit (interim
// guesses flicker), until the next attempt. The final scoring is unchanged: it runs on the final result as before.
//
// blankLayout: the hidden "Repeat after me" line as word-shaped blanks: one blank per word of the line (its segs, as the
// word-order tiles cut it), punctuation shown as itself, each blank knowing which characters it holds, so a blank fills
// in when its characters are heard. Without segs every character is its own blank.
import { matchSegments, matchTexts, type HeardSegment } from '../speechMatch'

/** The positions (in SpeechMatch.chars) heard so far, from interim or final segments. Ascending. */
export function liveHeard(target: string, segments: readonly HeardSegment[]): number[] {
  if (!segments.some((s) => s.alternatives.some((a) => a.trim()))) return []
  const m = matchSegments(target, segments)
  const out: number[] = []
  m.chars.forEach((c, i) => { if (c.status === 'heard' || c.status === 'sound-alike') out.push(i) })
  return out
}

/** Accumulates liveHeard over a recording: once lit, a character stays lit until reset() (a new attempt). */
export class LiveMatcher {
  private lit = new Set<number>()
  private readonly target: string
  constructor(target: string) { this.target = target }

  /** Feeds everything heard so far; returns the lit positions (ascending). */
  update(segments: readonly HeardSegment[]): number[] {
    for (const i of liveHeard(this.target, segments)) this.lit.add(i)
    return this.heard()
  }

  heard(): number[] {
    return [...this.lit].sort((a, b) => a - b)
  }

  reset(): void {
    this.lit.clear()
  }
}

/** One piece of a hidden line: a blank for a word (the positions of its characters in SpeechMatch.chars) or punctuation. */
export type BlankToken =
  | { kind: 'blank'; text: string; chars: number[] }
  | { kind: 'text'; text: string }

/**
 * The display units of a line, as the matcher numbers them (punctuation / Latin have status null), with the line's OWN
 * characters: the matcher compares NFKC-normalised text (`，` becomes `,`), which must never show on screen.
 */
export function displayUnits(hanzi: string): { ch: string; scored: boolean }[] {
  const units = matchTexts(hanzi, []).chars
  const orig = [...hanzi]
  // NFKC keeps one code point per code point for everything in our lessons; if not, show the matcher's form.
  if ([...hanzi.normalize('NFKC')].length !== orig.length) return units.map((c) => ({ ch: c.ch, scored: c.status !== null }))
  let at = 0
  return units.map((c) => {
    const n = [...c.ch].length
    const ch = orig.slice(at, at + n).join('')
    at += n
    return { ch, scored: c.status !== null }
  })
}
const unitsOf = displayUnits

/**
 * The hidden line as blanks. `segs` (the line's words, `h` = their text) decide the blanks; they must spell the line
 * (spaces aside), otherwise each character is a blank. A word with no scored character (punctuation, a Latin name) is
 * shown as text. Spaces are dropped.
 */
export function blankLayout(hanzi: string, segs?: readonly { h: string }[]): BlankToken[] {
  const units = unitsOf(hanzi)
  const perChar = (): BlankToken[] => {
    const out: BlankToken[] = []
    units.forEach((u, i) => {
      if (!u.ch.trim()) return
      out.push(u.scored ? { kind: 'blank', text: u.ch, chars: [i] } : { kind: 'text', text: u.ch })
    })
    return out
  }
  if (!segs?.length) return perChar()
  const out: BlankToken[] = []
  let i = 0
  const skipSpace = () => { while (i < units.length && !units[i].ch.trim()) i++ }
  for (const seg of segs) {
    const want = seg.h.replace(/\s/g, '')
    if (!want) continue
    skipSpace()
    const start = i
    let got = ''
    while (i < units.length && got.length < want.length) {
      if (units[i].ch.trim()) got += units[i].ch
      i++
    }
    if (got !== want) return perChar()
    const idx: number[] = []
    for (let k = start; k < i; k++) if (units[k].scored) idx.push(k)
    out.push(idx.length ? { kind: 'blank', text: seg.h.trim(), chars: idx } : { kind: 'text', text: seg.h.trim() })
  }
  skipSpace()
  if (i < units.length) return perChar()
  return out
}

/** How full a blank is: 'full' when every character in it was heard, 'part' for some, 'empty' for none. */
export function blankFill(token: Extract<BlankToken, { kind: 'blank' }>, heard: ReadonlySet<number>): 'full' | 'part' | 'empty' {
  const n = token.chars.filter((c) => heard.has(c)).length
  return n === 0 ? 'empty' : n === token.chars.length ? 'full' : 'part'
}
