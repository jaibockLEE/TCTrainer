// Loads the Handwriting tool's character shapes (public/handwriting/<HANDWRITING_FILE>, made by app/scripts/build-handwriting.mjs
// from hanzi-writer-data and AnimCJK, Arphic Public License). Fetched the first time the tool opens, then kept by the service worker
// (cache "tools-media-v1", src/sw.ts) for offline use. Bumping it: update HANDWRITING_FILE and delete the old file.
import { parseShapes, type Shape } from './match'

export const HANDWRITING_FILE = 'strokes-2.0.1-acjk2.txt'

let shapes: Promise<Shape[]> | null = null

/** The shapes, loaded once per app session (rejects when offline before the first download). */
export function loadShapes(): Promise<Shape[]> {
  return (shapes ??= fetch(`${import.meta.env.BASE_URL}handwriting/${HANDWRITING_FILE}`)
    .then((r) => { if (!r.ok) throw new Error(`handwriting ${r.status}`); return r.text() })
    .then(parseShapes)
    .catch((e) => { shapes = null; throw e }))
}
