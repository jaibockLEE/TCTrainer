// The suite map: which app source files each browser smoke suite actually runs. Pure helpers, no I/O.
//
// e2e/lib/coverage.mjs records V8 function coverage of the built app (E2E_COVERAGE=<file>) and turns it into a map with
// these helpers; scripts/affected-suites.mjs reads the map to pick the suites a change can affect.
//
// A file counts as used by a suite only when one of its FUNCTIONS ran (component rendered, helper called). The bundle's
// top-level code (every module's imports and constants) runs on every page load, so it says nothing and is ignored.
//
// Map format (version 1):
//   { version: 1, generatedAt: ISO, commit: sha, suites: [suites that ran], files: { 'app/src/lib/x.ts': ['lesson', ...] } }
import { isAbsolute, relative, resolve } from 'node:path'

export const MAP_VERSION = 1

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_VALUE = new Map([...B64].map((c, i) => [c, i]))

/**
 * Decodes a source map's `mappings` into, per generated line, the segments [generatedColumn, sourceIndex] in column order.
 * Segments without a source are left out. Only what is needed to find a position's source file is kept.
 */
export function decodeMappings(mappings) {
  const lines = [[]]
  let genCol = 0
  let src = 0
  let fields = []
  let value = 0
  let shift = 0
  const endSegment = () => {
    if (!fields.length) return
    genCol += fields[0]
    if (fields.length >= 4) {
      src += fields[1]
      lines[lines.length - 1].push([genCol, src])
    }
    fields = []
  }
  for (const c of mappings) {
    if (c === ',') { endSegment(); continue }
    if (c === ';') { endSegment(); lines.push([]); genCol = 0; continue }
    const d = B64_VALUE.get(c)
    if (d === undefined) throw new Error(`bad source map character "${c}"`)
    value += (d & 31) * 2 ** shift
    if (d & 32) { shift += 5; continue }
    fields.push(value % 2 ? -Math.floor(value / 2) : Math.floor(value / 2))
    value = 0
    shift = 0
  }
  endSegment()
  return lines
}

/** Offsets where each line of `text` starts (lines end at \n). */
export function lineStarts(text) {
  const out = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) out.push(i + 1)
  return out
}

/** The source index of the code at `offset` of the generated file (the nearest mapped segment at or before it), or -1. */
export function sourceAt(lines, starts, offset) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1 }
  let line = lo
  let col = offset - starts[line]
  // Look back a few lines at most: a function always starts close to a mapped segment.
  for (let back = 0; back < 4 && line >= 0; back++, line--, col = Infinity) {
    const segs = lines[line] ?? []
    let a = 0
    let b = segs.length - 1
    let found = -1
    while (a <= b) { const m = (a + b) >> 1; if (segs[m][0] <= col) { found = m; a = m + 1 } else b = m - 1 }
    if (found >= 0) return segs[found][1]
  }
  return -1
}

/**
 * The source indices of the functions that ran in one script, from V8 raw function coverage (Profiler.takePreciseCoverage
 * with callCount). The script's own top-level function (offset 0, covering the whole text) is skipped.
 */
export function usedSourceIndices(text, functions, lines) {
  const starts = lineStarts(text)
  const out = new Set()
  for (const f of functions) {
    const r = f.ranges?.[0]
    if (!r || r.count <= 0) continue
    if (r.startOffset === 0 && r.endOffset >= text.length - 1) continue // the top-level script
    const s = sourceAt(lines, starts, r.startOffset)
    if (s >= 0) out.add(s)
  }
  return out
}

/**
 * A source map `sources` entry as a repository path ('app/src/lib/x.ts', 'shared/pages.ts'), or null for anything that is
 * not the app's own code (node_modules, virtual modules, files outside the repository).
 */
export function repoPath(source, mapDir, sourceRoot, repoRoot) {
  if (!source || source.startsWith('\0') || source.includes('node_modules') || /^[a-z]+:/i.test(source) && !/^[a-z]:[\\/]/i.test(source)) return null
  const abs = isAbsolute(source) ? source : resolve(mapDir, sourceRoot || '', source)
  const rel = relative(repoRoot, abs).replace(/\\/g, '/')
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  return /^(app\/src|shared)\//.test(rel) ? rel : null
}

export const emptyMap = () => ({ version: MAP_VERSION, generatedAt: new Date().toISOString(), commit: '', suites: [], files: {} })

/** Records that `suite` ran `file`. */
export function addUse(map, suite, file) {
  const list = (map.files[file] ??= [])
  if (!list.includes(suite)) list.push(suite)
}

/** Union of several maps (one per CI group or run). generatedAt is the OLDEST of them, so staleness is never understated. */
export function mergeMaps(maps, commit = '') {
  const out = emptyMap()
  out.commit = commit || maps.find((m) => m.commit)?.commit || ''
  const dates = maps.map((m) => Date.parse(m.generatedAt)).filter(Number.isFinite)
  if (dates.length) out.generatedAt = new Date(Math.min(...dates)).toISOString()
  for (const m of maps) {
    for (const s of m.suites ?? []) if (!out.suites.includes(s)) out.suites.push(s)
    for (const [f, ss] of Object.entries(m.files ?? {})) for (const s of ss) addUse(out, s, f)
  }
  for (const f of Object.keys(out.files)) out.files[f].sort()
  out.suites.sort()
  return out
}

/** Whether a parsed JSON value is a usable map; returns the reason it is not, or null. */
export function mapProblem(map, now = Date.now(), maxAgeDays = 7) {
  if (!map || typeof map !== 'object') return 'no map'
  if (map.version !== MAP_VERSION) return `unknown map version ${map.version}`
  if (!Array.isArray(map.suites) || !map.files || typeof map.files !== 'object') return 'malformed map'
  const t = Date.parse(map.generatedAt)
  if (!Number.isFinite(t)) return 'map has no date'
  const age = (now - t) / 86_400_000
  if (age > maxAgeDays) return `map is ${age.toFixed(1)} days old (max ${maxAgeDays})`
  if (age < -1) return 'map is dated in the future'
  return null
}
