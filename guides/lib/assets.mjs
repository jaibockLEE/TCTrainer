// The media files that guides.json points at, and the names they get as assets of the `guides-latest` release.
// Shared by guides/publish.mjs (upload) and the CI deploy job (download; see .github/workflows/ci.yml).
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { OUT } from './env.mjs'
import { LANGS, outFor } from './lang.mjs'

export const TAG = 'guides-latest'

/**
 * Release asset name for a published path such as /help/pdf/first-lesson.pdf: asset names are flat, so `/` becomes `--`
 * (/help/zh-TW/pdf/x.pdf is zh-TW--pdf--x.pdf). The deploy turns every `--` back into a folder (scripts/ship.mjs).
 */
export const assetName = (helpPath) => helpPath.replace(/^\/help\//, '').replace(/\//g, '--')

/** The manifests of every language that has been generated (English first). */
export function manifests() {
  return LANGS.map((l) => outFor(l).manifest).filter((f) => existsSync(f)).map((f) => JSON.parse(readFileSync(f, 'utf8')))
}

/** Every media file the manifest(s) point at: [{ name, file }], sorted. Accepts one manifest or a list. */
export function expectedAssets(manifest) {
  const paths = new Set()
  for (const m of [].concat(manifest)) {
    for (const g of m.guides) {
      if (g.video) for (const p of [g.video.src, g.video.captions, g.video.poster]) paths.add(p)
      paths.add(g.pdf)
    }
    for (const b of m.booklets) paths.add(b.pdf)
  }
  return [...paths].sort().map((p) => ({ name: assetName(p), file: resolve(OUT, p.replace(/^\/help\//, '')) }))
}
