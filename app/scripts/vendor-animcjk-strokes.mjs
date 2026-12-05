// Adds stroke data for study characters that hanzi-writer-data does not have, from the AnimCJK project's Taiwan (zh-Hant)
// set: https://github.com/parsimonhi/animCJK, file graphicsZhHant.txt (same format as Make Me a Hanzi's graphics.txt: SVG
// outlines + medians in a 1024 box, y upwards from -124 to 900, i.e. exactly what Hanzi Writer and hanzi-writer-data use).
// Licence: AnimCJK's "graphics" files are under the Arphic Public License, like hanzi-writer-data (see
// public/hanzi/LICENSE-ARPHIC.txt and public/hanzi/README.md). Run by hand when ANIMCJK_CHARS, COMPOSED or the pinned commit
// change:
//   node app/scripts/vendor-animcjk-strokes.mjs
// then `node app/scripts/build-handwriting.mjs` (the Handwriting tool reads the same files) and bump HANDWRITING_FILE.
//
// Only characters whose exact glyph and Taiwan stroke order AnimCJK has in its zh-Hant set are taken; variants are never
// substituted (嚐 is not 嘗, 溼 is not 濕). 遶 is missing from zh-Hant (only a Japanese form with a two-dot 辶 exists), so it
// is assembled from two zh-Hant characters (COMPOSED, approved by the owner): the 堯 of 繞 (its 12 strokes after the 糹),
// scaled and moved into the place of the 袁 in 遠, then the Taiwan 辶 of 遠 (4 strokes, single dot). Taiwan order for 辶
// characters, as AnimCJK zh-Hant writes 遠, 這 and 道: the inner part first, then 辶. 12 + 4 = 16 strokes, the Taiwan count.
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ANIMCJK_COMMIT = '5bcfadee2ecdea8f87bea22fef6985017b116191'
/** Study characters taken from AnimCJK zh-Hant (keep in sync with public/hanzi/README.md). */
export const ANIMCJK_CHARS = ['嚐', '溼', '遶']

const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i)

/**
 * Characters assembled from parts of zh-Hant characters, in writing order. A part with `fit` is scaled (keeping its shape
 * within MAX_STRETCH) and moved so its bounding box sits centred in the bounding box of strokes `fit.strokes` of `fit.from`.
 */
export const COMPOSED = {
  遶: [
    { from: '繞', strokes: range(6, 18), fit: { from: '遠', strokes: range(0, 10) } }, // 堯 into the place of 袁
    { from: '遠', strokes: range(10, 14) }, // 辶: dot, horizontal-turn, the turning vertical, the long 捺
  ],
}
/** How much more a fitted part may be stretched in one direction than in the other (1.1 = 10%). */
export const MAX_STRETCH = 1.1

/** "M115,586C96,594 60,608 76,571Z" -> "M 115 586 C 96 594 60 608 76 571 Z" (the spacing hanzi-writer-data uses). */
export function normalisePath(d) {
  return d.replace(/([MLQCZ])/gi, ' $1 ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Bounding box [x0, y0, x1, y1] of stroke outlines (every path coordinate, control points included). */
export function bbox(paths) {
  const b = [Infinity, Infinity, -Infinity, -Infinity]
  for (const d of paths) {
    const n = d.match(/-?\d+(?:\.\d+)?/g).map(Number)
    for (let i = 0; i + 1 < n.length; i += 2) {
      b[0] = Math.min(b[0], n[i]); b[1] = Math.min(b[1], n[i + 1]); b[2] = Math.max(b[2], n[i]); b[3] = Math.max(b[3], n[i + 1])
    }
  }
  return b
}

/** The map x -> x * sx + dx, y -> y * sy + dy that puts box `src` centred in box `dst`, one side stretched at most `maxStretch`. */
export function fitTransform(src, dst, maxStretch = MAX_STRETCH) {
  const fx = (dst[2] - dst[0]) / (src[2] - src[0]), fy = (dst[3] - dst[1]) / (src[3] - src[1])
  const s = Math.min(fx, fy)
  const sx = Math.min(fx, s * maxStretch), sy = Math.min(fy, s * maxStretch)
  return { sx, sy, dx: (dst[0] + dst[2]) / 2 - ((src[0] + src[2]) / 2) * sx, dy: (dst[1] + dst[3]) / 2 - ((src[1] + src[3]) / 2) * sy }
}

/** Applies the map to a normalised absolute M/L/Q/C/Z path (coordinates in x y pairs), rounding to whole units. */
export function transformPath(d, t) {
  if (/[^MLQCZ\d. -]/.test(d)) throw new Error(`unexpected path data in ${d}`)
  let i = 0
  return d.replace(/-?\d+(?:\.\d+)?/g, (v) => String(Math.round(i++ % 2 === 0 ? Number(v) * t.sx + t.dx : Number(v) * t.sy + t.dy)))
}
export const transformMedian = (m, t) => m.map(([x, y]) => [Math.round(x * t.sx + t.dx), Math.round(y * t.sy + t.dy)])

/** Builds a COMPOSED character from the zh-Hant rows (Map character -> { strokes (normalised), medians }). */
export function compose(parts, rows) {
  const strokes = [], medians = []
  for (const p of parts) {
    const src = rows.get(p.from)
    if (!src) throw new Error(`AnimCJK zh-Hant has no ${p.from}`)
    let t = { sx: 1, sy: 1, dx: 0, dy: 0 }
    if (p.fit) {
      const target = rows.get(p.fit.from)
      if (!target) throw new Error(`AnimCJK zh-Hant has no ${p.fit.from}`)
      t = fitTransform(bbox(p.strokes.map((i) => src.strokes[i])), bbox(p.fit.strokes.map((i) => target.strokes[i])))
      console.log(`  ${p.from} strokes ${p.strokes[0]}-${p.strokes.at(-1)} -> x*${t.sx.toFixed(4)}+${t.dx.toFixed(1)}, y*${t.sy.toFixed(4)}+${t.dy.toFixed(1)}`)
    }
    for (const i of p.strokes) {
      if (!src.strokes[i] || !src.medians[i]) throw new Error(`${p.from} has no stroke ${i}`)
      strokes.push(transformPath(src.strokes[i], t))
      medians.push(transformMedian(src.medians[i], t))
    }
  }
  return { strokes, medians }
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
    if (j.strokes.length !== j.medians.length) throw new Error(`${j.character}: ${j.strokes.length} strokes but ${j.medians.length} medians`)
    rows.set(j.character, { strokes: j.strokes.map(normalisePath), medians: j.medians })
  }
  for (const ch of ANIMCJK_CHARS) {
    const data = COMPOSED[ch] ? compose(COMPOSED[ch], rows) : rows.get(ch)
    if (!data) throw new Error(`AnimCJK zh-Hant has no ${ch}`)
    writeFileSync(resolve(out, `${ch}.json`), JSON.stringify(data))
    console.log(`${ch}: ${data.strokes.length} strokes${COMPOSED[ch] ? ' (composed)' : ''}`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
