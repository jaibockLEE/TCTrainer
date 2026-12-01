// Data-layer (Dexie upgrade, backups) and offline checks for guided lessons.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DIST, ROOT, check, clickText, dbDump, env, errors, exists, guidedUp, nap, newPage, openLessonPage, openSettings, playRun, shot, text, wait } from './harness.mjs'
import { startServer } from './server.mjs'
import { mediaCache } from './mediacache.mjs'

// ------------------------------------------------------------------------------------
export async function dexie() {
  const T = env.target
  const BASE = env.base
  console.log('\n== Dexie v2 -> v3 upgrade and backups ==')
  const tmp = mkdtempSync(join(tmpdir(), 'tct-e2e-'))
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'DX' })
  // Chrome asks for /favicon.ico on the bare JSON page used to seed the old database; answer it so it is not logged as a 404.
  await page.setRequestInterception(true)
  page.on('request', (r) => (/favicon\.ico$/.test(r.url()) ? r.respond({ status: 204 }) : r.continue()))
  page.on('response', (r) => { if (r.status() >= 400) console.log('  [http ' + r.status() + '] ' + r.url()) })

  // A database exactly as the previous release (Dexie schema v2 = IndexedDB version 20) leaves it.
  await page.goto(BASE + '/audio/manifest.json')
  await page.evaluate(() => new Promise((res, rej) => {
    const req = indexedDB.open('tctrainer', 20)
    req.onupgradeneeded = () => {
      const db = req.result
      const cards = db.createObjectStore('cards', { keyPath: 'id' })
      for (const i of ['wordId', 'skill', 'due', 'state', 'introduced']) cards.createIndex(i, i)
      const reviews = db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true })
      reviews.createIndex('cardId', 'cardId'); reviews.createIndex('reviewedAt', 'reviewedAt')
      const days = db.createObjectStore('days', { keyPath: 'date' })
      const now = new Date()
      cards.add({ id: 'b1-1-1:pinyin', wordId: 'b1-1-1', skill: 'pinyin', due: now, last_review: new Date(now.getTime() - 86400e3), state: 2, introduced: '2026-10-01', stability: 5, difficulty: 5, elapsed_days: 0, scheduled_days: 3, learning_steps: 0, reps: 2, lapses: 0 })
      for (let i = 0; i < 3; i++) reviews.add({ cardId: 'b1-1-1:pinyin', rating: 3, stateBefore: 2, reviewedAt: new Date(now.getTime() - i * 3600e3), durationMs: 900 })
      days.add({ date: '2026-10-20', answers: { pinyin: 12 }, finished: ['pinyin'], complete: true })
    }
    req.onsuccess = () => { req.result.close(); res() }
    req.onerror = () => rej(req.error)
  }))
  await page.goto(BASE + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
  if (page.__fast) await page.waitForSelector('.home[data-ready]', { timeout: 15000 }) // (the upgrade has run by the time Home renders)
  await nap(page, 200, 800)
  let d = await dbDump(page)
  check('v2 DB opens in new build: upgraded to the current schema (IDB version 70, Dexie v7)', d.version === 70, `version=${d.version}`)
  check('v2->v3: lessons table exists', d.stores.includes('lessons'), d.stores.join(','))
  check('v2->v3: old data intact (card, 3 reviews, old day)', d.cards.some((c) => c.id === 'b1-1-1:pinyin') && d.reviews.length === 3 && d.days.some((x) => x.date === '2026-10-20' && x.answers.pinyin === 12), `cards=${d.cards.length} reviews=${d.reviews.length} days=${d.days.length}`)
  check('Home renders after upgrade', await exists(page, '.home[data-ready]'))

  // ---- format 1 backup (fixtures/old-backup.json) -----------------------------------------
  const goSettings = async () => { await openSettings(page, 'Your data'); await nap(page, 100, 300) }
  const upload = async (path) => { await (await page.$('input[type=file]')).uploadFile(path) }
  await goSettings()
  check('Settings restore text mentions lesson progress', /lesson progress/.test(await text(page, '.settings')))
  await upload(resolve(ROOT, 'fixtures/old-backup.json'))
  await page.waitForSelector('.restore-confirm, .error-text')
  const rc1 = await text(page, '.restore-confirm')
  check('format-1 backup: confirm dialog shown (no lessons line)', rc1 && /1 cards, 36 answers/.test(rc1) && !/lesson/.test(rc1.replace(/lesson progress/, '')), rc1)
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), clickText(page, 'Replace my progress')])
  await nap(page, 300, 800)
  d = await dbDump(page)
  check('format-1 restore: cards/reviews restored, lessons cleared, days rebuilt', d.cards.some((c) => c.id === 'b1-1-1:pinyin') && d.reviews.length === 36 && d.lessons.length === 0 && d.days.length > 0, `cards=${d.cards.length} reviews=${d.reviews.length} lessons=${d.lessons.length} days=${d.days.length}`)

  // ---- format 3 round trip including lessons ---------------------------------------------
  await page.evaluate((id) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(['lessons', 'days'], 'readwrite')
      tx.objectStore('lessons').put({ lessonId: id, completedAt: new Date('2026-10-28T10:00:00Z'), runs: 2, bestAccuracy: 0.9, lastAccuracy: 0.8, xpTotal: 300, missed: { [`b${id}-1`]: 1 } })
      tx.objectStore('days').put({ date: '2026-10-28', answers: { lesson: 31, speaking: 1 }, finished: [], xp: 123 })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), T.id)
  const missedKey = `b${T.id}-1`
  await page.evaluate(() => { const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return o.call(URL, b) } })
  await goSettings()
  await clickText(page, 'Download a backup'); await nap(page, 300, 800)
  const exported = await page.evaluate(() => window.__blob?.text())
  const b3 = JSON.parse(exported)
  check('export is the current backup format (5) with lessons + day xp', b3.format === 5 && b3.lessons?.length === 1 && b3.days.some((x) => x.xp === 123), `format=${b3.format} lessons=${b3.lessons?.length}`)
  const f3 = join(tmp, 'backup3.json'); writeFileSync(f3, exported)
  const b2 = { ...b3, format: 2 }; delete b2.lessons
  const f2 = join(tmp, 'backup2.json'); writeFileSync(f2, JSON.stringify(b2))
  const f9 = join(tmp, 'backup9.json'); writeFileSync(f9, JSON.stringify({ ...b3, format: 9 }))
  // wipe lessons + days, then restore
  await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('tctrainer')
    r.onsuccess = () => { const db = r.result; const tx = db.transaction(['lessons', 'days'], 'readwrite'); tx.objectStore('lessons').clear(); tx.objectStore('days').clear(); tx.oncomplete = () => { db.close(); res() } }
  }))
  await upload(f3)
  await page.waitForSelector('.restore-confirm')
  const rc3 = await text(page, '.restore-confirm')
  check('format-3 confirm text mentions lesson count', /1 lesson completed/.test(rc3), rc3)
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), clickText(page, 'Replace my progress')])
  await nap(page, 300, 800)
  d = await dbDump(page)
  const lr = d.lessons[0]
  check('format-3 round trip: lesson row restored (dates revived)', d.lessons.length === 1 && lr.runs === 2 && lr.xpTotal === 300 && lr.completedAt.startsWith('2026-10-28') && lr.missed[missedKey] === 1, JSON.stringify(lr))
  check('format-3 round trip: days.xp and answers.lesson restored', d.days.some((x) => x.date === '2026-10-28' && x.xp === 123 && x.answers.lesson === 31))
  // the restored row feeds the UI
  await page.goto(BASE + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
  await page.waitForSelector('details.book')
  await page.evaluate((book, lesson) => {
    const b = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === `Book ${book}`); b.open = true
    ;[...b.querySelectorAll('.lesson-open')].find((x) => x.querySelector('.lesson-name').textContent.trim() === `Lesson ${lesson}`).click()
  }, T.book, T.lesson)
  await page.waitForSelector('.guided-card')
  check('restored lesson row shows "Completed" on the lesson page', /Completed/.test(await text(page, '.guided-card')), await text(page, '.guided-card'))

  // ---- format 2 file (no lessons key) and a too-new file ---------------------------------
  await goSettings()
  await upload(f2)
  await page.waitForSelector('.restore-confirm')
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), clickText(page, 'Replace my progress')])
  await nap(page, 300, 800)
  d = await dbDump(page)
  check('format-2 backup restores (lessons cleared, days intact)', d.lessons.length === 0 && d.days.some((x) => x.xp === 123), `lessons=${d.lessons.length}`)
  await goSettings()
  await upload(f9)
  await page.waitForSelector('.error-text')
  check('format-9 backup refused as newer version', /newer version/.test(await text(page, '.error-text')), await text(page, '.error-text'))
  await ctx.close()
}

// ------------------------------------------------------------------------------------
export async function offline() {
  const T = env.target
  const { browser } = env
  console.log('\n== Offline ==')
  // A private server we can really stop (puppeteer's offline mode does not cover service-worker fetches).
  let server = await startServer(DIST)
  const BASE = server.url
  const bookLessons = env.index.filter((l) => l.book === T.book)
  const bookName = `Book ${T.book}`
  const openPage = (p) => openLessonPage(p, T.book, T.lesson, BASE)
  const swReady = async (page) => {
    await page.goto(BASE + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload({ waitUntil: page.__fast ? 'load' : 'networkidle0' })
    if (page.__fast) await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 5000 }).catch(() => {})
    else await wait(500)
    return page.evaluate(() => !!navigator.serviceWorker.controller)
  }
  const idRe = T.id.replace(/[-.]/g, '\\$&')

  // --- not saved: opening a lesson offline explains what to do -----------------------------
  {
    const ctx = await browser.createBrowserContext()
    const page = await newPage(ctx, { tag: 'OFF0' })
    const controlled = await swReady(page)
    check('service worker controls the page', controlled)
    const keys = await page.evaluate(async () => {
      const out = []
      for (const k of await caches.keys()) out.push(...(await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname))
      return out
    })
    check('lessons/index.json is in the precache', keys.some((k) => k.endsWith('/lessons/index.json')), `${keys.length} cached urls`)
    check('lesson JSON/mp3 are NOT precached (per-book download only)', !keys.some((k) => new RegExp(`lessons/${idRe}\\.json|${idRe}-text\\.mp3`).test(k)))
    const before = errors.length
    await server.close()
    await openPage(page)
    check('offline + unsaved: guided card still renders (index precached)', await exists(page, '.guided-card'))
    // (navigator.onLine stays true when only the server is stopped, so the card's "Needs a connection" hint cannot be checked here.)
    await page.click('.guided-card .primary')
    await page.waitForSelector('.gl-error', { timeout: 8000 })
    const msg = await text(page, '.gl-error')
    check(`offline + unsaved: lesson fails with "Save ${bookName} offline" message`, new RegExp(`Save ${bookName} offline`).test(msg), msg)
    await shot(page, 'light-offline-error')
    noise(before)
    await ctx.close()
    server = await startServer(DIST, server.port)
  }

  // --- saved: download the book, then run offline ------------------------------------------
  {
    const ctx = await browser.createBrowserContext()
    const page = await newPage(ctx, { tag: 'OFF1' })
    await swReady(page)
    const chip = (sel) => page.evaluate((name, sel) => {
      const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === name)
      return sel === 'click' ? (d.querySelector('button.offline-chip').click(), true) : !!d.querySelector(sel)
    }, bookName, sel)
    await chip('click')
    let done = false
    for (let i = 0; i < 750 && !done; i++) { await nap(page, 200, 500); done = await chip('.offline-chip.done') }
    check(`${bookName} offline download completes`, done)
    const lessonRe = `\\/lessons\\/${T.book}-\\d+\\.json$`, mp3Re = `\\/lessons\\/audio\\/${T.book}-\\d+-text\\.mp3$`
    const cached = await page.evaluate(async (lessonRe, mp3Re) => {
      const keys = (await (await caches.open('books-media-v1')).keys()).map((r) => new URL(r.url).pathname)
      return { json: keys.filter((k) => new RegExp(lessonRe).test(k)).length, mp3: keys.filter((k) => new RegExp(mp3Re).test(k)).length }
    }, lessonRe, mp3Re)
    const packs = await (await fetch(BASE + '/books.json')).json()
    const pack = packs.books.find((b) => b.book === T.book)
    const n = bookLessons.length
    check(`books.json: ${bookName} lists ${n} guided lessons (matches lessons/index.json)`, pack.lessons === n && pack.files.filter(([u]) => /^lessons\//.test(u)).length === 2 * n, `lessons=${pack.lessons}`)
    check(`per-book download cached ${n} lesson JSON + ${n} mp3`, cached.json === n && cached.mp3 === n, JSON.stringify(cached))
    await page.evaluate(async () => { await fetch('/lessons/index.json') })

    const before = errors.length
    await server.close()
    await openPage(page)
    check('offline + saved: guided card present', await exists(page, '.guided-card'))
    await page.click('.guided-card .primary')
    await guidedUp(page)
    await nap(page, 100, 800)
    check('offline + saved: lesson loads (no error screen)', !(await exists(page, '.gl-error')))
    const net = []
    page.on('response', (r) => net.push({ url: r.url(), status: r.status(), sw: r.fromServiceWorker() }))
    let hits = 0
    const log = await playRun(page, {
      prefix: 'offline', overflow: false,
      dialogue: async (p) => {
        await p.evaluate(() => document.querySelectorAll('.gl-line')[1].querySelector('.gl-line-actions button').click())
        const heard = () => p.evaluate(() => [...window.__media].filter((m) => m.src.includes('lessons/audio') && m.currentTime > 0 && m.error === null).length)
        if (p.__fast) await p.waitForFunction(() => [...window.__media].some((m) => m.src.includes('lessons/audio') && m.currentTime > 0 && m.error === null), { timeout: 1500 }).catch(() => {})
        else await wait(1500)
        hits = await heard()
      },
      decide: () => 'correct',
    })
    check('offline: answered steps and reached practice', log.answered >= 6 && await exists(page, '.gl-summary'), `answered=${log.answered}`)
    check('offline: dialogue clip plays from the cached mp3', hits > 0, `elements=${hits}`)
    const mp3 = net.filter((r) => r.url.includes('lessons/audio'))
    check('offline: mp3 responses served by SW with 200/206', mp3.length === 0 || mp3.every((r) => r.status === 200 || r.status === 206), JSON.stringify(mp3.map((r) => [r.status, r.sw])))
    noise(before)
    await ctx.close()
  }
  await server.close()

  // --- not saved, but used once online: kept on the device (lib/mediacache.mjs) -------------------------------------
  await mediaCache()
}

/** Offline mode makes unrelated background requests fail; report those, don't count them. */
function noise(from) {
  const bad = []
  for (let i = errors.length - 1; i >= from; i--) if (/ERR_INTERNET_DISCONNECTED|net::ERR_/.test(errors[i])) bad.push(errors.splice(i, 1)[0])
  if (bad.length) console.log(`  (ignored ${bad.length} offline network errors, e.g. ${bad[0].slice(0, 120)})`)
}
