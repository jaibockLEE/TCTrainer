// Builds src/data/charSounds.json: every character that appears in the vocabulary and the lessons,
// with its toneless pinyin readings (most common first). Used by lib/speechMatch.ts to give
// half credit to a sound-alike character when speech recognition picks a homophone.
// Run: node scripts/build-char-sounds.mjs   (from app/)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const CJK = /^[㐀-䶿一-鿿]$/
const toneless = (p) => p.toLowerCase().replace(/[üǖǘǚǜ]/g, 'v').normalize('NFD').replace(/[̀-ͯ]/g, '')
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

const clean = (h, p) => {
  const chars = [...h.replace(/\s/g, '')].filter((c) => CJK.test(c))
  const letters = toneless(p).replace(/[^a-zv]/g, ' ').trim()
  return { chars, letters }
}

// Valid syllables: from the single-character entries.
const valid = new Set()
for (const [h, p] of items) {
  const { chars, letters } = clean(h, p)
  if (chars.length === 1 && h.length === 1 && /^[a-zv]+$/.test(letters)) valid.add(letters)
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

const counts = new Map() // char -> Map(reading -> n)
const add = (c, r) => {
  const m = counts.get(c) ?? new Map()
  m.set(r, (m.get(r) ?? 0) + 1)
  counts.set(c, m)
}
for (const [h, p] of items) {
  const { chars, letters } = clean(h, p)
  if (!chars.length || !letters) continue
  const spaced = letters.split(/\s+/)
  const sylls = spaced.length === chars.length ? spaced : split(letters.replace(/\s+/g, ''), chars.length)
  if (sylls && sylls.length === chars.length) chars.forEach((c, i) => add(c, sylls[i]))
  else if (process.env.DEBUG) console.log('skip', h, p)
}

const out = {}
for (const c of [...counts.keys()].sort()) {
  const r = [...counts.get(c)].sort((a, b) => b[1] - a[1])
  // Drop stray readings caused by an odd syllable split (rare compared with the main reading).
  out[c] = r.filter(([, n]) => n >= Math.max(1, r[0][1] * 0.15)).map(([x]) => x).join(' ')
}
writeFileSync('src/data/charSounds.json', JSON.stringify(out) + '\n')
console.log(`${Object.keys(out).length} characters, ${valid.size} syllables`)
