// Lists each book's downloadable files (audio and stroke data) with their
// size and content hash, for the per-book offline downloads.
// Writes public/books.json. Runs automatically before `vite build`.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pub = resolve(root, 'public')
const words = JSON.parse(readFileSync(resolve(root, 'src/data/words.json'), 'utf8'))
const CJK = /[㐀-鿿]/g

// Keep in sync with writtenForm() in src/lib/vocab.ts.
function writtenForm(w) {
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => /[㐀-鿿]/.test(x)) ?? variants[0]
  return v.replace(/（.*?）|\(.*?\)/g, '')
}

const fileInfo = new Map()
/** [url, revision, bytes] for a file in public/, or null if it doesn't exist. */
function info(url) {
  if (!fileInfo.has(url)) {
    const path = resolve(pub, url)
    if (!existsSync(path)) fileInfo.set(url, null)
    else {
      let body = readFileSync(path)
      // Windows checkouts turn text files into CRLF; hash and size them as the LF files the
      // deployed (Linux) build serves, so books.json comes out the same on every machine.
      if (url.endsWith('.json')) body = Buffer.from(body.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
      // md5, like the service worker's revisions, so files can be matched across versions.
      fileInfo.set(url, [url, createHash('md5').update(body).digest('hex'), body.length])
    }
  }
  return fileInfo.get(url)
}

const lessonDir = resolve(pub, 'lessons')
const lessonFiles = existsSync(lessonDir) ? readdirSync(lessonDir).filter((f) => /^\d+-\d+\.json$/.test(f)) : []

const books = [...new Set(words.map((w) => w.book))].sort((a, b) => a - b).map((book) => {
  const mine = words.filter((w) => w.book === book)
  const urls = new Set()
  for (const w of mine) {
    urls.add(`audio/${w.repeatOf ?? w.id}.mp3`)
    for (const c of writtenForm(w).match(CJK) ?? []) urls.add(`hanzi/${c}.json`)
  }
  // Guided lessons: each lesson's JSON and its audio tracks.
  let lessons = 0
  for (const f of lessonFiles) {
    if (!f.startsWith(`${book}-`)) continue
    urls.add(`lessons/${f}`)
    lessons++
    for (const t of Object.values(JSON.parse(readFileSync(resolve(pub, 'lessons', f), 'utf8')).audio?.tracks ?? {})) urls.add(t.src)
  }
  const files = [...urls].map(info).filter(Boolean)
  return { book, words: mine.length, lessons, bytes: files.reduce((n, f) => n + f[2], 0), files }
})

writeFileSync(resolve(pub, 'books.json'), JSON.stringify({ books }) + '\n')
for (const b of books) console.log(`Book ${b.book}: ${b.files.length} files (${b.lessons} guided lessons), ${(b.bytes / 1048576).toFixed(1)} MB`)
