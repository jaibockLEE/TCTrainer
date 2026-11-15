// The Camera tool's text reader: Tesseract.js (Apache-2.0) with its Traditional Chinese model, run on the phone in a Web
// Worker. The files are vendored in public/ocr/<OCR_VERSION>/ (app/scripts/vendor-ocr.mjs), loaded only when the tool reads
// its first photo, and kept by the service worker (cache "tools-media-v1") so later reads work offline. Photos never leave
// the device.
import { HANDWRITING_FILE } from '../handwriting/data'
import { CEDICT_FILE } from './cedict'
import { layoutChars, type OcrBlock, type OcrChar } from './layout'

export const OCR_VERSION = '7.0.0'
/** The tool's own runtime cache in the service worker (src/sw.ts); not a "tct-" cache, so app updates keep it. */
export const TOOLS_CACHE = 'tools-media-v1'

const base = () => `${import.meta.env.BASE_URL}ocr/${OCR_VERSION}/`

export interface ReadProgress {
  /** 'load': fetching and starting the reader (slow only the first time); 'read': reading this photo. */
  stage: 'load' | 'read'
  /** 0 to 1, when known. */
  progress?: number
}

interface TesseractWorker {
  recognize(image: HTMLCanvasElement, options: Record<string, unknown>, output: Record<string, boolean>): Promise<{ data: { text: string; blocks?: OcrBlock[] | null } }>
  terminate(): Promise<unknown>
}
interface TesseractLib {
  createWorker(lang: string, oem: number, options: Record<string, unknown>): Promise<TesseractWorker>
}

// The SIMD feature test from wasm-feature-detect (Apache-2.0): a tiny module that only validates with SIMD support.
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
const hasSimd = () => { try { return WebAssembly.validate(SIMD_TEST) } catch { return false } }

let worker: Promise<TesseractWorker> | null = null
let listener: ((p: ReadProgress) => void) | null = null

function start(): Promise<TesseractWorker> {
  return (worker ??= (async () => {
    const lib = (await import(/* @vite-ignore */ `${base()}tesseract.esm.min.js`)) as { default?: TesseractLib } & TesseractLib
    const T = lib.default ?? lib
    return T.createWorker('chi_tra', 1, {
      workerPath: `${base()}worker.min.js`,
      // Pinned file per device (SIMD or not): the default would pick between more builds than we ship.
      corePath: `${base()}${hasSimd() ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js'}`,
      langPath: base().replace(/\/$/, ''),
      // A same-origin worker file (not a blob): the core then finds its .wasm next to it, and the service worker serves it offline.
      workerBlobURL: false,
      // The service worker keeps the model; Tesseract's own IndexedDB copy would store it twice.
      cacheMethod: 'none',
      logger: (m: { status: string; progress: number }) => {
        listener?.(/recogniz/.test(m.status) ? { stage: 'read', progress: m.progress } : { stage: 'load', progress: m.status.startsWith('loading language') ? m.progress : undefined })
      },
    })
  })().catch((e) => { worker = null; throw e }))
}

/** Reads the text in an image (a canvas): the text and each character with its box. The first call downloads and starts the reader. */
/** Printed characters read best at about this height in pixels (much smaller and strokes merge; 3x larger reads worse too). */
export const GOOD_CHAR_PX = 44

/**
 * The scale to draw a part of the photo at so its characters come out about GOOD_CHAR_PX high: from the median height of
 * the characters read so far (fractions of the photo, `photoHeight` pixels), between 1x and 3x. Undefined when none were read.
 */
export function rereadScale(charHeights: number[], photoHeight: number): number | undefined {
  if (!charHeights.length) return undefined
  const sorted = [...charHeights].sort((a, b) => a - b)
  const px = sorted[sorted.length >> 1] * photoHeight
  return px > 0 ? Math.min(3, Math.max(1, GOOD_CHAR_PX / px)) : undefined
}

export async function readText(image: HTMLCanvasElement, onProgress?: (p: ReadProgress) => void): Promise<{ text: string; chars: OcrChar[] }> {
  listener = onProgress ?? null
  onProgress?.({ stage: 'load' })
  try {
    const w = await start()
    onProgress?.({ stage: 'read', progress: 0 })
    const { data } = await w.recognize(image, {}, { text: true, blocks: true })
    return { text: data.text, chars: layoutChars(data.blocks, image.width, image.height) }
  } finally {
    listener = null
  }
}

/** Stops the reader (frees its memory) when the tool closes; the next read starts it again from the cached files. */
export function closeReader() {
  const w = worker
  worker = null
  void w?.then((x) => x.terminate()).catch(() => {})
}

/** Removes files of older reader versions, dictionaries or handwriting shapes from the tool cache (the service worker only adds). */
export async function pruneToolCache() {
  if (typeof caches === 'undefined') return
  try {
    const cache = await caches.open(TOOLS_CACHE)
    for (const req of await cache.keys()) {
      const path = new URL(req.url).pathname
      const current = path.includes(`/ocr/${OCR_VERSION}/`) || path.endsWith(`/cedict/${CEDICT_FILE}`) || path.endsWith(`/handwriting/${HANDWRITING_FILE}`)
      if (!current) await cache.delete(req)
    }
  } catch { /* storage unavailable: nothing to tidy */ }
}

/**
 * The photo as a canvas, at most `max` pixels on its long side (big phone photos are slow to read and no more accurate),
 * optionally cropped to `crop` (fractions 0..1 of the photo) and drawn at `scale` (still within `max`). EXIF orientation is applied.
 */
export async function photoCanvas(source: ImageBitmap | HTMLImageElement, crop?: { x: number; y: number; w: number; h: number }, max = 2000, scaleTo?: number): Promise<HTMLCanvasElement> {
  const W = 'naturalWidth' in source ? source.naturalWidth : source.width
  const H = 'naturalHeight' in source ? source.naturalHeight : source.height
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const sx = c.x * W, sy = c.y * H, sw = Math.max(1, c.w * W), sh = Math.max(1, c.h * H)
  // A small crop is enlarged until its short side is about 240 px (at most 3x): tiny characters read badly, but very large
  // ones (3x of normal print) read worse too (老師 came out as 老帥 in testing).
  const scale = Math.min(max / Math.max(sw, sh), scaleTo ?? (crop ? Math.min(3, Math.max(1, 240 / Math.min(sw, sh))) : 1))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(sw * scale)
  canvas.height = Math.round(sh * scale)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  return canvas
}
