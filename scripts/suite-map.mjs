// The suite map (which app source files each browser suite runs; format in scripts/coverage-map.mjs): where it comes from.
//
//   node scripts/suite-map.mjs fetch      download the latest map (GitHub release "suite-map-latest", made by the scheduled
//                                         workflow .github/workflows/suite-map.yml) into the local cache
//   node scripts/suite-map.mjs show       print the cached map's age and size, and whether the gate would use it
//   node scripts/suite-map.mjs generate   build with source maps and run EVERY suite recording coverage (~30 min); writes the cache
//   node scripts/suite-map.mjs merge a.json b.json ... -o out.json   union of partial maps (CI)
//
// The cache is .git/tct-suite-map.json (per checkout, never committed). scripts/affected-suites.mjs reads it through
// loadSuiteMap(), which refreshes it at most every few hours and returns null when it cannot be trusted (missing, too old,
// another format): the gate then falls back to the hand-written rules (and to ALL suites for anything they do not cover).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mapProblem, mergeMaps } from './coverage-map.mjs'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const MAP_RELEASE = 'suite-map-latest'
export const MAP_ASSET = 'suite-map.json'
/** A cached map is re-downloaded when older than this. */
const REFRESH_HOURS = 6
/** A map older than this is not used at all (the gate falls back). Refreshed by `npm run ship -- --full` (or any ship that escalates to the full run); full runs are rare since 2026-11-24, hence 30 days. */
export const MAX_AGE_DAYS = 30

const git = (args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

export function cachePath() {
  try { return resolve(REPO_ROOT, git(['rev-parse', '--git-path', 'tct-suite-map.json'])) } catch { return resolve(REPO_ROOT, '.git', 'tct-suite-map.json') }
}

/** The GitHub CLI: on PATH, or where the Windows installer puts it (a shell opened before installing has no PATH entry). */
function ghBinary() {
  const candidates = ['gh', ...(process.platform === 'win32' ? ['C:\\Program Files\\GitHub CLI\\gh.exe'] : [])]
  for (const c of candidates) {
    try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return c } catch { /* next */ }
  }
  return null
}

function repoSlug() {
  try {
    const url = git(['remote', 'get-url', 'origin'])
    return url.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/)?.[1] ?? null
  } catch { return null }
}

/** Downloads the published map into the cache. Returns null on success, else why it could not. */
export function fetchMap() {
  const gh = ghBinary()
  if (!gh) return 'the GitHub CLI (gh) is not installed'
  const slug = repoSlug()
  if (!slug) return 'cannot tell the GitHub repository from the origin remote'
  const tmp = mkdtempSync(join(tmpdir(), 'tct-suite-map-'))
  try {
    const r = spawnSync(gh, ['release', 'download', MAP_RELEASE, '--repo', slug, '--pattern', MAP_ASSET, '--dir', tmp, '--clobber'], { encoding: 'utf8', timeout: 60_000 })
    if (r.status !== 0) return `gh release download failed: ${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`
    const file = join(tmp, MAP_ASSET)
    const got = JSON.parse(readFileSync(file, 'utf8')) // never cache garbage
    const dest = cachePath()
    // A map made locally (`npm run ship` / `generate`) is usually newer than the published one: keep it, just mark it fresh.
    if (existsSync(dest)) {
      try {
        const mine = JSON.parse(readFileSync(dest, 'utf8'))
        if (String(mine.generatedAt ?? '') >= String(got.generatedAt ?? '')) { const now = new Date(); utimesSync(dest, now, now); return null }
      } catch { /* unreadable local copy: replace it */ }
    }
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, readFileSync(file))
    return null
  } catch (e) {
    return `download failed: ${e.message}`
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

/**
 * The map to select suites with, or null with the reason. Refreshes the cache when it is older than a few hours (a failed
 * download keeps a cached map that is still young enough). `fetch: false` never touches the network.
 */
export function loadSuiteMap({ fetch = true, now = Date.now() } = {}) {
  const file = cachePath()
  let fetchNote = ''
  const cachedAgeH = existsSync(file) ? (now - statSync(file).mtimeMs) / 3_600_000 : Infinity
  if (fetch && cachedAgeH > REFRESH_HOURS) {
    const err = fetchMap()
    if (err) fetchNote = ` (refresh failed: ${err})`
  }
  if (!existsSync(file)) return { map: null, why: `no suite map${fetchNote}` }
  let map
  try { map = JSON.parse(readFileSync(file, 'utf8')) } catch { return { map: null, why: 'the cached suite map is not valid JSON' } }
  const problem = mapProblem(map, now, MAX_AGE_DAYS)
  if (problem) return { map: null, why: problem + fetchNote }
  return { map, why: `suite map from ${map.generatedAt.slice(0, 16).replace('T', ' ')} UTC (${(map.commit || '?').slice(0, 9)})${fetchNote}` }
}

// ---------------------------------------------------------------- import graph

const SOURCE_DIRS = ['app/src', 'shared']
const EXTS = ['', '.ts', '.tsx', '.js', '.mjs', '.jsx', '.json', '/index.ts', '/index.tsx', '/index.js']
// import/export ... from 'x' (group 1 = import|export, 2 = clause, 3 = spec); import 'x' (4); import('x') (5); new URL('x', import.meta.url) (6)
const IMPORT_RE = /(?:^|[^\w$.])(import|export)\s+((?:type\s+)?(?:[\w$]+\s*,?\s*)?(?:\*\s*as\s+[\w$]+|\*|\{[^}]*\})?)\s*from\s*['"]([^'"\n]+)['"]|(?:^|[^\w$.])import\s*['"]([^'"\n]+)['"]|import\s*\(\s*['"]([^'"\n]+)['"]\s*\)|new\s+URL\(\s*['"]([^'"\n]+)['"]\s*,\s*import\.meta\.url/g

/**
 * What an import clause takes at runtime: null for a type-only import, '*' for a namespace, default or unknown use,
 * otherwise the set of imported (original) names. `import { type A, b }` takes only b.
 */
export function clauseNames(clause) {
  const c = clause.trim()
  if (/^type\s/.test(c)) return null
  const names = new Set()
  let star = false
  const braces = c.match(/\{([^}]*)\}/)
  const head = c.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim()
  if (/\*/.test(head)) star = true
  else if (head) names.add('default')
  if (braces) {
    for (const part of braces[1].split(',')) {
      const p = part.trim()
      if (!p || /^type\s/.test(p)) continue
      names.add(p.split(/\s+as\s+/)[0].trim())
    }
  }
  if (star) return '*'
  return names.size ? names : (braces ? null : '*')
}

const FN_START = /^(?:async\s+)?function\b|^(?:async\s*)?(?:<[^>]*>\s*)?(?:[\w$]+|\([^()]*(?:\([^()]*\)[^()]*)*\))\s*(?::\s*[^=;]+?)?\s*=>|^(?:React\.)?(?:memo|forwardRef|lazy)\s*\(/

/**
 * The names a module exports as VALUES that are not functions (constants, objects, maps, enums, JSON): when one of them
 * changes, every module that imports it can behave differently, even where none of this module's functions run.
 * '*' when it cannot tell (export *, export { ... } of local names, a non-function default).
 */
export function dataExports(file, text) {
  const out = new Set()
  if (file.endsWith('.json')) return new Set(['*'])
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+(?:declare\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=\n]+)?=\s*/g)) {
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 400)
    if (!FN_START.test(rest)) out.add(m[1])
  }
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+(?:const\s+)?enum\s+([\w$]+)/g)) out.add(m[1])
  for (const m of text.matchAll(/(?:^|\n)\s*export\s+default\s+(?!function\b|async\s+function\b|class\b)/g)) {
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 400)
    if (!FN_START.test(rest) && !/^[A-Z][\w$]*\s*(?:\n|;|$)/.test(rest)) out.add('default')
  }
  if (/(?:^|\n)\s*export\s*\*\s*from/.test(text) || /(?:^|\n)\s*export\s*\{[^}]*\}\s*(?:;|\n|$)/.test(text)) out.add('*')
  return out
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx?|jsx?|mjs|json)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p)
  }
  return out
}

/** Resolves an import specifier from `fromFile` (repo path) to a repo path, or null (packages, assets that are not source). */
export function resolveImport(spec, fromFile, exists) {
  const clean = spec.replace(/\?.*$/, '')
  let base
  if (clean === '@shared') base = 'shared/index'
  else if (clean.startsWith('@shared/')) base = 'shared/' + clean.slice(8)
  else if (clean.startsWith('.')) base = join(dirname(fromFile), clean).replace(/\\/g, '/')
  else return null
  for (const ext of EXTS) {
    const p = (base + ext).replace(/\\/g, '/')
    if (exists(p)) return p
  }
  // './grade.ts' style imports already carry the extension; a .js import may point at a .ts file.
  const ts = base.replace(/\.js$/, '.ts')
  return exists(ts) ? ts : null
}

/**
 * The app's own import graph (app/src, shared), pure given `files` (repo path -> text):
 *   importers: target -> Map(importer -> { names: Set | '*', reexport: boolean, effect: boolean })  (type-only imports left out)
 *   data:      file -> dataExports(file)
 * For the old callers, `importers.get(f)` iterates as the importer paths (Map keys).
 */
export function importersFrom(files) {
  const set = new Set(Object.keys(files))
  const importers = new Map()
  const data = new Map()
  const edge = (target, from, names, kind = {}) => {
    if (!importers.has(target)) importers.set(target, new Map())
    const cur = importers.get(target).get(from)
    if (!cur) { importers.get(target).set(from, { names, reexport: !!kind.reexport, effect: !!kind.effect }); return }
    if (cur.names === '*' || names === '*') cur.names = '*'
    else for (const n of names) cur.names.add(n)
    cur.reexport ||= !!kind.reexport
    cur.effect ||= !!kind.effect
  }
  for (const [file, text] of Object.entries(files)) {
    data.set(file, dataExports(file, text))
    if (file.endsWith('.json')) continue
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[3] ?? m[4] ?? m[5] ?? m[6]
      const target = resolveImport(spec, file, (p) => set.has(p))
      if (!target || target === file) continue
      if (m[3]) {
        const names = clauseNames(m[2])
        if (names === null) continue // type-only
        edge(target, file, names, { reexport: m[1] === 'export' })
      } else edge(target, file, '*', { effect: !!m[4] })
    }
  }
  return Object.assign(importers, { data })
}

export function importGraph(root = REPO_ROOT) {
  const files = {}
  for (const d of SOURCE_DIRS) for (const abs of walk(resolve(root, d))) files[relative(root, abs).replace(/\\/g, '/')] = readFileSync(abs, 'utf8')
  return importersFrom(files)
}

// ---------------------------------------------------------------- CLI

function generate() {
  const out = cachePath()
  const run = (cmd, args, opts) => {
    console.log(`\n$ ${cmd} ${args.join(' ')}`)
    const r = spawnSync(cmd, args, { stdio: 'inherit', shell: true, cwd: REPO_ROOT, ...opts })
    if (r.status !== 0) { console.error(`suite-map: "${cmd} ${args.join(' ')}" failed; the map was NOT updated`); process.exit(r.status ?? 1) }
  }
  run('npm', ['run', 'build', '--prefix', 'app'], { env: { ...process.env, TCT_SOURCEMAP: '1' } })
  if (!existsSync(resolve(REPO_ROOT, 'e2e/node_modules/puppeteer'))) run('npm', ['ci', '--prefix', 'e2e'])
  const tmp = out + '.partial'
  // Every default suite, recording coverage. A failing suite means an incomplete map: keep the old one.
  run('node', ['smoke.mjs'], { cwd: resolve(REPO_ROOT, 'e2e'), env: { ...process.env, E2E_COVERAGE: tmp } })
  renameSync(tmp, out)
  console.log(`suite-map: written ${out}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === 'fetch') {
    const err = fetchMap()
    console.log(err ? `suite-map: ${err}` : `suite-map: downloaded to ${cachePath()}`)
    process.exit(err ? 1 : 0)
  } else if (cmd === 'show') {
    const { map, why } = loadSuiteMap({ fetch: false })
    console.log(map ? `usable: ${why}; ${Object.keys(map.files).length} files, suites ${map.suites.join(',')}` : `not usable: ${why}`)
  } else if (cmd === 'generate') {
    generate()
  } else if (cmd === 'merge') {
    const o = rest.indexOf('-o')
    if (o < 0 || !rest[o + 1]) { console.error('usage: merge a.json b.json ... -o out.json'); process.exit(2) }
    const inputs = rest.filter((_, i) => i !== o && i !== o + 1)
    const merged = mergeMaps(inputs.map((f) => JSON.parse(readFileSync(f, 'utf8'))), process.env.GITHUB_SHA)
    writeFileSync(rest[o + 1], JSON.stringify(merged, null, 1) + '\n')
    console.log(`suite-map: merged ${inputs.length} maps -> ${rest[o + 1]} (${Object.keys(merged.files).length} files, suites ${merged.suites.join(',')})`)
  } else {
    console.error('usage: node scripts/suite-map.mjs fetch | show | generate | merge a.json ... -o out.json')
    process.exit(2)
  }
}
