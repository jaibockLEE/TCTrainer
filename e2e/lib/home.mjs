// Home screen entry to guided lessons, and guided-lesson time counting toward the day.
import { check, clickText, dbDump, env, exists, newPage, text, wait } from './harness.mjs'

export async function homeGuided() {
  console.log('\n== Home: Guided lessons panel and lesson time ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HG' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.daily-goal')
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
