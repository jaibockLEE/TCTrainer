// The media files that guides.json points at, and the names they get as assets of the `guides-latest` release.
// Shared by guides/publish.mjs (upload) and the CI deploy job (download; see .github/workflows/ci.yml).
import { resolve } from 'node:path'
import { OUT } from './env.mjs'

export const TAG = 'guides-latest'

/** Release asset name for a published path such as /help/pdf/first-lesson.pdf: asset names are flat, so `/` becomes `--`. */
export const assetName = (helpPath) => helpPath.replace(/^\/help\//, '').replace(/\//g, '--')

/** Every media file the manifest points at: [{ name, file }], sorted. */
export function expectedAssets(manifest) {
  const paths = new Set()
  for (const g of manifest.guides) {
    if (g.video) for (const p of [g.video.src, g.video.captions, g.video.poster]) paths.add(p)
    paths.add(g.pdf)
  }
  for (const b of manifest.booklets) paths.add(b.pdf)
  return [...paths].sort().map((p) => ({ name: assetName(p), file: resolve(OUT, p.replace(/^\/help\//, '')) }))
}
