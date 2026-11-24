// Local release: test on this PC, push, and deploy to Cloudflare (GitHub Actions only runs when started by hand).
//
//   npm run ship               check + ONLY the browser suites the change can affect (the same choice as `npm run gate`:
//                              scripts/affected-suites.mjs, changes since origin/main). A failing suite runs again, up to
//                              TRIES (3) times; a suite that fails more than twice triggers the FULL run below. Then
//                              git push origin main, then deploy the tested app/dist with wrangler.
//   npm run ship -- --full     check + EVERY browser suite with coverage (also refreshes the local suite map the gate uses)
//   npm run ship -- --suites=lesson,sentences   check + exactly these suites (when the automatic choice is far too broad)
//   npm run ship -- --no-deploy    either of the above, but stop after pushing
//
// The owner's rule (2026-11-24): the minimal tests to push a feature; the full run only when a test fails more than twice.
// Refuses to start with uncommitted changes (it deploys exactly the committed code) or when main is behind origin/main.
// Before testing it checks that wrangler is signed in to Cloudflare (`npx wrangler login` once, or the CLOUDFLARE_API_TOKEN
// and CLOUDFLARE_ACCOUNT_ID environment variables). Nothing is pushed or deployed unless the tests passed. D1 migrations
// are still applied by hand (see CLAUDE.md).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { currentSuites } from './affected-suites.mjs'

const ROOT = resolve(fileURLToPath(import.meta.url), '../..')
const DIST = join(ROOT, 'app/dist')
const args = process.argv.slice(2)
const deploy = !args.includes('--no-deploy')
const forceFull = args.includes('--full')
/** Tries per affected suite before the full run takes over (the owner: full run only when a test fails more than twice). */
const TRIES = 3
// Files the Windows build rewrites with other line endings; restored so the tree stays clean.
const GENERATED = ['app/public/books.json', 'app/public/lessons/index.json', 'app/src/data/strokeChars.json']

const git = (a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim()
const fail = (msg) => { console.error(`\nship: ${msg}`); process.exit(1) }
function run(cmd, a, opts = {}) {
  console.log(`\n$ ${cmd} ${a.join(' ')}`)
  const r = spawnSync(cmd, a, { stdio: 'inherit', shell: true, cwd: ROOT, ...opts })
  if (r.status !== 0) fail(`FAILED at "${cmd} ${a.join(' ')}"; nothing was ${deploy ? 'pushed or deployed' : 'pushed'}.`)
}
const restoreGenerated = () => { try { execFileSync('git', ['checkout', '--', ...GENERATED], { cwd: ROOT, stdio: 'ignore' }) } catch { /* not modified */ } }
function gh() {
  for (const c of ['gh', ...(process.platform === 'win32' ? ['C:\\Program Files\\GitHub CLI\\gh.exe'] : [])]) {
    try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return c } catch { /* next */ }
  }
  return null
}
const started = Date.now()
const minutes = () => `${Math.round((Date.now() - started) / 60000)} min`

// 1. Exactly the committed code, on main, not behind origin.
restoreGenerated()
if (git(['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') fail('switch to main first (git switch main).')
if (git(['status', '--porcelain'])) fail('commit or stash your changes first: ship tests and deploys exactly what is committed.')
run('git', ['fetch', 'origin', 'main', '--quiet'])
try { execFileSync('git', ['merge-base', '--is-ancestor', 'origin/main', 'HEAD'], { cwd: ROOT }) } catch { fail('origin/main has commits you do not have: pull (or rebase) first.') }
const sha = git(['rev-parse', 'HEAD'])

// 2. Signed in to Cloudflare? (Checked now, not after half an hour of tests.)
if (deploy && !process.env.CLOUDFLARE_API_TOKEN) {
  const who = spawnSync('npx', ['wrangler', 'whoami'], { cwd: ROOT, shell: true, encoding: 'utf8' })
  if (who.status !== 0 || /not authenticated/i.test(`${who.stdout}${who.stderr}`)) {
    fail('wrangler is not signed in to Cloudflare. Run `npx wrangler login` once (or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID), or use `npm run ship -- --no-deploy`.')
  }
}

// 3. Tests. check (lint, unit tests, lessons, build) always; then the affected browser suites, each up to TRIES times. The
//    full run (every suite on a build with source maps, recording the suite map the gate uses) only with --full or when a
//    suite failed more than twice.
run('npm', ['run', 'check'])
restoreGenerated()
const tryRun = (cmd, a, opts = {}) => {
  console.log(`\n$ ${cmd} ${a.join(' ')}`)
  return spawnSync(cmd, a, { stdio: 'inherit', shell: true, cwd: ROOT, ...opts }).status === 0
}
let full = forceFull
if (!full) {
  // --suites=a,b overrides the automatic choice (e.g. a shared e2e helper changed for one feature only, which the rules
  // count as core and would turn into every suite).
  const override = args.find((a) => a.startsWith('--suites='))?.slice(9)
  const suites = override ? override.split(',').map((s) => s.trim()).filter(Boolean) : currentSuites('origin/main', true)
  if (!suites.length) console.log('\nship: no browser suites affected (docs/tooling only).')
  else {
    if (!existsSync(join(ROOT, 'e2e/node_modules/puppeteer'))) run('npm', ['ci', '--prefix', 'e2e'])
    console.log(`\nship: affected suites: ${suites.join(', ')}`)
    for (const suite of suites) {
      let ok = false
      for (let t = 1; t <= TRIES && !ok; t++) {
        if (t > 1) console.log(`\nship: suite "${suite}" failed; try ${t} of ${TRIES}.`)
        ok = tryRun('node', ['smoke.mjs', `--only=${suite}`], { cwd: join(ROOT, 'e2e') })
        restoreGenerated()
      }
      if (!ok) { console.log(`\nship: suite "${suite}" failed ${TRIES} times; running the FULL suite set.`); full = true; break }
    }
  }
}
if (full) {
  run('node', ['scripts/suite-map.mjs', 'generate'])
  restoreGenerated()
}
if (git(['rev-parse', 'HEAD']) !== sha || git(['status', '--porcelain'])) fail('the code changed while testing; run ship again.')
console.log(`\nship: tests passed (${full ? 'full run' : 'affected suites'}, ${minutes()}).`)

// 4. Push (the pre-push hook skips `check`: this exact tree was stamped by it).
if (git(['rev-list', '--count', 'origin/main..HEAD']) !== '0') run('git', ['push', 'origin', 'main'])
else console.log('\nship: origin/main is already at this commit.')
if (!deploy) { console.log(`\nship: done without deploying (${minutes()}).`); process.exit(0) }

// 5. The tested app/dist, as the Actions deploy job prepared it: guide media added, source maps removed.
if (!existsSync(join(DIST, 'index.html'))) fail('app/dist/index.html is missing; refusing to deploy.')
const ghBin = gh()
if (ghBin) {
  const help = join(DIST, 'help')
  mkdirSync(join(help, 'pdf'), { recursive: true })
  const r = spawnSync(ghBin, ['release', 'download', 'guides-latest', '--dir', help, '--pattern', '*', '--clobber'], { cwd: ROOT, stdio: 'inherit' })
  if (r.status === 0) {
    // Asset names are flat: every `--` was a folder (pdf--x.pdf is pdf/x.pdf, zh-TW--pdf--x.pdf is zh-TW/pdf/x.pdf).
    for (const f of readdirSync(help)) {
      if (!f.includes('--')) continue
      const to = join(help, ...f.split('--'))
      mkdirSync(dirname(to), { recursive: true })
      renameSync(join(help, f), to)
    }
  } else console.log('ship: the guide videos and PDFs could not be downloaded; deploying without them (the Help page shows the written steps).')
} else console.log('ship: GitHub CLI not found; deploying without the guide videos and PDFs.')
const maps = []
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.map')) maps.push(p) } }
walk(DIST)
for (const m of maps) rmSync(m)
console.log(`ship: removed ${maps.length} source map(s) from app/dist.`)

// 6. Deploy (wrangler bundles worker/index.ts and uploads app/dist as it is; no rebuild).
run('npx', ['wrangler', 'deploy'])
console.log(`\nship: deployed ${sha.slice(0, 9)} to Cloudflare (${minutes()}).`)
