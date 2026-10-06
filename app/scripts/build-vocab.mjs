// Converts every book's word list (sources/BookN_corrected.csv, or BookN.csv
// if it hasn't been corrected yet) into src/data/words.json.
// Run with: npm run vocab
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sources = resolve(root, '../sources')
const out = resolve(root, 'src/data/words.json')

function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some((f) => f !== '')) rows.push(row)
      row = []
    } else field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

const books = [...new Set(readdirSync(sources).map((f) => f.match(/^Book(\d+)(_corrected)?\.csv$/)?.[1]).filter(Boolean))]
  .map(Number)
  .sort((a, b) => a - b)

const seen = new Map()
const words = []
for (const book of books) {
  const corrected = resolve(sources, `Book${book}_corrected.csv`)
  const file = existsSync(corrected) ? corrected : resolve(sources, `Book${book}.csv`)
  if (file !== corrected) console.warn(`Book ${book}: no corrected list yet, using ${file}`)
  const [header, ...data] = parseCsv(readFileSync(file, 'utf8').replace(/^﻿/, ''))
  const col = (name) => header.indexOf(name)
  for (const r of data) {
    const hanzi = r[col('Traditional Characters')].trim()
    const pinyin = r[col('Pinyin')].trim()
    const english = r[col('English')].trim()
    const lesson = Number(r[col('Lesson')])
    const order = Number(r[col('Order')])
    const id = `b${book}-${lesson}-${order}`
    const word = { id, book, lesson, order, hanzi, pinyin, english }
    const pos = col('Part of Speech') >= 0 ? r[col('Part of Speech')]?.trim() : ''
    if (pos) word.pos = pos
    // A word repeated verbatim later (same characters, pinyin and meaning) shares the earlier word's cards.
    const key = `${hanzi}|${pinyin}|${english}`
    if (seen.has(key)) word.repeatOf = seen.get(key)
    else seen.set(key, id)
    words.push(word)
  }
  console.log(`Book ${book}: ${data.length} words from ${file}`)
}

writeFileSync(out, JSON.stringify(words, null, 1) + '\n')
console.log(`Wrote ${words.length} words to ${out}`)

// Bundle stroke data for every character so handwriting works offline.
const strokesSrc = resolve(root, 'node_modules/hanzi-writer-data')
const strokesOut = resolve(root, 'public/hanzi')
mkdirSync(strokesOut, { recursive: true })
const chars = new Set()
for (const w of words) {
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => /[㐀-鿿]/.test(x)) ?? variants[0]
  for (const c of v.replace(/（.*?）|\(.*?\)/g, '').match(/[㐀-鿿]/g) ?? []) chars.add(c)
}
const missing = []
for (const c of chars) {
  const file = resolve(strokesSrc, `${c}.json`)
  if (existsSync(file)) copyFileSync(file, resolve(strokesOut, `${c}.json`))
  else missing.push(c)
}
console.log(`Copied stroke data for ${chars.size - missing.length} characters to public/hanzi/`)
if (missing.length) console.warn(`No stroke data for: ${missing.join(' ')}`)
