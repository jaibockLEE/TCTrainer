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
}
