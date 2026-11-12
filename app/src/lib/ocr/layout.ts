// Where each character sits on the photo (pure, unit-tested in layout.test.ts): turns the text reader's blocks into a flat
// list of characters in reading order with boxes, and supports the Camera tool's Google Translate-style selection: brush
// across the text (everything from the first to the last character touched) or tap a line.

/** A box as fractions (0..1) of the photo's width and height. */
export interface Box { x: number; y: number; w: number; h: number }
/** One character read from the photo. `line` counts lines in reading order. */
export interface OcrChar { text: string; box: Box; line: number }

interface BBox { x0: number; y0: number; x1: number; y1: number }
/** The part of Tesseract's `blocks` output we use. */
export interface OcrBlock {
  paragraphs?: { lines?: { words?: { bbox?: BBox; symbols?: { text: string; bbox: BBox }[] }[] }[] }[]
}

/** How wide a character is next to a hanzi (printed hanzi and full-width marks are all the same width). */
const weight = (ch: string) => (/[ -~]/.test(ch) ? 0.55 : 1)

/**
 * The boxes of one word's characters. The reader's own character boxes are often wrong for Chinese (one box can cover
 * several characters), so they are kept only when they look right: left to right, barely overlapping, none much wider than
 * the word is tall. Otherwise the word's box is shared out by character width.
 */
export function wordBoxes(word: BBox | undefined, symbols: { text: string; bbox: BBox }[]): { text: string; bbox: BBox }[] {
  const chars = symbols.flatMap((s) => [...s.text.trim()].map((text) => ({ text, bbox: s.bbox })))
  if (!chars.length) return []
  const box = word ?? union(chars.map((c) => c.bbox))
  if (inOrder(chars.map((c) => c.bbox), box.y1 - box.y0)) return chars
  return shareOut(box, chars)
}

const union = (bs: BBox[]): BBox => bs.reduce((u, b) => ({ x0: Math.min(u.x0, b.x0), y0: Math.min(u.y0, b.y0), x1: Math.max(u.x1, b.x1), y1: Math.max(u.y1, b.y1) }), { ...bs[0] })

/** Boxes left to right, barely overlapping, and (when `maxWidthOf` is given) none wider than 1.5 times that height. */
function inOrder(bs: BBox[], maxWidthOf?: number): boolean {
  return bs.every((b, i) => {
    const w = b.x1 - b.x0
    if (w <= 0 || (maxWidthOf !== undefined && w > Math.max(1, maxWidthOf) * 1.5)) return false
    if (i === 0) return true
    const prev = bs[i - 1]
    return b.x0 >= prev.x0 && b.x0 - prev.x1 > -0.3 * Math.min(w, prev.x1 - prev.x0)
  })
}

/**
 * The boxes of one line's characters: the reader's character boxes when they look right across the whole line; else each
 * word's box shared out (wordBoxes) when the words themselves are in order; else the whole line's box shared out.
 */
export function lineBoxes(words: { bbox?: BBox; symbols?: { text: string; bbox: BBox }[] }[]): { text: string; bbox: BBox }[] {
  const ws = words.map((w) => ({ bbox: w.bbox, chars: (w.symbols ?? []).flatMap((s) => [...s.text.trim()].map((text) => ({ text, bbox: s.bbox }))) })).filter((w) => w.chars.length)
  if (!ws.length) return []
  const all = ws.flatMap((w) => w.chars)
  const line = union([...ws.flatMap((w) => (w.bbox ? [w.bbox] : [])), ...all.map((c) => c.bbox)])
  if (inOrder(all.map((c) => c.bbox), line.y1 - line.y0)) return all
  const wordBox = ws.map((w) => w.bbox ?? union(w.chars.map((c) => c.bbox)))
  if (inOrder(wordBox)) return ws.flatMap((w, i) => wordBoxes(wordBox[i], w.chars))
  return shareOut(line, all)
}

/** A box shared out left to right by character width. */
function shareOut(box: BBox, chars: { text: string }[]): { text: string; bbox: BBox }[] {
  const total = chars.reduce((s, c) => s + weight(c.text), 0)
  let x = box.x0
  return chars.map((c) => {
    const w = ((box.x1 - box.x0) * weight(c.text)) / total
    const out = { text: c.text, bbox: { x0: x, y0: box.y0, x1: x + w, y1: box.y1 } }
    x += w
    return out
  })
}

/** The characters of every line, in reading order, with boxes relative to an image of `width` x `height` pixels. */
export function layoutChars(blocks: OcrBlock[] | null | undefined, width: number, height: number): OcrChar[] {
  const out: OcrChar[] = []
  let line = 0
  for (const b of blocks ?? []) {
    for (const p of b.paragraphs ?? []) {
      for (const l of p.lines ?? []) {
        let any = false
        for (const s of lineBoxes(l.words ?? [])) {
          out.push({ text: s.text, line, box: { x: s.bbox.x0 / width, y: s.bbox.y0 / height, w: (s.bbox.x1 - s.bbox.x0) / width, h: (s.bbox.y1 - s.bbox.y0) / height } })
          any = true
        }
        if (any) line++
      }
    }
  }
  return out
}

/** The text of chars[from..to] (inclusive), a new line wherever the photo's line changes. */
export function textOf(chars: OcrChar[], from = 0, to = chars.length - 1): string {
  let s = ''
  for (let i = Math.max(0, from); i <= Math.min(to, chars.length - 1); i++) {
    if (i > from && chars[i].line !== chars[i - 1].line) s += '\n'
    s += chars[i].text
  }
  return s
}

/** The first and last index of a line. */
export function lineRange(chars: OcrChar[], line: number): [number, number] | null {
  const first = chars.findIndex((c) => c.line === line)
  if (first < 0) return null
  let last = first
  while (last + 1 < chars.length && chars[last + 1].line === line) last++
  return [first, last]
}

/**
 * The character a finger at (x, y) (fractions of the photo) means: the closest box, measured from its edge (between boxes
 * that both hold the point, the one whose centre is nearer), within about one character height of the point (`aspect` =
 * photo height / width, so distances are in real proportions). -1 when none.
 */
export function charAt(chars: OcrChar[], x: number, y: number, aspect: number): number {
  let best = -1, bestD = Infinity, bestKey = Infinity
  const heights = chars.map((c) => c.box.h).sort((a, b) => a - b)
  const reach = (heights[heights.length >> 1] ?? 0.05) * aspect
  for (const [i, c] of chars.entries()) {
    const dx = Math.max(c.box.x - x, 0, x - (c.box.x + c.box.w))
    const dy = Math.max(c.box.y - y, 0, y - (c.box.y + c.box.h)) * aspect
    const d = Math.hypot(dx, dy)
    const key = d + 0.01 * Math.hypot(c.box.x + c.box.w / 2 - x, (c.box.y + c.box.h / 2 - y) * aspect)
    if (key < bestKey) { bestKey = key; bestD = d; best = i }
  }
  return bestD <= reach ? best : -1
}
