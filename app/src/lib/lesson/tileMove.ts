// Drag-and-drop and keyboard moves for the word-order answer line. Pure, no DOM (rects are plain objects).
// Exports: Box, Gap, insertKey, moveKey, removeKey, gapAt, gapIndexAt, gapOf, caretBox, isOver, DRAG_THRESHOLD, passedThreshold.
//
// A "gap index" is a position between placed tiles: 0 is before the first tile, n (the number of tiles) after the last.
// The line wraps onto several rows, so a pointer is first matched to a row (by height), then to a gap in that row
// (before the first tile whose centre is right of the pointer).

/** A rectangle in page (client) coordinates, like DOMRect. */
export interface Box { left: number; top: number; width: number; height: number }

/** A gap plus the tile the caret is drawn against: before tile `anchor`, or after it (end of a row). */
export interface Gap { index: number; anchor: number; side: 'before' | 'after' }

/** Movement (px) before a press on a tile turns into a drag; less is a tap. Touch fingers wobble more than a mouse. */
export const DRAG_THRESHOLD = { mouse: 6, pen: 6, touch: 10 } as const

/** True once the pointer has moved far enough from where it went down to start a drag. */
export function passedThreshold(dx: number, dy: number, pointerType: string): boolean {
  const t = pointerType === 'touch' ? DRAG_THRESHOLD.touch : DRAG_THRESHOLD.mouse
  return dx * dx + dy * dy >= t * t
}

const clampGap = (n: number, index: number) => Math.max(0, Math.min(n, Math.round(index)))

/** `order` with `key` inserted at gap `index` (clamped). A key already in the line is moved there instead. */
export function insertKey(order: readonly string[], key: string, index: number): string[] {
  if (order.includes(key)) return moveKey(order, key, index)
  const i = clampGap(order.length, index)
  return [...order.slice(0, i), key, ...order.slice(i)]
}

/**
 * `order` with `key` moved to gap `index`, counted in the line as it is now (the key still in it): dropping a tile on
 * the gap just before or just after itself changes nothing. A key not in the line returns the same order.
 */
export function moveKey(order: readonly string[], key: string, index: number): string[] {
  const from = order.indexOf(key)
  if (from < 0) return [...order]
  let to = clampGap(order.length, index)
  if (to > from) to -= 1 // removing the key shifts the later gaps left by one
  const rest = order.filter((_, i) => i !== from)
  return [...rest.slice(0, to), key, ...rest.slice(to)]
}

/** `order` without `key`. */
export function removeKey(order: readonly string[], key: string): string[] {
  return order.filter((k) => k !== key)
}

const centreY = (b: Box) => b.top + b.height / 2
const centreX = (b: Box) => b.left + b.width / 2

/** Groups tile indexes into visual rows: a tile starts a new row when its vertical centre is below the current row. */
function rows(tiles: readonly Box[]): number[][] {
  const out: number[][] = []
  let bottom = -Infinity
  tiles.forEach((b, i) => {
    if (out.length === 0 || centreY(b) > bottom) { out.push([i]); bottom = b.top + b.height }
    else { out[out.length - 1].push(i); bottom = Math.max(bottom, b.top + b.height) }
  })
  return out
}

/**
 * The gap a pointer at (x, y) points to, given the placed tiles' boxes in line order. The row is the first one whose
 * bottom is below y (above the first row = the first row, below the last = the last); the gap is before the first
 * tile in that row whose centre is right of x, or after the row's last tile (drawn there, not at the start of the
 * next row). No tiles: gap 0 with anchor -1.
 */
export function gapAt(tiles: readonly Box[], x: number, y: number): Gap {
  if (tiles.length === 0) return { index: 0, anchor: -1, side: 'before' }
  const rs = rows(tiles)
  let row = rs[rs.length - 1]
  for (const r of rs) {
    const bottom = Math.max(...r.map((i) => tiles[i].top + tiles[i].height))
    if (y <= bottom) { row = r; break }
  }
  for (const i of row) if (x < centreX(tiles[i])) return { index: i, anchor: i, side: 'before' }
  const last = row[row.length - 1]
  return { index: last + 1, anchor: last, side: 'after' }
}

/** Just the gap index of gapAt. */
export const gapIndexAt = (tiles: readonly Box[], x: number, y: number): number => gapAt(tiles, x, y).index

/** The gap for a bare index: before tile `index`, or after the last tile. */
export function gapOf(count: number, index: number): Gap {
  if (count === 0) return { index: 0, anchor: -1, side: 'before' }
  const i = clampGap(count, index)
  return i < count ? { index: i, anchor: i, side: 'before' } : { index: i, anchor: count - 1, side: 'after' }
}

/**
 * Where to draw the insertion caret for `gap`, relative to `container` (a box with left/top): halfway into the `space`
 * px gap before or after the anchor tile, as tall as it. With no tiles it sits `pad` px into the container.
 */
export function caretBox(tiles: readonly Box[], gap: Gap, container: Box, space = 8, pad = 8): { left: number; top: number; height: number } {
  const b = tiles[gap.anchor]
  if (!b) return { left: pad, top: pad, height: Math.max(0, container.height - 2 * pad) }
  const x = gap.side === 'before' ? b.left - space / 2 : b.left + b.width + space / 2
  return { left: x - container.left, top: b.top - container.top, height: b.height }
}

/** True when (x, y) lies inside `box` grown by `slack` px on every side. */
export function isOver(box: Box, x: number, y: number, slack = 0): boolean {
  return x >= box.left - slack && x <= box.left + box.width + slack && y >= box.top - slack && y <= box.top + box.height + slack
}
