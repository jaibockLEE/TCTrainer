// Latin letters in what the recogniser heard (owner, 2026-12: "Heard: Zero三明治" for 雞肉三明治 jīròu sānmíngzhì).
// A zh-TW recogniser sometimes writes a stretch of Chinese as an English word that sounds like it. Before, those letters
// were dropped and the characters counted as not heard. Now an English word is compared, by SOUND, with the target
// characters it stands in for: when the two sound alike it is "sounded like it" (≈, partial credit), never "heard".
// PURE, no DOM. Used by lib/speechMatch.ts.
//
// The comparison is deliberately coarse and conservative: both sides become a SOUND KEY of consonant classes (sounds a
// recogniser confuses fall in one class: j/q/x/z/c/s/zh/ch/sh and English j/z/s/soft c/soft g are all "S") with every
// vowel run as one "V". "zero" -> S V R V and jī ròu -> S V R V match; "hello" (G V L V) and sān míng zhì do not.
// Keys of 4 or fewer must be equal; longer ones may differ by one class. A key needs a consonant, and the word two letters.

/** One class per sound group. V = any vowel run (and the glides w/y). */
const PINYIN_INITIAL: [RegExp, string][] = [
  [/^(zh|ch|sh)/, 'S'], [/^[jqxzcs]/, 'S'], [/^[bp]/, 'B'], [/^m/, 'M'], [/^f/, 'F'], [/^[dt]/, 'D'], [/^n/, 'N'],
  [/^l/, 'L'], [/^[gkh]/, 'G'], [/^r/, 'R'], [/^[wy]/, 'V'],
]

const collapse = (s: string) => s.replace(/(.)\1+/g, '$1')

/** The sound key of one toneless pinyin syllable ("ji", "rou", "ming", "er"). */
export function pinyinKey(syllable: string): string {
  let s = syllable.toLowerCase().replace(/[^a-zü]/g, '').replace(/ü/g, 'v')
  if (!s) return ''
  if (s === 'er') return 'VR'
  let key = ''
  for (const [re, cls] of PINYIN_INITIAL) {
    const m = re.exec(s)
    if (m) { key = cls; s = s.slice(m[0].length); break }
  }
  const nasal = /ng?$/.test(s) && s.length > 1 ? 'N' : ''
  if (nasal) s = s.replace(/ng?$/, '')
  if (s) key += 'V'
  return collapse(key + nasal)
}

/** The sound key of an English-looking word ("Zero" -> SVRV). Letters only; '' for anything else. */
export function englishKey(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (w.length < 2) return ''
  // A silent final e after a consonant ("zone", "same"), in a word that has another vowel.
  if (/[^aeiouy]e$/.test(w) && /[aeiouy]/.test(w.slice(0, -2))) w = w.slice(0, -1)
  let key = ''
  for (let i = 0; i < w.length; i++) {
    const c = w[i]
    const next = w[i + 1] ?? ''
    const two = c + next
    if (two === 'ph') { key += 'F'; i++; continue }
    if (two === 'th' || two === 'sh' || two === 'ch') { key += 'S'; i++; continue }
    if (two === 'ck') { key += 'G'; i++; continue }
    if (two === 'ng') { key += 'N'; i++; continue }
    if (two === 'qu') { key += 'GV'; i++; continue }
    if (two === 'wh') { key += 'V'; i++; continue }
    if ('aeiouwy'.includes(c)) { key += 'V'; continue }
    if (c === 'c' || c === 'g') { key += 'eiy'.includes(next) ? 'S' : 'G'; continue }
    if (c === 'x') { key += i === 0 ? 'S' : 'GS'; continue }
    key += 'jzs'.includes(c) ? 'S' : 'kqh'.includes(c) ? 'G' : 'bp'.includes(c) ? 'B' : 'dt'.includes(c) ? 'D'
      : 'fv'.includes(c) ? 'F' : c === 'm' ? 'M' : c === 'n' ? 'N' : c === 'l' ? 'L' : c === 'r' ? 'R' : ''
  }
  return collapse(key)
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return dp[a.length][b.length]
}

/** Whether two sound keys are close enough (equal up to 4 classes; one class off for longer keys). */
export function keysMatch(latin: string, target: string): boolean {
  if (latin.length < 2 || target.length < 2 || !/[^V]/.test(latin) || !/[^V]/.test(target)) return false
  if (latin === target) return true
  return Math.min(latin.length, target.length) >= 5 && editDistance(latin, target) <= 1
}

/**
 * Whether the English word could be the recogniser's spelling of these syllables. `readings` has, per character, its
 * possible toneless pinyin readings (any one may be meant).
 */
export function latinSoundsLike(word: string, readings: readonly (readonly string[])[]): boolean {
  const key = englishKey(word)
  if (!key || !readings.length || readings.some((r) => !r.length)) return false
  let combos: string[] = ['']
  for (const r of readings) combos = combos.flatMap((c) => r.map((x) => c + pinyinKey(x))).slice(0, 16)
  return combos.some((c) => keysMatch(key, collapse(c)))
}

/** The Latin words in a heard text (NFKC), each with its index in that normalised text. */
export function latinWords(text: string): { word: string; at: number }[] {
  const out: { word: string; at: number }[] = []
  for (const m of text.normalize('NFKC').matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)?/g)) out.push({ word: m[0], at: m.index })
  return out
}

const MARKS: Record<string, string[]> = {
  a: ['ā', 'á', 'ǎ', 'à'], e: ['ē', 'é', 'ě', 'è'], i: ['ī', 'í', 'ǐ', 'ì'], o: ['ō', 'ó', 'ǒ', 'ò'], u: ['ū', 'ú', 'ǔ', 'ù'], ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ'],
}

/** "rou4" -> "ròu", "lv3" -> "lǚ", "ma5" -> "ma". For showing which syllables an English word stood for. */
export function markedSyllable(numbered: string): string {
  const m = /^([a-züv]+)([1-5])?$/i.exec(numbered.trim())
  if (!m) return numbered
  const base = m[1].toLowerCase().replace(/v/g, 'ü')
  const tone = Number(m[2] ?? 5)
  if (tone < 1 || tone > 4) return base
  const at = base.search(/[ae]/) >= 0 ? base.search(/[ae]/) : base.includes('ou') ? base.indexOf('o') : (() => {
    let last = -1
    for (let i = 0; i < base.length; i++) if ('iouü'.includes(base[i])) last = i
    return last
  })()
  if (at < 0) return base
  return base.slice(0, at) + MARKS[base[at]][tone - 1] + base.slice(at + 1)
}
