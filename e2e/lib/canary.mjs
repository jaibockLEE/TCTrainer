// Canary (~2 min): the app's main paths in one quick pass, run by the local gate for EVERY app change on top of the suites
// the suite map picks, so an app-breaking bug is caught even when the map misses a dependency. Each step is a plain
// "does it still work" check; the detailed behaviour lives in the feature suites.
//   boot -> home -> a practice session -> a guided lesson's first steps -> Progress -> Settings -> offline reload
import { DIST, check, clickText, env, errors, exists, guidedUp, newPage, openLessonPage, openSettings, playRun, seedReturning, wait } from './harness.mjs'
import { startServer } from './server.mjs'

const tab = (page, label) => page.evaluate((l) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === l)?.click() }, label)

export async function canary() {
  console.log('\n== Canary: the main paths still work ==')
  // A private server the offline step can really stop (puppeteer's offline mode does not cover service-worker fetches).
  const server = await startServer(DIST)
  const ctx = await env.browser.createBrowserContext()
  try {
    const page = await newPage(ctx, { tag: 'CAN' })
    await page.goto(server.url + '/', { waitUntil: 'networkidle0' })
    const home = await page.waitForSelector('.home[data-ready]', { timeout: 15000 }).then(() => true, () => false)
    check('canary: the app boots to the Study home', home)
    if (!home) return

    // Practice: a few flashcards are answered and the session moves on.
    await seedReturning(page)
    await page.waitForSelector('.exercise-list', { timeout: 8000 })
    await clickText(page, 'Flashcards', '.exercise')
    let answered = 0
    for (let i = 0; i < 3; i++) {
      await page.waitForSelector('button.show, .answer-yes, .review-done', { timeout: 8000 }).catch(() => {})
      if (await exists(page, '.review-done')) break
      if (await exists(page, 'button.show')) await clickText(page, 'Show answer', 'button.show').catch(() => {})
      if (!(await page.waitForSelector('.answer-yes', { timeout: 4000 }).then(() => true, () => false))) break
      await page.click('.answer-yes')
      answered++
      await wait(150)
    }
    check('canary: a practice session shows cards and takes answers', answered >= 1, `answered ${answered}`)

    // A guided lesson: open the lesson page, start, answer the first steps (right answers).
    const T = env.target
    await openLessonPage(page, T.book, T.lesson, server.url)
    await page.click('.guided-card .primary')
    await guidedUp(page)
    const log = await playRun(page, { prefix: 'canary', overflow: false, shots: false, netWords: [], stopAfter: 6, decide: (s) => (s.type === 'speak-line' ? 'selfreport-yes' : 'correct') })
    check('canary: a guided lesson runs its first steps', log.answered >= 3, JSON.stringify({ answered: log.answered, types: log.types }))

    // Progress and Settings open.
    await page.goto(server.url + '/', { waitUntil: 'load' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await tab(page, 'Progress')
    check('canary: the Progress tab opens', await page.waitForFunction(() => document.querySelector('.tabs button.active')?.textContent === 'Progress' && document.querySelector('main, .progress, #root')?.textContent.length > 20, { timeout: 8000 }).then(() => true, () => false))
    await openSettings(page).then(() => check('canary: the Settings tab opens', true), (e) => check('canary: the Settings tab opens', false, String(e)))

    // Offline: once the service worker controls the page, the app still opens with the server gone.
    await page.goto(server.url + '/', { waitUntil: 'load' })
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload({ waitUntil: 'load' })
    const controlled = await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 8000 }).then(() => true, () => false)
    const errorsBefore = errors.length
    await server.close()
    let offline = false
    if (controlled) {
      await page.reload({ waitUntil: 'load' }).catch(() => {})
      offline = await page.waitForSelector('.home[data-ready]', { timeout: 15000 }).then(() => true, () => false)
    }
    check('canary: the app opens offline (service worker)', controlled && offline, JSON.stringify({ controlled, offline }))
    // With the server gone, background requests (e.g. /api/config) fail as they should: report them, don't count them.
    const net = []
    for (let i = errors.length - 1; i >= errorsBefore; i--) if (/net::ERR_/.test(errors[i])) net.push(errors.splice(i, 1)[0])
    if (net.length) console.log(`  (ignored ${net.length} expected offline network errors, e.g. ${net[0].slice(0, 120)})`)
  } finally {
    await ctx.close().catch(() => {})
    await server.close().catch(() => {})
  }
}
