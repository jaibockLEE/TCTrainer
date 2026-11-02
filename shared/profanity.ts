// Name / group-name checker, shared by the Worker (authoritative) and the app (optional early hint).
// Word lists live in profanity-terms.ts (see the README comment there for how to add a term).
//
// How a text is checked:
//   Latin pass   NFKC, format characters (zero-width etc.) removed, accents and tone marks removed, camelCase split,
//                lower-cased, look-alike letters (Cyrillic, Greek, ß, ø ...) mapped to Latin. Then several VARIANTS are
//                made, because a digit can be a tone number ("ni3 ma1") or a leetspeak letter ("sh1t"):
//                  tone   every non-letter is a separator
//                  leet   0->o 1->i 3->e 4->a 5->s 7->t 8->b @->a $->s !->i |->i +->t, other non-letters separate
//                  leet-l the same with 1 and | read as l
//                  star   "f*ck": a * # % ^ ? ~ stands for any vowel (at most two of them)
//                Each variant is cut into letter-only tokens; innocent words (ALLOW_LATIN) are cut out; then every run of
//                neighbouring tokens is joined and compared with the lists. Letters may be stretched ("fuuuck").
//                False-positive guards: a LATIN_SUB term must sit inside one token or span whole tokens ("f u c k" yes,
//                "push it" no); a LATIN_TOKEN term must be a whole token (or whole tokens); terms of 3 letters or fewer
//                must be a single token, except that plain-letter spelling ("a s s") is accepted, but never when the
//                letters came from digits ("Class 5 B" is fine).
//   Han pass     the Chinese characters of the text (other characters ignored), innocent compounds removed, then a
//                substring search of HAN_SUB.
import { ALLOW_HAN, ALLOW_LATIN, HAN_SUB, LATIN_SUB, LATIN_TOKEN } from './profanity-terms'

export interface ProfanityMatch {
  /** The list entry that matched (never shown to learners). */
  term: string
  kind: 'sub' | 'token' | 'han'
}

const MAX_INPUT = 400
const MAX_JOINED = 40

// ---------------------------------------------------------------- normalisation

const SPECIAL: Record<string, string> = {
  'ß': 'ss', 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i', 'ħ': 'h', 'ƒ': 'f', 'ꜰ': 'f', 'ꜱ': 's', 'ɑ': 'a', 'ɩ': 'l',
  // Cyrillic look-alikes
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ѕ': 's', 'к': 'k',
  'м': 'm', 'н': 'h', 'т': 't', 'в': 'b', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w', 'ѵ': 'v',
  // Greek look-alikes
  'α': 'a', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x',
}

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' }
const LEET_L: Record<string, string> = { ...LEET, '1': 'l', '|': 'l' }
const WILDCARD = /[*#%^?~]/g
const WILDCARD_ONE = /[*#%^?~]/
const VOWELS = ['a', 'e', 'i', 'o', 'u']

/** NFKC, no format characters, no accents or tone marks, camelCase split, lower-case, look-alikes folded. */
function baseForm(raw: string): string {
  let s = raw.slice(0, MAX_INPUT).normalize('NFKC').replace(/[\p{Cf}­]/gu, '').normalize('NFD').replace(/\p{M}/gu, '')
  s = s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  let out = ''
  for (const c of s) out += SPECIAL[c] ?? c
  return out
}

interface Variant {
  tokens: string[]
  /** Some letters came from digits or symbols (leetspeak). */
  leet: boolean
}

function cutAllowed(tokens: string[], allow: readonly string[]): string[] {
  let out = tokens
  for (const a of allow) {
    if (!out.some((t) => t.includes(a))) continue
    out = out.flatMap((t) => (t.includes(a) ? t.split(a) : [t])).filter(Boolean)
  }
  return out
}

const SORTED_ALLOW_LATIN = [...ALLOW_LATIN].sort((a, b) => b.length - a.length)

const toTokens = (s: string): string[] => cutAllowed(s.split(/[^a-z]+/).filter(Boolean), SORTED_ALLOW_LATIN)

function variants(raw: string): Variant[] {
  const base = baseForm(raw)
  const out: Variant[] = [{ tokens: toTokens(base), leet: false }]
  const mapWith = (s: string, map: Record<string, string>) => Array.from(s, (c) => map[c] ?? c).join('')
  if (/[0134578@$!|+]/.test(base)) out.push({ tokens: toTokens(mapWith(base, LEET)), leet: true })
  if (/[1|]/.test(base)) out.push({ tokens: toTokens(mapWith(base, LEET_L)), leet: true })
  const stars = base.match(WILDCARD)
  if (stars && stars.length <= 2) {
    // each wildcard may take a different vowel
    const expand = (s: string): string[] => {
      const i = s.search(WILDCARD_ONE)
      return i < 0 ? [s] : VOWELS.flatMap((v) => expand(s.slice(0, i) + v + s.slice(i + 1)))
    }
    for (const s of expand(base)) out.push({ tokens: toTokens(mapWith(s, LEET)), leet: true })
  }
  return out
}

// ---------------------------------------------------------------- matching

/** "fuck" -> f+u+c+k+: any letter may be stretched ("fuuuck"); "bob" never matches "boob". */
const stretch = (w: string) => Array.from(w, (c) => c + '+').join('')

interface Compiled {
  subAny: RegExp
  subAll: RegExp
  tokLong: RegExp
  tokShort: RegExp
}
let compiled: Compiled | null = null

function compile(): Compiled {
  if (compiled) return compiled
  const alt = (list: readonly string[]) => (list.length ? list.map(stretch).join('|') : '(?!)')
  const tokLong = LATIN_TOKEN.filter((t) => t.length > 3)
  const tokShort = LATIN_TOKEN.filter((t) => t.length <= 3)
  compiled = {
    subAny: new RegExp(`(?:${alt(LATIN_SUB)})`),
    subAll: new RegExp(`^(?:${alt(LATIN_SUB)})$`),
    tokLong: new RegExp(`^(?:${alt(tokLong)})$`),
    tokShort: new RegExp(`^(?:${alt(tokShort)})$`),
  }
  return compiled
}

/** Which list entry a string hits (slow path, only used once a regex has matched). */
function which(list: readonly string[], s: string, anchored: boolean): string {
  for (const t of list) if (new RegExp(anchored ? `^${stretch(t)}$` : stretch(t)).test(s)) return t
  return list[0] ?? ''
}

function matchTokens(v: Variant): ProfanityMatch | null {
  const c = compile()
  const ts = v.tokens
  for (let i = 0; i < ts.length; i++) {
    let joined = ''
    let allSingle = true
    for (let j = i; j < ts.length; j++) {
      joined += ts[j]
      if (joined.length > MAX_JOINED) break
      if (ts[j]!.length > 1) allSingle = false
      const single = i === j
      if (single ? c.subAny.test(joined) : c.subAll.test(joined)) {
        return { term: which(LATIN_SUB, joined, !single), kind: 'sub' }
      }
      if (c.tokLong.test(joined)) return { term: which(LATIN_TOKEN, joined, true), kind: 'token' }
      if ((single || (allSingle && !v.leet)) && c.tokShort.test(joined)) return { term: which(LATIN_TOKEN, joined, true), kind: 'token' }
    }
  }
  return null
}

const HAN_RE = /\p{Script=Han}/u

function matchHan(raw: string): ProfanityMatch | null {
  let han = Array.from(raw.slice(0, MAX_INPUT).normalize('NFKC')).filter((c) => HAN_RE.test(c)).join('')
  if (!han) return null
  for (const a of ALLOW_HAN) han = han.split(a).join('·')
  for (const t of HAN_SUB) if (han.includes(t)) return { term: t, kind: 'han' }
  return null
}

/** The first blocklist entry the text hits, or null when it is clean. Never throws. */
export function findProfanity(input: string): ProfanityMatch | null {
  if (typeof input !== 'string' || !input) return null
  const han = matchHan(input)
  if (han) return han
  for (const v of variants(input)) {
    const m = matchTokens(v)
    if (m) return m
  }
  return null
}

export const isProfane = (input: string): boolean => findProfanity(input) !== null

/** Exposed for tests: the letter-only tokens of each variant. */
export const debugVariants = (input: string): { tokens: string[]; leet: boolean }[] => variants(input)
