// Home screen entry to guided lessons, and guided-lesson time counting toward the day.
import { resolve } from 'node:path'
import { ARTIFACTS, check, clickText, dbDump, env, errors, exists, newPage, text, wait } from './harness.mjs'
import { installFake } from './board.mjs'

export async function homeGuided() {
  console.log('\n== Home: Guided lessons panel and lesson time ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HG' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await page.waitForSelector('.guided-panel', { timeout: 5000 }).catch(() => {})
  check('Home shows the Guided lessons panel', await exists(page, '.guided-panel'))
  const label = await text(page, '.guided-panel')
  check('panel names the lesson and has a progress hint', /Book \d+ · Lesson \d+/.test(label ?? '') && /of \d+ in Book \d+, \d+ completed overall/.test(label ?? ''), label ?? '')
  check('panel has a Continue/Start button', await exists(page, '.guided-continue'))
  check('lesson list rows have a Guided button', await exists(page, '.lesson-guided'))
  const practice = await page.evaluate(() => [...document.querySelectorAll('.today button.secondary')].map((b) => b.textContent ?? ''))
  check('Study panel offers Review due words with a count (or Nothing due)', practice.some((t) => /^(Review due words \(\d+\)|Nothing due)$/.test(t.trim())), practice.join(' | '))
  check('the level/XP bar is the first thing on Home, once', await page.evaluate(() => document.querySelector('.home')?.firstElementChild?.classList.contains('xp-card') && document.querySelectorAll('.xp-card').length === 1))
  check('no horizontal overflow at 390px', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  check('Home has no "Today\'s goal" card (its completion messages live after lessons and exercises)', await page.evaluate(() => !document.querySelector('.daily-goal') && ![...document.querySelectorAll('.home h2, .home h3')].some((h) => /Today.s goal/.test(h.textContent))))
  check('the level is a number in a ring (progressbar) in the one XP box, with the weekly bar to its right', await page.evaluate(() => {
    const ring = document.querySelector('.xp-card .xp-ring'); const w = document.querySelector('.xp-card .xp-week [role="progressbar"]')
    return !!ring && ring.getAttribute('role') === 'progressbar' && /^\d+$/.test(ring.textContent.trim()) && !!ring.getAttribute('aria-valuetext') && !!w && w.getBoundingClientRect().left >= ring.getBoundingClientRect().right - 1
  }))
  const head = await page.evaluate(() => {
    const h1 = document.querySelector('header.top h1').getBoundingClientRect(); const s = document.querySelector('header.top .streak-chip')
    const r = s?.getBoundingClientRect()
    return { label: s?.getAttribute('aria-label') ?? null, sameRow: !!r && r.top < h1.bottom && r.bottom > h1.top && r.left >= h1.right, h: Math.round(r?.height ?? 0), onlyOne: document.querySelectorAll('.streak-chip').length === 1 }
  })
  check('the streak counter sits in the header row beside the "TC Trainer" brand, with an accessible label', head.sameRow && head.onlyOne && /^(\d+ day streak.*|No streak yet)$/.test(head.label ?? ''), JSON.stringify(head))
  const carousel = await page.evaluate(() => ({ slides: document.querySelector('.carousel')?.getAttribute('data-slides'), dots: document.querySelectorAll('.car-dot').length, kind: document.querySelector('.car-slide')?.getAttribute('data-slide'), h: document.querySelector('.carousel-continue')?.getBoundingClientRect().height }))
  check('signed out, no focus: the strip holds only the continue slide, no dots or arrows, with a 44px button', carousel.slides === '1' && carousel.dots === 0 && carousel.kind === 'continue' && carousel.h >= 43.5, JSON.stringify(carousel))

  // On a phone the button can sit under the fixed tab bar until scrolled; a student scrolls it clear first.
  await page.$eval('.guided-continue', (b) => b.scrollIntoView({ block: 'center' }))
  await wait(200)
  await page.click('.guided-continue')
  await page.waitForSelector('.guided-app', { timeout: 10000 })
  check('tapping Continue opens a guided lesson', await exists(page, '.guided-app'))

  // Interact for a few seconds, then wait for the 30 s flush (or leave: the unmount flush saves it).
  for (let i = 0; i < 6; i++) { await page.mouse.move(40 + i * 10, 200); await wait(1000) }
  // The student switches away: the page turns hidden, which flushes the measured time.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await wait(800)
  const d = await dbDump(page)
  const day = (d.days ?? []).find((x) => x.lessonMs > 0)
  check('day record has lessonMs > 0 after time in a lesson', !!day && day.lessonMs >= 3000, JSON.stringify(day ?? d.days))
  await ctx.close()
  await expandedOnLoad()
  await nextInSequence()
  await carouselChecks()
}

/** The focus / continue strip against the fake board server: swipe, arrows, dots, dismiss for the week, offline, flags, 320px. */
async function carouselChecks() {
  console.log('\n== Home: this week\'s focus and continue carousel ==')
  const ctx = await env.browser.createBrowserContext()
  const FOCUS = ['2-3', '2-4']
  const slides = (p) => p.$eval('.carousel', (e) => e.getAttribute('data-slides')).catch(() => null)
  const open = async (p, opts) => {
    await p.setBypassServiceWorker(true)
    await p.setRequestInterception(true)
    await p.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped') } catch { /* ignore */ } })
    const f = installFake(p, opts)
    await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await p.waitForSelector('.home[data-ready]', { timeout: 10000 })
    return f
  }

  // ---- with a focus: two slides, focus first ------------------------------------------------
  const p = await newPage(ctx, { tag: 'HC' })
  const f = await open(p, { role: 'user', focus: FOCUS, hiddenMember: true })
  await p.waitForSelector('.carousel[data-slides="2"]', { timeout: 10000 })
  await p.waitForFunction(() => /The Braised Fish Is Very Delicious/.test(document.querySelector('.car-slide')?.textContent ?? ''), { timeout: 8000 }).catch(() => {})
  const first = await p.$eval('.car-slide[data-slide="focus"]', (e) => e.innerText.replace(/\s+/g, ' '))
  check('slide 1 is "This week\'s focus" with both chapters as Book · Lesson', /This week's focus/.test(first) && /Book 2 · Lesson 3/.test(first) && /Book 2 · Lesson 4/.test(first), first)
  check('the carousel sits right under the XP box', await p.evaluate(() => document.querySelector('.xp-card')?.nextElementSibling?.classList.contains('carousel')))
  check('only one fetch of /api/board/me, and only because the learner is signed in with Friends on', f.calls.filter((c) => c.path === '/api/board/me').length === 1)
  const ui = await p.evaluate(() => ({
    dots: [...document.querySelectorAll('.car-dot')].map((d) => ({ cur: d.getAttribute('aria-current'), w: d.getBoundingClientRect().width, h: d.getBoundingClientRect().height })),
    arrows: [...document.querySelectorAll('.car-arrow')].map((a) => ({ label: a.getAttribute('aria-label'), dis: a.disabled, w: a.getBoundingClientRect().width, h: a.getBoundingClientRect().height })),
    x: document.querySelector('.slide-x')?.getBoundingClientRect().height, region: document.querySelector('.carousel')?.getAttribute('aria-roledescription'),
    practice: [...document.querySelectorAll('.car-slide[data-slide="focus"] .lb-practise')].map((b) => ({ t: b.textContent, h: b.getBoundingClientRect().height, l: b.getAttribute('aria-label') })),
  }))
  check('two dots (the first current) and prev/next arrows (prev disabled), all at least 44px tall', ui.dots.length === 2 && ui.dots[0].cur === 'true' && ui.dots[1].cur === null && ui.arrows.length === 2 && ui.arrows[0].dis && !ui.arrows[1].dis && [...ui.dots, ...ui.arrows].every((b) => b.h >= 43.5) && ui.arrows.every((a) => a.w >= 43.5), JSON.stringify(ui))
  check('the carousel is announced as a carousel and the "x" is 44px tall', ui.region === 'carousel' && ui.x >= 43.5)
  check('one "Practice this chapter" button per chapter, 44px tall, each named for its chapter', ui.practice.length === 2 && ui.practice.every((b) => b.t === 'Practice this chapter' && b.h >= 43.5) && /Book 2 lesson 3/.test(ui.practice[0].l), JSON.stringify(ui.practice))
  await p.screenshot({ path: resolve(ARTIFACTS, 'home-carousel-focus-390.png') })
  // next arrow moves to the continue slide, the dot follows
  await p.click('.car-arrow[aria-label="Next card"]')
  await p.waitForFunction(() => { const t = document.querySelector('.car-track'); return Math.abs(t.scrollLeft - t.clientWidth) <= 2 }, { timeout: 4000 }).catch(() => {})
  const second = await p.evaluate(() => ({ cur: document.querySelector('.car-dot:nth-child(2)')?.getAttribute('aria-current'), left: Math.round(document.querySelector('.car-track').scrollLeft), w: Math.round(document.querySelector('.car-track').clientWidth), text: document.querySelector('.car-slide[data-slide="continue"]')?.innerText.replace(/\s+/g, ' ') }))
  check('next arrow scrolls to slide 2, "Start here" / "Book 1 · Lesson 1" with Start', second.cur === 'true' && Math.abs(second.left - second.w) <= 2 && /Start here/.test(second.text) && /Book 1 · Lesson 1/.test(second.text), JSON.stringify(second))
  await p.screenshot({ path: resolve(ARTIFACTS, 'home-carousel-continue-390.png') })
  // keyboard: focus the track, ArrowLeft goes back
  await p.focus('.car-track')
  await p.keyboard.press('ArrowLeft')
  await p.waitForFunction(() => document.querySelector('.car-track').scrollLeft <= 2, { timeout: 4000 }).catch(() => {})
  await wait(200)
  const kb = await p.evaluate(() => ({ cur: document.querySelector('.car-dot:nth-child(1)')?.getAttribute('aria-current'), left: document.querySelector('.car-track').scrollLeft, active: document.activeElement?.className }))
  check('keyboard: ArrowLeft on the strip returns to slide 1', kb.cur === 'true' && kb.left <= 2, JSON.stringify(kb))
  // a swipe is a native scroll: scroll the track by hand and the dot follows
  await p.$eval('.car-track', (t) => { t.style.scrollBehavior = 'auto'; t.scrollLeft = t.clientWidth })
  await p.waitForFunction(() => document.querySelector('.car-dot:nth-child(2)')?.getAttribute('aria-current') === 'true', { timeout: 4000 }).catch(() => {})
  check('swiping (scrolling) to slide 2 moves the dot, and the track snaps (scroll-snap)', (await p.$eval('.car-dot:nth-child(2)', (d) => d.getAttribute('aria-current'))) === 'true' && (await p.$eval('.car-track', (t) => getComputedStyle(t).scrollSnapType)).startsWith('x'))
  // Continue launches the guided lesson
  await p.$eval('.carousel-continue', (b) => b.click())
  await p.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('Start/Continue on slide 2 opens the guided lesson', await exists(p, '.guided-app'))
  await p.close()

  // ---- Practice this chapter opens that lesson; the x hides the focus for the week -----------
  const q = await newPage(ctx, { tag: 'HC2' })
  const f2 = await open(q, { role: 'user', focus: FOCUS, hiddenMember: true })
  await q.waitForSelector('.carousel[data-slides="2"]', { timeout: 10000 })
  await q.waitForSelector('.car-slide[data-slide="focus"] .lb-practise', { timeout: 8000 })
  await q.click('.slide-x')
  await wait(400)
  const afterX = await q.evaluate(() => ({ slides: document.querySelector('.carousel')?.getAttribute('data-slides'), dots: document.querySelectorAll('.car-dot, .car-arrow').length, kind: document.querySelector('.car-slide')?.getAttribute('data-slide'), key: localStorage.getItem('tct.focusHidden'), focus: !!document.querySelector('[data-slide="focus"]') }))
  check('the small x hides the focus slide: only the continue slide is left, no dots, the week is remembered', afterX.slides === '1' && afterX.dots === 0 && afterX.kind === 'continue' && !afterX.focus && /^\d{4}-\d{2}-\d{2}$/.test(afterX.key ?? ''), JSON.stringify(afterX))
  await q.reload({ waitUntil: 'networkidle0' })
  await q.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await wait(800)
  check('after a reload the focus is still hidden this week', (await slides(q)) === '1' && !(await exists(q, '[data-slide="focus"]')))
  await q.evaluate(() => localStorage.setItem('tct.focusHidden', '2000-01-03'))
  await q.reload({ waitUntil: 'networkidle0' })
  await q.waitForSelector('.carousel[data-slides="2"]', { timeout: 10000 }).catch(() => {})
  check('a hide from another week does not apply: the focus is back', (await slides(q)) === '2')
  // offline: the last /me answer is cached, so the focus slide still shows
  const before = errors.length
  f2.offline = true
  await q.reload({ waitUntil: 'networkidle0' })
  await q.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await wait(800)
  check('offline: the focus slide still shows from the cached answer, and Home still renders', (await slides(q)) === '2')
  errors.length = before // the failed fetches above are the point of the test
  await q.evaluate(() => { document.querySelector('.car-slide[data-slide="focus"] .lb-practise')?.scrollIntoView({ block: 'center' }) })
  await q.click('.car-slide[data-slide="focus"] .lb-practise').catch(() => {})
  await q.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('"Practice this chapter" opens that guided lesson (Book 2 Lesson 3) from the Study tab', await exists(q, '.guided-app'))
  await q.close()

  // ---- no focus / flag off / signed out: nothing fetched or shown ------------------------------
  const n = await newPage(ctx, { tag: 'HC3' })
  const f3 = await open(n, { role: 'user', hiddenMember: true })
  await wait(600)
  check('a group without a focus: only the continue slide, no dots', (await slides(n)) === '1' && !(await exists(n, '.car-dot')))
  await n.close()
  const o = await newPage(ctx, { tag: 'HC4' })
  const f4 = await open(o, { role: 'user', focus: FOCUS, hiddenMember: true, leaderboard: false })
  await wait(600)
  check('Friends off on the server: no board request at all and no focus slide', !f4.calls.some((c) => c.path.startsWith('/api/board')) && (await slides(o)) === '1')
  await o.close()
  const g = await newPage(ctx, { tag: 'HC5' })
  const before5 = errors.length
  const f5 = await open(g, { role: 'user', focus: FOCUS, hiddenMember: true, signedIn: false })
  await wait(600)
  errors.length = before5 // the browser logs the signed-out 401 of /api/account/me; that is the expected answer here
  check('signed out: no board request and no focus slide', !f5.calls.some((c) => c.path.startsWith('/api/board')) && (await slides(g)) === '1')
  await g.close()
  void f3

  // ---- 320px, light and dark, reduced motion -------------------------------------------------------
  for (const scheme of ['light', 'dark']) {
    const w = await newPage(ctx, { tag: `HC320${scheme}`, width: 320, height: 640, scheme })
    await w.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }])
    await open(w, { role: 'user', focus: FOCUS, hiddenMember: true })
    await w.waitForSelector('.carousel[data-slides="2"]', { timeout: 10000 })
    await w.waitForSelector('.car-slide[data-slide="focus"] .lb-practise', { timeout: 8000 })
    await wait(500)
    check(`no horizontal overflow at 320px (${scheme}, focus carousel)`, await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check(`320px (${scheme}): slides fit the track, buttons fit inside the card`, await w.evaluate(() => { const c = document.querySelector('.car-slide[data-slide="focus"]').getBoundingClientRect(); return [...document.querySelectorAll('.car-slide[data-slide="focus"] button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right + 1 }) }))
    check(`reduced motion (${scheme}): the strip does not animate its scrolling`, (await w.$eval('.car-track', (t) => getComputedStyle(t).scrollBehavior)) === 'auto')
    await w.screenshot({ path: resolve(ARTIFACTS, `home-carousel-${scheme}-320.png`) })
    await w.close()
  }
  await ctx.close()
}

/** Writes finished guided lessons into the app's database: rows are [lessonId, minutesAgo]. */
async function seedLessons(page, rows) {
  await page.evaluate((rows) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction('lessons', 'readwrite')
      const st = tx.objectStore('lessons')
      st.clear()
      for (const [lessonId, ago] of rows) st.put({ lessonId, completedAt: new Date(Date.now() - ago * 60000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 10, missed: {} })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), rows)
}

async function suggested(page) {
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.guided-panel .where', { timeout: 8000 })
  return text(page, '.guided-panel .where')
}

async function nextInSequence() {
  console.log('\n== Home: next guided lesson follows the last completed one ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HN' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ dailyGoal: 40, activeLessons: ['1-1', '1-2'] })))
  await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seedLessons(page, [['1-1', 500], ['1-2', 400], ['2-1', 20], ['2-2', 10]])
  check('B2L2 finished, only Book 1 ticked: Home suggests Book 2 Lesson 3', (await suggested(page)) === 'Book 2 · Lesson 3', await text(page, '.guided-panel'))
  check('there is a "Choose another lesson" picker', /Choose another lesson/.test((await text(page, '.guided-picker summary')) ?? ''))
  await seedLessons(page, [['1-1', 500], ['1-2', 400], ['2-3', 20], ['2-4', 10]])
  check('latest completed is B2L4: suggests Book 2 Lesson 5 (not the ticked Book 1)', (await suggested(page)) === 'Book 2 · Lesson 5')
  await seedLessons(page, [['1-9', 20], ['1-10', 10]])
  check('last lesson of Book 1 done: suggests Book 2 Lesson 1', (await suggested(page)) === 'Book 2 · Lesson 1')
  await seedLessons(page, [['1-2', 30], ['1-3', 20], ['1-1', 10]])
  check('completed lessons are skipped: after B1L1 comes Book 1 Lesson 4', (await suggested(page)) === 'Book 1 · Lesson 4')
  await seedLessons(page, [])
  check('no history: first lesson of the first ticked book (Book 1 Lesson 1)', (await suggested(page)) === 'Book 1 · Lesson 1')
  await ctx.close()
}

/** Books with a ticked lesson open when Home loads; the rest are collapsed; a manual toggle survives re-renders. */
async function expandedOnLoad() {
  console.log('\n== Home: books with ticked lessons start expanded ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HB' })
  const open = () => page.evaluate(() => [...document.querySelectorAll('details.book')].map((d) => d.open))
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: ['2-1', '3-2'] })))
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('details.book')
  const o = await open()
  check('ticked lessons in Books 2 and 3 only: those two are expanded, the others collapsed', o.length >= 3 && o[0] === false && o[1] === true && o[2] === true && o.slice(3).every((x) => !x), JSON.stringify(o))
  // The learner opens Book 1 and closes Book 2; ticking a lesson (a re-render) must not undo either.
  await page.$eval('details.book:nth-of-type(1) summary', (s) => s.click())
  await page.$eval('details.book:nth-of-type(2) summary', (s) => s.click())
  await wait(200)
  await page.$eval('details.book:nth-of-type(1) .lesson-list input[type=checkbox]', (c) => c.click())
  await wait(300)
  const o2 = await open()
  check('manual toggles are kept after a selection change', o2[0] === true && o2[1] === false && o2[2] === true, JSON.stringify(o2))
  await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: [] })))
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('details.book')
  const o3 = await open()
  check('nothing ticked anywhere: only the first book is expanded', o3[0] === true && o3.slice(1).every((x) => !x), JSON.stringify(o3))
  await ctx.close()
}
