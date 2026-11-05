// Pinyin parsing, tone detection and pinyin → zhuyin (bopomofo) conversion.

export type Tone = 1 | 2 | 3 | 4 | 5

export type PinyinToken =
  | { kind: 'syllable'; text: string; base: string; tone: Tone; erhua: boolean }
  | { kind: 'other'; text: string }

const TONED: Record<string, [string, Tone]> = {}
;[
  ['a', 'āáǎà'], ['e', 'ēéěè'], ['i', 'īíǐì'],
  ['o', 'ōóǒò'], ['u', 'ūúǔù'], ['ü', 'ǖǘǚǜ'],
].forEach(([base, marks]) => {
  ;[...marks].forEach((m, i) => {
    TONED[m] = [base, (i + 1) as Tone]
    TONED[m.toUpperCase()] = [base, (i + 1) as Tone]
  })
})

const INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's']
const FINALS = [
  'a', 'o', 'e', 'ai', 'ei', 'ao', 'ou', 'an', 'en', 'ang', 'eng', 'ong',
  'i', 'ia', 'ie', 'iao', 'iu', 'ian', 'in', 'iang', 'ing', 'iong',
  'u', 'ua', 'uo', 'uai', 'ui', 'uan', 'un', 'uang',
  'ü', 'üe', 'üan', 'ün', 'ue',
]
const ZERO_INITIAL = [
  'a', 'o', 'e', 'ai', 'ei', 'ao', 'ou', 'an', 'en', 'ang', 'eng', 'er',
  'yi', 'ya', 'yo', 'ye', 'yao', 'you', 'yan', 'yin', 'yang', 'ying', 'yong',
  'wu', 'wa', 'wo', 'wai', 'wei', 'wan', 'wen', 'wang', 'weng',
  'yu', 'yue', 'yuan', 'yun',
]

// Deliberately permissive (some combinations never occur); the parser only
// needs to split real words correctly, which tone marks make unambiguous.
const VALID = new Set<string>(ZERO_INITIAL)
for (const i of INITIALS) for (const f of FINALS) VALID.add(i + f)

/** Every syllable the parser accepts (permissive: some never occur in Mandarin). Sorted, so callers stay deterministic. */
export const ALL_SYLLABLES: readonly string[] = [...VALID].sort()

const MAX_SYLLABLE = 6

interface Letter { ch: string; base: string; tone: Tone | null }

function letters(run: string): Letter[] {
  return [...run].map((ch) => {
    const t = TONED[ch]
    if (t) return { ch, base: t[0], tone: t[1] }
    const lower = ch.toLowerCase()
    return { ch, base: lower === 'v' ? 'ü' : lower, tone: null }
  })
}

/** Splits a run of letters into syllables, or returns null if it isn't pinyin. */
function splitRun(run: string): PinyinToken[] | null {
  const ls = letters(run)
  const n = ls.length
  // best[i] = fewest syllables covering ls[0..i)
  const best: (number | null)[] = Array(n + 1).fill(null)
  const prev: number[] = Array(n + 1).fill(-1)
  best[0] = 0
  for (let i = 0; i < n; i++) {
    if (best[i] === null) continue
    for (let j = i + 1; j <= Math.min(n, i + MAX_SYLLABLE); j++) {
      const seg = ls.slice(i, j)
      const base = seg.map((l) => l.base).join('')
      const tones = seg.filter((l) => l.tone !== null).length
      const erhua = base === 'r' && i > 0 && j === n
      if ((!VALID.has(base) && !erhua) || tones > 1) continue
      const cost = best[i]! + 1
      if (best[j] === null || cost < best[j]!) { best[j] = cost; prev[j] = i }
    }
  }
  if (best[n] === null) return null

  const cuts: [number, number][] = []
  for (let j = n; j > 0; j = prev[j]) cuts.unshift([prev[j], j])
  const out: PinyinToken[] = []
  for (const [i, j] of cuts) {
    const seg = ls.slice(i, j)
    const text = seg.map((l) => l.ch).join('')
    const base = seg.map((l) => l.base).join('')
    if (base === 'r' && out.length) {
      const last = out[out.length - 1]
      if (last.kind === 'syllable') { last.text += text; last.erhua = true; continue }
    }
    const tone = (seg.find((l) => l.tone !== null)?.tone ?? 5) as Tone
    out.push({ kind: 'syllable', text, base, tone, erhua: false })
  }
  return out
}

const LETTER_RUN = /[a-zA-ZüÜvVāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛ]+/g

export function parsePinyin(text: string): PinyinToken[] {
  const out: PinyinToken[] = []
  let last = 0
  for (const m of text.matchAll(LETTER_RUN)) {
    const start = m.index!
    if (start > last) out.push({ kind: 'other', text: text.slice(last, start) })
    const syls = splitRun(m[0])
    out.push(...(syls ?? [{ kind: 'other' as const, text: m[0] }]))
    last = start + m[0].length
  }
  if (last < text.length) out.push({ kind: 'other', text: text.slice(last) })
  return out
}

const ZY_INITIAL: Record<string, string> = {
  b: 'ㄅ', p: 'ㄆ', m: 'ㄇ', f: 'ㄈ', d: 'ㄉ', t: 'ㄊ', n: 'ㄋ', l: 'ㄌ',
  g: 'ㄍ', k: 'ㄎ', h: 'ㄏ', j: 'ㄐ', q: 'ㄑ', x: 'ㄒ',
  zh: 'ㄓ', ch: 'ㄔ', sh: 'ㄕ', r: 'ㄖ', z: 'ㄗ', c: 'ㄘ', s: 'ㄙ',
}
const ZY_FINAL: Record<string, string> = {
  a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ',
  an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', ong: 'ㄨㄥ', er: 'ㄦ',
  i: 'ㄧ', ia: 'ㄧㄚ', io: 'ㄧㄛ', ie: 'ㄧㄝ', iao: 'ㄧㄠ', iu: 'ㄧㄡ', ian: 'ㄧㄢ',
  in: 'ㄧㄣ', iang: 'ㄧㄤ', ing: 'ㄧㄥ', iong: 'ㄩㄥ',
  u: 'ㄨ', ua: 'ㄨㄚ', uo: 'ㄨㄛ', uai: 'ㄨㄞ', ui: 'ㄨㄟ', uan: 'ㄨㄢ',
  un: 'ㄨㄣ', uang: 'ㄨㄤ', ueng: 'ㄨㄥ',
  ü: 'ㄩ', üe: 'ㄩㄝ', üan: 'ㄩㄢ', ün: 'ㄩㄣ',
}
// y/w spellings rewritten to their underlying finals.
const YW: Record<string, string> = {
  yi: 'i', ya: 'ia', yo: 'io', ye: 'ie', yao: 'iao', you: 'iu', yan: 'ian',
  yin: 'in', yang: 'iang', ying: 'ing', yong: 'iong',
  wu: 'u', wa: 'ua', wo: 'uo', wai: 'uai', wei: 'ui', wan: 'uan', wen: 'un',
  wang: 'uang', weng: 'ueng', yu: 'ü', yue: 'üe', yuan: 'üan', yun: 'ün',
}
const BUZZING = new Set(['zhi', 'chi', 'shi', 'ri', 'zi', 'ci', 'si'])
const ZY_TONE = ['', '', 'ˊ', 'ˇ', 'ˋ', '']

export function syllableToZhuyin(base: string, tone: Tone, erhua = false): string {
  let body: string
  if (BUZZING.has(base)) {
    body = ZY_INITIAL[base.slice(0, -1)]
  } else if (YW[base] || ZY_FINAL[base]) {
    body = ZY_FINAL[YW[base] ?? base]
  } else {
    const ini = INITIALS.find((i) => base.startsWith(i))
    let fin = ini ? base.slice(ini.length) : base
    if (ini && 'jqx'.includes(ini) && fin.startsWith('u')) fin = 'ü' + fin.slice(1)
    // bo/po/mo/fo are written with ㄛ alone.
    const f = ZY_FINAL[fin]
    if (!ini || !f) return base
    body = ZY_INITIAL[ini] + f
  }
  const marked = tone === 5 ? '˙' + body : body + ZY_TONE[tone]
  return erhua ? marked + 'ㄦ' : marked
}

export function toZhuyin(text: string): string {
  let out = ''
  let prevSyllable = false
  for (const t of parsePinyin(text)) {
    if (t.kind === 'syllable') {
      if (prevSyllable) out += ' '
      out += syllableToZhuyin(t.base, t.tone, t.erhua)
      prevSyllable = true
    } else if (t.text === "'" || t.text === '’') {
      // Syllable-separating apostrophe (nǚ'ér): becomes a plain space.
    } else {
      out += t.text
      prevSyllable = false
    }
  }
  return out
}

const MARKS: Record<string, string> = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' }

/** Removes tone marks, keeping letter case. */
export function stripTones(text: string): string {
  return [...text].map((ch) => {
    const t = TONED[ch]
    if (!t) return ch
    return ch === ch.toUpperCase() && ch !== ch.toLowerCase() ? t[0].toUpperCase() : t[0]
  }).join('')
}

/** Which letter of a toneless syllable carries the tone mark. */
function markIndex(base: string): number {
  for (const v of ['a', 'e']) if (base.includes(v)) return base.indexOf(v)
  if (base.includes('ou')) return base.indexOf('o')
  for (let i = base.length - 1; i >= 0; i--) if ('iouü'.includes(base[i])) return i
  return -1
}

/** Rewrites a syllable's written form with a different tone. */
export function retone(text: string, base: string, tone: Tone): string {
  const plain = [...stripTones(text)]
  const i = markIndex(base)
  if (tone === 5 || i < 0) return plain.join('')
  const lower = plain[i].toLowerCase()
  const marked = MARKS[lower]?.[tone - 1]
  if (!marked) return plain.join('')
  plain[i] = plain[i] === lower ? marked : marked.toUpperCase()
  return plain.join('')
}

/** Rebuilds a pinyin string with one syllable's tone changed. */
export function withSyllableTone(tokens: PinyinToken[], index: number, tone: Tone): string {
  return tokens.map((t, i) => (i === index && t.kind === 'syllable' ? retone(t.text, t.base, tone) : t.text)).join('')
}
