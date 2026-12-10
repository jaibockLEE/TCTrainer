// Builds src/data/charSounds.json: every character that appears in the vocabulary and the lessons,
// with its pinyin readings, each written toneless + tone digit (1-4, 5 = neutral), e.g. "wan3".
// Readings are grouped by toneless syllable, most common first. Used by lib/speechMatch.ts: a heard
// character with the same toned reading as the target is an exact homophone (counted as heard), one
// with only the same toneless sound gets half credit (sound-alike).
// Run: node scripts/build-char-sounds.mjs   (from app/)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const CJK = /^[㐀-䶿一-鿿]$/
const items = [] // [hanzi, pinyin]

for (const w of JSON.parse(readFileSync('src/data/words.json', 'utf8'))) {
  const hs = w.hanzi.split('/').map((s) => s.trim())
  const ps = w.pinyin.split('/').map((s) => s.trim())
  hs.forEach((h, i) => items.push([h.replace(/（.*?）|\(.*?\)/g, ''), (ps[i] ?? ps[0]).replace(/（.*?）|\(.*?\)/g, '')]))
}
for (const f of readdirSync('public/lessons').filter((f) => f.endsWith('.json') && f !== 'index.json')) {
  const lesson = JSON.parse(readFileSync(`public/lessons/${f}`, 'utf8'))
  for (const d of lesson.dialogues ?? []) for (const l of d.lines) for (const s of l.segs ?? []) items.push([s.h, s.p ?? ''])
}

// One pinyin character -> [base letter or ' ', tone 0-4]. Precomposed (NFC) input keeps one letter per character.
const TONE_MARKS = { '̄': 1, '́': 2, '̌': 3, '̀': 4 }
const letterOf = (ch) => {
  const d = ch.toLowerCase().normalize('NFD')
  const base = d[0] === 'u' && d.includes('̈') ? 'v' : d[0]
  let tone = 0
  for (const m of d.slice(1)) if (TONE_MARKS[m]) tone = TONE_MARKS[m]
  return /^[a-zv]$/.test(base) ? [base, tone] : [' ', 0]
}

// letters: toneless pinyin, non-letters as spaces; tones[i]: the tone mark on letters[i] (0 = none).
const clean = (h, p) => {
  const chars = [...h.replace(/\s/g, '')].filter((c) => CJK.test(c))
  const pairs = [...p.normalize('NFC')].map(letterOf)
  return { chars, letters: pairs.map(([l]) => l).join(''), tones: pairs.map(([, t]) => t) }
}

// Valid syllables: from the single-character entries.
const valid = new Set()
for (const [h, p] of items) {
  const { chars, letters } = clean(h, p)
  const l = letters.trim()
  if (chars.length === 1 && h.length === 1 && /^[a-zv]+$/.test(l)) valid.add(l)
}
// Every plausible syllable (initial + final; over-generating is harmless because splitting
// prefers the longest syllable), so multi-character items can be cut into one syllable per character.
const initials = ['', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'zh', 'ch', 'sh', 'r', 'z', 'c', 's', 'y', 'w']
const finals = ['a', 'o', 'e', 'i', 'u', 'v', 'ai', 'ei', 'ao', 'ou', 'an', 'en', 'ang', 'eng', 'ong', 'er', 'ia', 'ie', 'iao', 'iu', 'ian', 'in', 'iang', 'ing', 'iong',
  'ua', 'uo', 'uai', 'ui', 'uan', 'un', 'uang', 've', 'van', 'vn', 'ue', 'ng']
for (const i of initials) for (const f of finals) valid.add(i + f)

function split(str, n) {
  const memo = new Map()
  const go = (i, left) => {
    if (i === str.length) return left === 0 ? [] : null
    if (left === 0) return null
    const key = `${i}:${left}`
    if (memo.has(key)) return memo.get(key)
    let out = null
    for (let len = Math.min(6, str.length - i); len >= 1 && !out; len--) {
      const s = str.slice(i, i + len)
      if (!valid.has(s)) continue
      const rest = go(i + len, left - 1)
      if (rest) out = [s, ...rest]
    }
    memo.set(key, out)
    return out
  }
  return go(0, n)
}

// A syllable's tone: the tone mark inside it, 5 (neutral) when it has none.
const toneOf = (tones) => tones.find((t) => t > 0) ?? 5

const counts = new Map() // char -> Map(toned reading such as "wan3" -> n)
const add = (c, r) => {
  const m = counts.get(c) ?? new Map()
  m.set(r, (m.get(r) ?? 0) + 1)
  counts.set(c, m)
}
for (const [h, p] of items) {
  const { chars, letters, tones } = clean(h, p)
  if (!chars.length || !letters.trim()) continue
  const spaced = [...letters.matchAll(/[a-zv]+/g)].map((m) => [m[0], tones.slice(m.index, m.index + m[0].length)])
  let sylls = null
  if (spaced.length === chars.length) sylls = spaced.map(([x, t]) => x + toneOf(t))
  else {
    const flatTones = spaced.flatMap(([, t]) => t)
    const parts = split(spaced.map(([x]) => x).join(''), chars.length)
    if (parts) {
      let at = 0
      sylls = parts.map((x) => {
        const t = toneOf(flatTones.slice(at, at + x.length))
        at += x.length
        return x + t
      })
    }
  }
  if (sylls && sylls.length === chars.length) chars.forEach((c, i) => add(c, sylls[i]))
  else if (process.env.DEBUG) console.log('skip', h, p)
}

const out = {}
for (const c of [...counts.keys()].sort()) {
  const groups = new Map() // toneless -> Map(toned -> n)
  for (const [x, n] of counts.get(c)) {
    const base = x.slice(0, -1)
    const g = groups.get(base) ?? new Map()
    g.set(x, n)
    groups.set(base, g)
  }
  const sum = (g) => [...g.values()].reduce((a, b) => a + b, 0)
  const r = [...groups].map(([base, g]) => [base, g, sum(g)]).sort((a, b) => b[2] - a[2])
  // Drop stray readings caused by an odd syllable split (rare compared with the main reading).
  const kept = r.filter(([, , n]) => n >= Math.max(1, r[0][2] * 0.15))
  // Within one syllable keep every tone except a rare stray (a typo in a single entry).
  out[c] = kept.flatMap(([, g]) => {
    const byUse = [...g].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    return byUse.filter(([, n]) => n >= Math.max(1, byUse[0][1] * 0.1)).map(([x]) => x)
  }).join(' ')
}
// The books give a character's reading as it is taught in Taiwan, and only the readings their words use (和 is "hàn" there,
// never "hé"). Speech recognition can hear any standard reading, so every character also gets its other dictionary
// readings from CC-CEDICT (single-character entries), after the book's own: 盒 hé heard as 和 hé is then an exact
// homophone. Only the characters the app already has are extended, so the file stays small.
const cedictFile = readdirSync('public/cedict').find((f) => /^cedict-.*\.txt$/.test(f))
if (cedictFile) {
  const dict = new Map() // char -> toned readings in dictionary order
  for (const line of readFileSync(`public/cedict/${cedictFile}`, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const [h, p] = line.split('\t')
    if (!h || [...h].length !== 1 || !out[h] || !p) continue
    const r = p.trim().toLowerCase().replace(/u:/g, 'v')
    if (!/^[a-zv]+[1-5]$/.test(r)) continue
    const list = dict.get(h) ?? []
    if (!list.includes(r)) list.push(r)
    dict.set(h, list)
  }
  // Speech recognition also writes characters the books never use (a homophone it prefers). The commonest characters (by
  // how many dictionary words contain them) get their dictionary readings too, so such a character can still be matched.
  const COMMON = 4000
  const lines = readFileSync(`public/cedict/${cedictFile}`, 'utf8').split(/\r?\n/)
  const uses = new Map()
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue
    for (const c of new Set(line.split('\t')[0])) if (CJK.test(c)) uses.set(c, (uses.get(c) ?? 0) + 1)
  }
  const common = new Set([...uses].sort((a, b) => b[1] - a[1]).slice(0, COMMON).map(([c]) => c))
  // Variant spellings of characters the app knows ("唸: variant of 念[nian4]"): recognisers in Taiwan often write the
  // variant (唸書 for the book's 念書), so it needs its readings even when it is rare in the dictionary.
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue
    const [h, , senses] = line.split('\t')
    const m = /variant of ([^\s[|/]+)/.exec(senses ?? '')
    if (h && [...h].length === 1 && m && [...m[1]].some((c) => out[c] || common.has(c))) common.add(h)
  }
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue
    const [h, p] = line.split('\t')
    if (!h || [...h].length !== 1 || out[h] || !common.has(h) || !p) continue
    const r = p.trim().toLowerCase().replace(/u:/g, 'v')
    if (!/^[a-zv]+[1-5]$/.test(r)) continue
    const list = dict.get(h) ?? []
    if (!list.includes(r)) list.push(r)
    dict.set(h, list)
  }
  for (const c of dict.keys()) if (!out[c]) out[c] = ''
  let added = 0
  for (const [c, extra] of dict) {
    const have = out[c] ? out[c].split(' ') : []
    const more = extra.filter((r) => !have.includes(r))
    if (more.length) { out[c] = [...have, ...more].join(' '); added += more.length }
  }
  console.log(`+${added} dictionary readings from ${cedictFile}`)
}
writeFileSync('src/data/charSounds.json', JSON.stringify(out) + '\n')
console.log(`${Object.keys(out).length} characters, ${valid.size} syllables`)
