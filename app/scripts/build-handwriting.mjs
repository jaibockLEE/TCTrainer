// Builds the Handwriting tool's character shapes: app/public/handwriting/strokes-<hanzi-writer-data version>-<EXTRA_TAG>.txt,
// from the stroke medians (centre lines) in hanzi-writer-data (Make Me a Hanzi data, Arphic Public License: see
// LICENSE-ARPHIC.txt next to the output) plus the AnimCJK zh-Hant characters in public/hanzi (ANIMCJK_CHARS in
// vendor-animcjk-strokes.mjs, same licence). Run by hand after updating hanzi-writer-data, the AnimCJK characters or the
// dictionary (bump EXTRA_TAG when the AnimCJK characters change):
//   node app/scripts/build-handwriting.mjs
// then update HANDWRITING_FILE in app/src/lib/handwriting/data.ts and delete the old file.
//
// Characters kept: those with stroke data that are a Traditional Chinese headword in the converted CC-CEDICT file (so
// simplified-only forms such as 们 are left out) or that the books teach. They are listed most common first, judging
// "common" by how many dictionary words use the character (book characters first of all), and the order is the tie-breaker
// when two characters look alike.
//
// One line per character: hanzi<TAB>stroke stroke ...; each stroke is POINTS points along its centre line, evenly spaced,
// each point two letters of ALPHABET (x then y, 0..63 in a 1024-unit box, y downwards).
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANIMCJK_CHARS } from './vendor-animcjk-strokes.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DATA = resolve(APP, 'node_modules/hanzi-writer-data')
/** Names the AnimCJK additions in the file name, so a changed set gets a new URL (the service worker keeps files by URL). */
const EXTRA_TAG = 'acjk2'
const OUT_DIR = resolve(APP, 'public/handwriting')
export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const POINTS = 8
const CJK = /[㐀-鿿豈-﫿]/g

const version = JSON.parse(readFileSync(resolve(DATA, 'package.json'), 'utf8')).version
const cedictName = readdirSync(resolve(APP, 'public/cedict')).find((f) => /^cedict-.*\.txt$/.test(f))
const cedict = readFileSync(resolve(APP, 'public/cedict', cedictName), 'utf8')

// How many dictionary words use each character (a stand-in for how common it is), and the single-character headwords.
const uses = new Map()
const headwords = new Set()
for (const line of cedict.split(/\r?\n/)) {
  if (!line || line.startsWith('#')) continue
  const trad = line.split('\t')[0]
  const chars = trad.match(CJK) ?? []
  if ([...trad].length === 1 && chars.length === 1) headwords.add(trad)
  for (const c of new Set(chars)) uses.set(c, (uses.get(c) ?? 0) + 1)
}
const bookChars = new Set(JSON.parse(readFileSync(resolve(APP, 'src/data/strokeChars.json'), 'utf8')))

/** Evenly spaced points along a polyline. */
function resample(pts, n) {
  const d = [0]
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const total = d[d.length - 1]
  if (total === 0) return Array.from({ length: n }, () => pts[0])
  const out = []
  let j = 0
  for (let k = 0; k < n; k++) {
    const t = (total * k) / (n - 1)
    while (j < pts.length - 2 && d[j + 1] < t) j++
    const seg = d[j + 1] - d[j] || 1
    const f = Math.min(1, Math.max(0, (t - d[j]) / seg))
    out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f])
  }
  return out
}
// hanzi-writer coordinates: x 0..1024, y upwards from -124 to 900.
const q = (v) => ALPHABET[Math.max(0, Math.min(63, Math.round((v / 1024) * 63)))]

const rows = []
const sources = [
  ...readdirSync(DATA).filter((f) => f.endsWith('.json') && f !== 'package.json').map((f) => resolve(DATA, f)),
  // Characters hanzi-writer-data lacks, from AnimCJK (app/scripts/vendor-animcjk-strokes.mjs).
  ...ANIMCJK_CHARS.filter((c) => !existsSync(resolve(DATA, `${c}.json`))).map((c) => resolve(APP, 'public/hanzi', `${c}.json`)),
]
for (const path of sources) {
  const ch = basename(path).slice(0, -5)
  if ([...ch].length !== 1 || !(headwords.has(ch) || bookChars.has(ch))) continue
  const { medians } = JSON.parse(readFileSync(path, 'utf8'))
  if (!medians?.length) continue
  const strokes = medians.map((m) => resample(m.map(([x, y]) => [x, 900 - y]), POINTS).map(([x, y]) => q(x) + q(y)).join(''))
  rows.push({ ch, rank: (bookChars.has(ch) ? 1e6 : 0) + (uses.get(ch) ?? 0), line: `${ch}\t${strokes.join(' ')}` })
}
rows.sort((a, b) => b.rank - a.rank || (a.ch < b.ch ? -1 : 1))

mkdirSync(OUT_DIR, { recursive: true })
const name = `strokes-${version}-${EXTRA_TAG}.txt`
const header = [
  `# TC Trainer handwriting shapes, ${rows.length} characters, ${POINTS} points per stroke (see app/scripts/build-handwriting.mjs).`,
  '# Made from hanzi-writer-data (Make Me a Hanzi) and AnimCJK (zh-Hant), Arphic Public License: see LICENSE-ARPHIC.txt.',
]
writeFileSync(resolve(OUT_DIR, name), [...header, ...rows.map((r) => r.line)].join('\n') + '\n')
const lic = resolve(APP, 'public/hanzi/LICENSE-ARPHIC.txt')
if (existsSync(lic)) copyFileSync(lic, resolve(OUT_DIR, 'LICENSE-ARPHIC.txt'))
console.log(`${name}: ${rows.length} characters`)
