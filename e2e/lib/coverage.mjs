// Records which app source files each smoke suite runs (the suite map), when E2E_COVERAGE=<output.json> is set.
// Needs a build with source maps: TCT_SOURCEMAP=1 npm run build --prefix app (they are 'hidden': not referenced by the
// app, read from disk here). Off (no cost) otherwise.
//
// Every page any suite opens gets V8 function coverage from creation (newPage is wrapped, so the first render is
// counted); it is read just before the page or its browser context closes, and for pages still open when a suite ends.
// Functions that ran are mapped back to source files with the source maps (scripts/coverage-map.mjs).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addUse, decodeMappings, emptyMap, repoPath, usedSourceIndices } from '../../scripts/coverage-map.mjs'

export const COVERAGE_OUT = process.env.E2E_COVERAGE ? resolve(process.env.E2E_COVERAGE) : null
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

const state = { suite: null, dist: '', base: '', map: emptyMap(), open: new Set(), maps: new Map(), patched: new WeakSet(), noMaps: new Set() }

/** The suite now running: its pages' coverage is credited to it. */
export function coverageSuite(name) {
  state.suite = name
  if (COVERAGE_OUT && name && !state.map.suites.includes(name)) state.map.suites.push(name)
}

/** Starts recording for a freshly launched browser (no-op without E2E_COVERAGE). */
export function attachCoverage(browser, { dist, base }) {
  if (!COVERAGE_OUT) return
  state.dist = dist
  state.base = base
  const ctxProto = Object.getPrototypeOf(browser.defaultBrowserContext())
  if (!state.patched.has(ctxProto)) {
    state.patched.add(ctxProto)
    const newPage = ctxProto.newPage
    ctxProto.newPage = async function (...a) {
      const page = await newPage.apply(this, a)
      await track(page)
      return page
    }
    const close = ctxProto.close
    ctxProto.close = async function (...a) {
      for (const e of [...state.open]) if (e.page.browserContext() === this) await collect(e)
      return close.apply(this, a)
    }
  }
  const closeBrowser = browser.close.bind(browser)
  browser.close = async () => { await flushCoverage(); return closeBrowser() }
}

const START = { resetOnNavigation: false, includeRawScriptCoverage: true, useBlockCoverage: false }

async function track(page) {
  try { await page.coverage.startJSCoverage(START) } catch { return }
  const entry = { page, suite: state.suite }
  state.open.add(entry)
  const close = page.close.bind(page)
  page.close = async (...a) => { await collect(entry); return close(...a) }
  // A navigation or reload drops the old document's counts: read them first, then keep recording.
  for (const name of ['goto', 'reload', 'goBack', 'goForward']) {
    const orig = page[name].bind(page)
    page[name] = async (...a) => {
      if (state.open.has(entry)) {
        await collect(entry)
        try { await page.coverage.startJSCoverage(START); state.open.add(entry) } catch { /* page gone */ }
      }
      return orig(...a)
    }
  }
}

function sourceMapFor(url) {
  if (state.maps.has(url)) return state.maps.get(url)
  let out = null
  try {
    const path = resolve(state.dist, '.' + new URL(url).pathname)
    const file = path + '.map'
    if (existsSync(file)) {
      const map = JSON.parse(readFileSync(file, 'utf8'))
      out = { lines: decodeMappings(map.mappings), paths: map.sources.map((s) => repoPath(s, dirname(file), map.sourceRoot, REPO)) }
    } else state.noMaps.add(url)
  } catch { state.noMaps.add(url) }
  state.maps.set(url, out)
  return out
}

async function collect(entry) {
  if (!state.open.delete(entry)) return
  let cov
  try { cov = await entry.page.coverage.stopJSCoverage() } catch { return }
  for (const c of cov) {
    // Any local test server (suites like offline and canary start their own on another port) serving the built app.
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(c.url) || !c.rawScriptCoverage || !/\.m?js(\?|$)/.test(c.url)) continue
    const m = sourceMapFor(c.url)
    if (!m) continue
    for (const i of usedSourceIndices(c.text, c.rawScriptCoverage.functions, m.lines)) {
      const p = m.paths[i]
      if (p && entry.suite) addUse(state.map, entry.suite, p)
    }
  }
}

/** Reads the coverage of every page still open (end of a suite, or before the browser goes). */
export async function flushCoverage() {
  if (!COVERAGE_OUT) return
  for (const e of [...state.open]) {
    if (e.page.isClosed()) { state.open.delete(e); continue }
    await collect(e)
    await track(e.page) // still used afterwards (rare): keep recording, credited to the suite that runs next
  }
}

/** Writes the map. Returns a one-line summary. */
export function writeCoverage() {
  if (!COVERAGE_OUT) return ''
  let commit = ''
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { /* not a checkout */ }
  state.map.commit = process.env.GITHUB_SHA || commit
  state.map.generatedAt = new Date().toISOString()
  for (const f of Object.keys(state.map.files)) state.map.files[f].sort()
  state.map.suites.sort()
  mkdirSync(dirname(COVERAGE_OUT), { recursive: true })
  writeFileSync(COVERAGE_OUT, JSON.stringify(state.map, null, 1) + '\n')
  const missing = state.noMaps.size ? `; WARNING: no source map for ${state.noMaps.size} script(s), build with TCT_SOURCEMAP=1` : ''
  return `suite map: ${Object.keys(state.map.files).length} files x ${state.map.suites.length} suites -> ${COVERAGE_OUT}${missing}`
}
