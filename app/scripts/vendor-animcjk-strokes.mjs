// Adds stroke data for study characters that hanzi-writer-data does not have, from the AnimCJK project's Taiwan (zh-Hant)
// set: https://github.com/parsimonhi/animCJK, file graphicsZhHant.txt (same format as Make Me a Hanzi's graphics.txt: SVG
// outlines + medians in a 1024 box, y upwards from -124 to 900, i.e. exactly what Hanzi Writer and hanzi-writer-data use).
// Licence: AnimCJK's "graphics" files are under the Arphic Public License, like hanzi-writer-data (see
// public/hanzi/LICENSE-ARPHIC.txt and public/hanzi/README.md). Run by hand when ANIMCJK_CHARS or the pinned commit change:
//   node app/scripts/vendor-animcjk-strokes.mjs
// then `node app/scripts/build-handwriting.mjs` (the Handwriting tool reads the same files) and bump HANDWRITING_FILE.
//
// Only characters whose exact glyph and Taiwan stroke order AnimCJK has in its zh-Hant set are taken; variants are never
// substituted (嚐 is not 嘗, 溼 is not 濕). 遶 is missing from zh-Hant (only a Japanese form with a two-dot 辶 exists), so it
// stays without stroke data (src/data/noStrokes.ts).
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ANIMCJK_COMMIT = '5bcfadee2ecdea8f87bea22fef6985017b116191'
/** Study characters taken from AnimCJK zh-Hant (keep in sync with public/hanzi/README.md). */
export const ANIMCJK_CHARS = ['嚐', '溼']

/** "M115,586C96,594 60,608 76,571Z" -> "M 115 586 C 96 594 60 608 76 571 Z" (the spacing hanzi-writer-data uses). */
export function normalisePath(d) {
  return d.replace(/([MLQCZ])/gi, ' $1 ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
}

async function main() {
  const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public/hanzi')
  const url = `https://raw.githubusercontent.com/parsimonhi/animCJK/${ANIMCJK_COMMIT}/graphicsZhHant.txt`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const rows = new Map()
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue
    const j = JSON.parse(line)
    if (ANIMCJK_CHARS.includes(j.character)) rows.set(j.character, j)
  }
  for (const ch of ANIMCJK_CHARS) {
    const j = rows.get(ch)
    if (!j) throw new Error(`AnimCJK zh-Hant has no ${ch}`)
    if (j.strokes.length !== j.medians.length) throw new Error(`${ch}: ${j.strokes.length} strokes but ${j.medians.length} medians`)
    const data = { strokes: j.strokes.map(normalisePath), medians: j.medians }
    writeFileSync(resolve(out, `${ch}.json`), JSON.stringify(data))
    console.log(`${ch}: ${data.strokes.length} strokes`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
