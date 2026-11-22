// Browser smoke tests against the production build in ../app/dist.
//   node smoke.mjs                  default CI set: guided run + Dexie upgrade/backups + offline
//   node smoke.mjs --only=lesson    guided run only; a comma list runs several: --only=xp,board   (also: home | landing | intro | move | update | xp | progress | mastery | write | sentences | mic | account | board | invite | teacher | help | settings | tools | a11y | dexie | offline | coverage)
//   node smoke.mjs --full           default set + play every lesson in lessons/index.json (slow; --book=N limits it)
//   node smoke.mjs --only=realworker  opt-in, NOT in the default set: the real Worker + local D1 (`wrangler dev --local`) driven by several browser contexts (see README)
// Env: E2E_PORT (default: any free port), E2E_LESSON (e.g. 4-5), E2E_CHROME (path to a Chrome/Chromium binary),
//      E2E_COVERAGE=<file.json> (record the suite map: which source files each suite runs; needs TCT_SOURCEMAP=1 build).
// Suite `canary` (~2 min) is the always-run smoke of the main paths; the local gate adds it to every app change.
// Exits non-zero when any check fails.
import { DIST, check, env, errors, launchBrowser, loadIndex, pickTarget, results } from './lib/harness.mjs'
import { startServer } from './lib/server.mjs'
import { keepAwake } from './lib/keepawake.mjs'
import { coverageSuite, flushCoverage, writeCoverage } from './lib/coverage.mjs'

keepAwake() // a sleeping Windows laptop kills the headless Chrome mid-run

// keepAwake() cannot always stop Modern Standby (lid, power button, screen-off), so also notice when it happens: timers
// stop while the machine sleeps, so a gap of more than 30 s between 5 s ticks means it did.
let sleepEvents = 0
const retriedAfterSleep = []
let lastBeat = Date.now()
setInterval(() => { const now = Date.now(); if (now - lastBeat > 30_000) sleepEvents++; lastBeat = now }, 5000).unref()

const args = process.argv.slice(2)
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const only = flag('only') // one suite or a comma list (--only=a,b,c), run in the order of the suite table below
const onlySet = only ? new Set(only.split(',').map((x) => x.trim()).filter(Boolean)) : null
const full = args.includes('--full')
const book = Number(flag('book')) || undefined
// Opt-in suites: coverage (only with --full) and realworker (only with --only=realworker; needs the wrangler dev binary).
const want = (s) => (onlySet ? onlySet.has(s) : s === 'realworker' ? false : s !== 'coverage' || full)

const started = Date.now()
let server
try {
  env.index = loadIndex()
  env.target = pickTarget(env.index)
  server = await startServer(DIST, Number(process.env.E2E_PORT) || 0)
  env.base = server.url
  console.log(`serving ${DIST} at ${env.base}; target lesson ${env.target.id}`)
  await launchBrowser()

  const suites = [
    ['canary', async () => (await import('./lib/canary.mjs')).canary()],
    ['lesson', async () => (await import('./lib/lesson.mjs')).guidedRun()],
    ['home', async () => (await import('./lib/home.mjs')).homeGuided()],
    ['xp', async () => (await import('./lib/xp.mjs')).xp()],
    ['progress', async () => (await import('./lib/progress.mjs')).progress()],
    ['mastery', async () => (await import('./lib/mastery.mjs')).mastery()],
    ['write', async () => (await import('./lib/write.mjs')).write()],
    ['sentences', async () => (await import('./lib/sentences.mjs')).sentences()],
    ['landing', async () => (await import('./lib/landing.mjs')).landing()],
    ['intro', async () => (await import('./lib/intro.mjs')).intro()],
    ['move', async () => (await import('./lib/move.mjs')).move()],
    ['update', async () => (await import('./lib/update.mjs')).update()],
    ['account', async () => (await import('./lib/account.mjs')).account()],
    ['board', async () => { const m = await import('./lib/board.mjs'); await m.board(); await m.boardFocus(); await m.boardGroupAdmins(); await m.boardTeacher(); await m.boardAdminPages(); await (await import('./lib/adminInvites.mjs')).boardAdminInvites() }],
    ['invite', async () => (await import('./lib/invite.mjs')).invite()],
    ['teacher', async () => (await import('./lib/teacher.mjs')).teacher()],
    ['help', async () => (await import('./lib/help.mjs')).help()],
    ['feedback', async () => (await import('./lib/feedback.mjs')).feedback()],
    ['settings', async () => (await import('./lib/settings.mjs')).settings()],
    ['tools', async () => (await import('./lib/tools.mjs')).tools()],
    ['mic', async () => (await import('./lib/mic.mjs')).mic()],
    ['dexie', async () => (await import('./lib/data.mjs')).dexie()],
    ['offline', async () => (await import('./lib/data.mjs')).offline()],
    ['a11y', async () => (await import('./lib/a11y.mjs')).a11y()],
    ['realworker', async () => (await import('./lib/twodevice.mjs')).realworker()],
    ['coverage', async () => (await import('./lib/lesson.mjs')).coverage({ book })],
  ]
  for (const [name, run] of suites) {
    if (!want(name)) continue
    // A browser that died during the previous suite (out of memory, machine sleep) would fail every suite after it: start a fresh one.
    if (env.browser && !env.browser.connected) {
      console.log(`  !! the browser was gone before suite ${name}; launching a new one`)
      await env.browser.close().catch(() => {})
      await launchBrowser()
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = Date.now()
      const sleeps0 = sleepEvents
      const checks0 = results.length
      const errors0 = errors.length
      let threw = false
      try {
        // Test hook for the recovery path below: E2E_FAKE_SLEEP=<suite> makes that suite's first attempt die as if the machine slept.
        if (process.env.E2E_FAKE_SLEEP === name && attempt === 0) { sleepEvents++; await env.browser.close(); throw new Error('Connection closed (simulated sleep)') }
        coverageSuite(name)
        await run()
      } catch (e) { threw = true; check(`suite "${name}" ran to completion`, false, e?.stack?.split('\n').slice(0, 10).join(' | ') ?? String(e)) }
      await flushCoverage().catch(() => {})
      console.log(`  (suite ${name}: ${((Date.now() - t0) / 1000).toFixed(0)}s)`)
      const failedNow = threw || results.slice(checks0).some((r) => !r.ok)
      if (!failedNow || attempt === 1) break
      // A failure with a clock jump in the middle means the machine slept and took Chrome down with it, not that the app is
      // broken. Give the heartbeat a moment to notice the jump, then throw away this attempt and run the suite again once.
      await new Promise((r) => setTimeout(r, 6500))
      if (sleepEvents === sleeps0) break // a genuine failure: report it as it is
      console.log(`  !! suite ${name}: the machine slept during the run (clock jumped); relaunching Chrome and running it once more`)
      retriedAfterSleep.push(name)
      results.length = checks0
      errors.length = errors0
      await env.browser?.close().catch(() => {})
      await launchBrowser()
    }
  }

  console.log('\n== console / page errors ==')
  for (const e of errors) console.log('  ' + e)
  check('no console errors, page errors or unhandled rejections', errors.length === 0, `${errors.length} captured`)
} catch (e) {
  check('setup', false, e?.stack ?? String(e))
} finally {
  await env.browser?.close().catch(() => {})
  await server?.close().catch(() => {})
}
const coverageNote = writeCoverage()
if (coverageNote) console.log(`\n${coverageNote}`)

if (retriedAfterSleep.length) console.log(`\nNOTE: the machine slept during suite(s) ${retriedAfterSleep.join(', ')}; each was relaunched and run again once (the earlier attempt's results were discarded).`)
const failed = results.filter((r) => !r.ok)
console.log(`\n${failed.length ? 'FAIL' : 'PASS'}: ${results.length - failed.length} passed, ${failed.length} failed of ${results.length} checks in ${((Date.now() - started) / 1000).toFixed(0)}s`)
for (const f of failed) console.log('  FAILED: ' + f.name + (f.detail ? '  -- ' + String(f.detail).slice(0, 1600) : ''))
process.exit(failed.length ? 1 : 0)
