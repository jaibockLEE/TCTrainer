// Converts CC-CEDICT (https://cc-cedict.org/wiki/, CC BY-SA 4.0, published by MDBG) into the compact file the Camera tool
// reads: app/public/cedict/cedict-<date>.txt (one line per reading: traditional<TAB>pinyin with tone numbers<TAB>senses joined
// by "/"), keeping CC-CEDICT's licence header at the top. Run by hand when you want a newer dictionary:
//   node app/scripts/build-cedict.mjs                 downloads the current export from mdbg.net
//   node app/scripts/build-cedict.mjs <file.txt.gz>   converts a file you downloaded
// then update CEDICT_FILE in app/src/lib/ocr/cedict.ts and delete the old file. The converted file is an adaptation of
// CC-CEDICT and stays under CC BY-SA 4.0 (see app/public/cedict/README.md); the app code that reads it does not.
//
// Changes made to CC-CEDICT (stated here and in the README, as the licence asks): simplified headwords dropped; entries
// whose traditional form has no Chinese character dropped; at most MAX_SENSES senses kept per reading; "variant of" and
// "used in" only entries kept only when nothing else exists for that headword.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../public/cedict')
const URL_GZ = 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz'
const MAX_SENSES = 4
const CJK = /[㐀-鿿豈-﫿]/
const WEAK = /^(old |archaic |)(variant of|used in|see |also written|abbr\. for|surname |\(old\) variant|erroneous variant)/i

const arg = process.argv[2]
const gz = arg ? readFileSync(arg) : Buffer.from(await (await fetch(URL_GZ)).arrayBuffer())
const text = gunzipSync(gz).toString('utf8')
const lines = text.split(/\r?\n/)
const header = lines.filter((l) => l.startsWith('#'))
const date = (header.find((l) => l.startsWith('#! date=')) ?? '').slice(8, 18) || new Date().toISOString().slice(0, 10)

/** @type {Map<string, {py: string, senses: string[], weak: boolean}[]>} */
const byWord = new Map()
const RE = /^(\S+) (\S+) \[([^\]]*)\] \/(.*)\/$/
for (const l of lines) {
  if (!l || l.startsWith('#')) continue
  const m = RE.exec(l)
  if (!m) continue
  const [, trad, , py, defs] = m
  if (!CJK.test(trad)) continue
  const senses = defs.split('/').map((s) => s.trim()).filter(Boolean)
  const weak = senses.every((s) => WEAK.test(s))
  const list = byWord.get(trad) ?? []
  list.push({ py: py.replace(/u:/g, 'v'), senses: senses.slice(0, MAX_SENSES), weak })
  byWord.set(trad, list)
}

const out = []
for (const [trad, list] of byWord) {
  const strong = list.filter((r) => !r.weak)
  for (const r of strong.length ? strong : list) out.push(`${trad}\t${r.py}\t${r.senses.join('/')}`)
}

mkdirSync(OUT_DIR, { recursive: true })
const name = `cedict-${date}.txt`
const intro = [
  '# Adapted from CC-CEDICT for TC Trainer by app/scripts/build-cedict.mjs: simplified headwords dropped, entries without a',
  `# Chinese character dropped, at most ${MAX_SENSES} senses per reading, variant-only readings dropped when the word has others.`,
  '# This adapted file is licensed under CC BY-SA 4.0, like CC-CEDICT itself. Format: traditional<TAB>pinyin<TAB>senses (/).',
]
writeFileSync(resolve(OUT_DIR, name), [...header, ...intro, ...out].join('\n') + '\n')
const old = readdirSync(OUT_DIR).filter((f) => f.startsWith('cedict-') && f !== name)
console.log(`wrote ${name}: ${out.length} readings of ${byWord.size} words${old.length ? `; old files to delete: ${old.join(', ')}` : ''}`)
