// Book files kept after their first use (app/src/lib/mediaCache.ts, src/sw.ts), run by the `offline` suite:
//  - opening a guided lesson warms its recording and the words it teaches (one full download per file, no byte ranges);
//  - requests for a file not yet stored share one download;
//  - a word played once online plays again with the server stopped; byte ranges are answered 206 from the stored copy;
//  - a lesson opened once online opens again offline;
//  - the kept copies do not count as a saved book, and saving the book moves them instead of downloading again.
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { DIST, check, env, errors, exists, guidedUp, newPage, openLessonPage, wait } from './harness.mjs'
import { startServer } from './server.mjs'

const RUNTIME = 'media-runtime-v1'

export async function mediaCache() {
  const T = env.target
  console.log('\n== Audio kept after first use ==')
  const log = []
  let server = await startServer(DIST, 0, { log })
  const BASE = server.url
  const lesson = JSON.parse(readFileSync(resolve(DIST, `lessons/${T.id}.json`), 'utf8'))
  const track = '/' + Object.values(lesson.audio?.tracks ?? {})[0]?.src
  const trackSize = statSync(resolve(DIST, '.' + track)).size
  const manifest = JSON.parse(readFileSync(resolve(DIST, 'audio/manifest.json'), 'utf8'))
  const bookName = `Book ${T.book}`

  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'MEDIA' })
  const before = errors.length
  try {
    await page.goto(BASE + '/', { waitUntil: 'load' })
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload({ waitUntil: 'load' })
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 10000 }).catch(() => {})
    const kept = () => page.evaluate(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname), RUNTIME)
    const waitKept = async (pred, ms = 15000) => {
      const end = Date.now() + ms
      let keys = await kept()
      while (!pred(keys) && Date.now() < end) { await wait(200); keys = await kept() }
      return keys
    }

    // --- opening a lesson warms its recording and words ---------------------------------------
    await openLessonPage(page, T.book, T.lesson, BASE)
    await page.click('.guided-card .primary')
    await guidedUp(page)
    const warmWordRe = /^\/audio\/[^/]+\.mp3$/
    let keys = await waitKept((k) => k.includes(track) && k.some((p) => warmWordRe.test(p)))
    check('lesson opens: its recording is fetched in the background and kept', keys.includes(track), `${keys.length} kept`)
    check('lesson opens: recordings of the words it teaches are kept too', keys.some((p) => warmWordRe.test(p)), keys.filter((p) => warmWordRe.test(p)).length + ' words')
    check(`lesson opens: the lesson file is kept after its first use (lessons/${T.id}.json)`, keys.includes(`/lessons/${T.id}.json`))
    // The player's own byte-range request of a big file goes to the network meanwhile (no slower first play; mediaCache.ts
    // waitForDownload), but the whole file is downloaded exactly once although the player and the warm-up both asked.
    const trackHits = log.filter((l) => l.path === track)
    check('the recording is downloaded whole exactly once (any other request for it is the player\'s byte range)',
      trackHits.filter((l) => !l.range).length === 1 && trackHits.every((l) => !l.range || /^bytes=/.test(l.range)), JSON.stringify(trackHits))
    check('a lesson opened once does not count as a saved book', !(await page.evaluate((name) => {
      const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === name)
      return !!d?.querySelector('.offline-chip.done')
    }, bookName)))

    // --- concurrent requests for a file not yet kept share one download -------------------------
    // Clips of another book: never part of this lesson's warm-up.
    const fresh = manifest.filter((id) => !id.startsWith(`b${T.book}-`) && !keys.includes(`/audio/${id}.mp3`))
    const [shared, played] = [fresh[fresh.length - 1], fresh[fresh.length - 2]]
    const sharedUrl = `/audio/${shared}.mp3`
    const answers = await page.evaluate(async (url) => Promise.all([
      fetch(url, { headers: { Range: 'bytes=0-1' } }), fetch(url, { headers: { Range: 'bytes=0-' } }), fetch(url),
    ].map(async (p) => { const r = await p; return [r.status, (await r.arrayBuffer()).byteLength] })), sharedUrl)
    const sharedHits = log.filter((l) => l.path === sharedUrl)
    check('three requests at once for a new clip: one whole download', sharedHits.length === 1 && !sharedHits[0].range, JSON.stringify(sharedHits))
    check('...and each gets its answer (206 for byte ranges, 200 for the whole file)',
      answers[0][0] === 206 && answers[0][1] === 2 && answers[1][0] === 206 && answers[2][0] === 200 && answers[1][1] === answers[2][1], JSON.stringify(answers))

    // --- a word played once online plays again offline -------------------------------------------
    const playedUrl = `/audio/${played}.mp3`
    const play = (url, at = 0) => page.evaluate(async (url, at) => {
      const a = new Audio(url)
      await new Promise((ok) => { a.addEventListener('loadedmetadata', ok, { once: true }); a.addEventListener('error', ok, { once: true }) })
      if (at) a.currentTime = at
      try { await a.play() } catch { /* reported below */ }
      const end = Date.now() + 3000
      while (a.currentTime <= at && !a.error && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
      a.pause()
      return { t: a.currentTime, error: a.error?.code ?? null }
    }, url, at)
    const online = await play(playedUrl)
    check('a word clip plays online', online.t > 0 && online.error === null, JSON.stringify(online))
    keys = await waitKept((k) => k.includes(playedUrl), 5000)
    check('...and is kept after that first play', keys.includes(playedUrl))

    await server.close()
    const offline = await play(playedUrl)
    check('server stopped: the word played once online plays again', offline.t > 0 && offline.error === null, JSON.stringify(offline))
    const ranged = await page.evaluate(async (url) => {
      const r = await fetch(url, { headers: { Range: 'bytes=100-199' } })
      return { status: r.status, range: r.headers.get('Content-Range'), bytes: (await r.arrayBuffer()).byteLength }
    }, track)
    check('server stopped: a byte range of the kept recording is answered 206 from the device',
      ranged.status === 206 && ranged.bytes === 100 && ranged.range === `bytes 100-199/${trackSize}`, JSON.stringify(ranged))
    const line = await play(track, 2)
    check('server stopped: the lesson recording plays from the middle (a seek)', line.t > 2 && line.error === null, JSON.stringify(line))
    await openLessonPage(page, T.book, T.lesson, BASE)
    await page.click('.guided-card .primary')
    await guidedUp(page)
    check('server stopped: the lesson opened once online opens again', !(await exists(page, '.gl-error')))

    // --- saving the book moves the kept copies (no second download) ------------------------------
    server = await startServer(DIST, server.port, { log })
    await page.goto(BASE + '/', { waitUntil: 'load' })
    await page.waitForSelector('details.book')
    const mark = log.length
    await page.evaluate((name) => {
      const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === name)
      d.querySelector('button.offline-chip').click()
    }, bookName)
    let done = false
    for (let i = 0; i < 750 && !done; i++) {
      await wait(200)
      done = await page.evaluate((name) => {
        const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === name)
        return !!d?.querySelector('.offline-chip.done')
      }, bookName)
    }
    check(`${bookName} saves for offline use`, done)
    check('saving the book reuses the kept recording (not downloaded again)', !log.slice(mark).some((l) => l.path === track))
    keys = await kept()
    const media = await page.evaluate(async () => (await (await caches.open('books-media-v1')).keys()).map((r) => new URL(r.url).pathname))
    check('...it moved into the saved book and is no longer kept twice', media.includes(track) && !keys.includes(track))
  } finally {
    const bad = []
    for (let i = errors.length - 1; i >= before; i--) if (/net::ERR_|Failed to fetch/.test(errors[i])) bad.push(errors.splice(i, 1)[0])
    if (bad.length) console.log(`  (ignored ${bad.length} network errors while the server was stopped, e.g. ${bad[0].slice(0, 120)})`)
    await ctx.close()
    await server.close().catch(() => {})
  }
}
