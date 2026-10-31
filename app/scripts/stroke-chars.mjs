// Lists every character of the study words' written forms that has stroke data in
// public/hanzi, sorted, as src/data/strokeChars.json. Runs before `tsc` in `npm run build`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const words = JSON.parse(readFileSync(resolve(root, 'src/data/words.json'), 'utf8'))

// Keep in sync with writtenForm() in src/lib/vocab.ts.
function writtenForm(w) {
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => /[㐀-鿿]/.test(x)) ?? variants[0]
  return v.replace(/（.*?）|\(.*?\)/g, '')
}

const chars = new Set()
for (const w of words) for (const c of writtenForm(w).match(/[㐀-鿿]/g) ?? []) chars.add(c)
const have = [...chars].filter((c) => existsSync(resolve(root, 'public/hanzi', `${c}.json`))).sort()
writeFileSync(resolve(root, 'src/data/strokeChars.json'), JSON.stringify(have) + '\n')
console.log(`${have.length} of ${chars.size} study characters have stroke data`)
