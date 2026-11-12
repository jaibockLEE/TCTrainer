// The Handwriting tool's recogniser (pure, unit-tested in match.test.ts): compares the strokes someone drew with the stroke
// centre lines of each character (public/handwriting, app/scripts/build-handwriting.mjs) and lists the closest characters.
//
// Both sides are made comparable the same way: every stroke is resampled to POINTS evenly spaced points, then the whole
// character is moved and scaled (keeping its shape) so its bounding box is centred in a 1x1 square. Two strokes differ by the
// mean distance between their matching points. A character's score is the best in-order pairing of drawn strokes with its
// strokes (a stroke left over on either side costs SKIP), or, when that is better, the best pairing in any order plus a small
// ORDER cost per stroke, so a wrong stroke order still finds the character. Characters with stroke counts more than MAX_DIFF
// away are not tried, and a quick first pass (start, middle and end points, in order) shortlists the rest. Lower is better; among near-equal scores the more common character (earlier in the file) wins.

export const POINTS = 8
const SKIP = 0.4
const ORDER = 0.06
const MAX_DIFF = 2
/** How many characters the quick first pass hands to the full comparison. */
const SHORTLIST = 250
/** Score per place in the common-first order (7,000 places add about 0.05). */
const RANK_COST = 0.05 / 7000
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export type Point = { x: number; y: number }
/** One character's strokes, each POINTS (x, y) pairs flattened, normalised. */
export interface Shape {
  ch: string
  rank: number
  strokes: Float64Array[]
}

/** Evenly spaced points along a drawn line (a single point repeats). */
export function resample(pts: Point[], n = POINTS): Point[] {
  if (pts.length === 0) return []
  const d = [0]
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y))
  const total = d[d.length - 1]
  if (total === 0 || pts.length === 1) return Array.from({ length: n }, () => ({ ...pts[0] }))
  const out: Point[] = []
  let j = 0
  for (let k = 0; k < n; k++) {
    const t = (total * k) / (n - 1)
    while (j < pts.length - 2 && d[j + 1] < t) j++
    const seg = d[j + 1] - d[j] || 1
    const f = Math.min(1, Math.max(0, (t - d[j]) / seg))
    out.push({ x: pts[j].x + (pts[j + 1].x - pts[j].x) * f, y: pts[j].y + (pts[j + 1].y - pts[j].y) * f })
  }
  return out
}

/** Resampled strokes moved and scaled into the unit square (bounding box centred, aspect kept). */
export function normalise(strokes: Point[][]): Float64Array[] {
  const rs = strokes.filter((s) => s.length).map((s) => resample(s))
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const s of rs) for (const p of s) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  const size = Math.max(x1 - x0, y1 - y0) || 1
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  return rs.map((s) => {
    const a = new Float64Array(POINTS * 2)
    s.forEach((p, i) => { a[i * 2] = (p.x - cx) / size + 0.5; a[i * 2 + 1] = (p.y - cy) / size + 0.5 })
    return a
  })
}

/** The shapes file: comment lines (#), then "hanzi<TAB>stroke stroke ..." most common first. */
export function parseShapes(text: string): Shape[] {
  const out: Shape[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const [ch, data] = line.split('\t')
    if (!ch || !data) continue
    const strokes = data.split(' ').map((s) => {
      const pts: Point[] = []
      for (let i = 0; i + 1 < s.length; i += 2) pts.push({ x: ALPHABET.indexOf(s[i]) / 63, y: ALPHABET.indexOf(s[i + 1]) / 63 })
      return pts
    })
    out.push({ ch, rank: out.length, strokes: normalise(strokes) })
  }
  return out
}

function strokeDistance(a: Float64Array, b: Float64Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i += 2) { const dx = a[i] - b[i], dy = a[i + 1] - b[i + 1]; sum += Math.sqrt(dx * dx + dy * dy) }
  return sum / POINTS
}

const ROUGH = [0, (POINTS >> 1) * 2, (POINTS - 1) * 2]
/** A rough stroke distance from the start, middle and end points only (the quick first pass). */
function roughDistance(a: Float64Array, b: Float64Array): number {
  let sum = 0
  for (const i of ROUGH) { const dx = a[i] - b[i], dy = a[i + 1] - b[i + 1]; sum += Math.sqrt(dx * dx + dy * dy) }
  return sum / ROUGH.length
}

let row = new Float64Array(64), prev = new Float64Array(64)
/** In-order alignment with the rough distance: picks the characters worth comparing fully. */
function roughScore(drawn: Float64Array[], shape: Float64Array[]): number {
  const m = drawn.length, n = shape.length
  if (row.length < n + 1) { row = new Float64Array(n + 1); prev = new Float64Array(n + 1) }
  for (let j = 0; j <= n; j++) prev[j] = j * SKIP
  for (let i = 1; i <= m; i++) {
    row[0] = i * SKIP
    const a = drawn[i - 1]
    for (let j = 1; j <= n; j++) row[j] = Math.min(prev[j - 1] + roughDistance(a, shape[j - 1]), prev[j] + SKIP, row[j - 1] + SKIP)
    const t = prev; prev = row; row = t
  }
  return prev[n] / Math.max(m, n, 1)
}

/** How far the drawing is from one character (lower is closer). */
export function score(drawn: Float64Array[], shape: Float64Array[]): number {
  const m = drawn.length, n = shape.length
  const d: number[][] = drawn.map((a) => shape.map((b) => strokeDistance(a, b)))
  // In order: edit-distance style alignment.
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i + j) * SKIP))
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) dp[i][j] = Math.min(dp[i - 1][j - 1] + d[i - 1][j - 1], dp[i - 1][j] + SKIP, dp[i][j - 1] + SKIP)
  }
  let best = dp[m][n]
  // Any order: greedily pair the closest strokes first.
  const pairs: [number, number, number][] = []
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) pairs.push([d[i][j], i, j])
  pairs.sort((a, b) => a[0] - b[0])
  const usedI = new Uint8Array(m), usedJ = new Uint8Array(n)
  let free = 0, matched = 0
  for (const [c, i, j] of pairs) {
    if (usedI[i] || usedJ[j]) continue
    usedI[i] = usedJ[j] = 1
    free += c + ORDER
    matched++
  }
  free += (m - matched + n - matched) * SKIP
  best = Math.min(best, free)
  return best / Math.max(m, n, 1)
}

/** The `limit` characters closest to what was drawn (strokes in drawing order, any coordinates, y downwards). */
export function recognise(strokes: Point[][], shapes: Shape[], limit = 8): string[] {
  const drawn = normalise(strokes)
  if (!drawn.length) return []
  const m = drawn.length
  const rough: { sh: Shape; s: number }[] = []
  for (const sh of shapes) {
    if (Math.abs(sh.strokes.length - m) > MAX_DIFF) continue
    rough.push({ sh, s: roughScore(drawn, sh.strokes) })
  }
  rough.sort((a, b) => a.s - b.s)
  const scored = rough.slice(0, SHORTLIST).map(({ sh }) => ({ ch: sh.ch, s: score(drawn, sh.strokes) + sh.rank * RANK_COST }))
  scored.sort((a, b) => a.s - b.s)
  return scored.slice(0, limit).map((x) => x.ch)
}
