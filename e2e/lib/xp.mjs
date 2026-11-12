// XP UI: the Home level bar, the Summary level meter and level-up card, the "Show XP and levels" setting,
// 320px overflow and the Guided panel's Continue button not sitting under the tab bar.
import { resolve } from 'node:path'
import { ARTIFACTS, check, clickText, dbDump, env, exists, guidedUp, leaveSummary, nap, newPage, openLessonPage, openSettings, playRun, text, wait } from './harness.mjs'

const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `xp-${name}.png`) })

/** Puts `xp` on today's day record in the app's own database (the app must have opened it already). */
async function seedXp(page, xp) {
  await page.evaluate((xp) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const d = new Date()
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const tx = db.transaction('days', 'readwrite')
      const store = tx.objectStore('days')
      const g = store.get(date)
      g.onsuccess = () => store.put({ date, answers: {}, finished: [], ...(g.result ?? {}), xp })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), xp)
}

const home = async (page) => {
  await page.goto(env.base + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await page.waitForSelector('.xp-card:not(.xp-loading)', { timeout: 10000 }).catch(() => {})
  await wait(page.__reduced ? 0 : 500) // the ring's fill animation (real motion) needs its half second
}
const ringInfo = (page) => page.$eval('.xp-card .xp-ring', (e) => ({
  now: e.getAttribute('aria-valuenow'), min: e.getAttribute('aria-valuemin'), max: e.getAttribute('aria-valuemax'), label: e.getAttribute('aria-valuetext'), role: e.getAttribute('role'),
  num: e.querySelector('.xp-ring-num')?.textContent, circle: !!e.querySelector('svg circle.xp-ring-fill'),
  dash: Number(e.querySelector('.xp-ring-fill')?.getAttribute('stroke-dasharray')), off: Number(e.querySelector('.xp-ring-fill')?.getAttribute('stroke-dashoffset')),
})).catch(() => null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

export async function xp() {
  const T = env.target
  console.log('\n== XP: level bar, Summary, setting, layout ==')
  const ctx = await env.browser.createBrowserContext()
  let page = await newPage(ctx, { tag: 'XP', reduceMotion: false }) // real motion: this page sees the level-up count-up and the day-complete celebration as a person does

  // ---- a brand-new account -------------------------------------------------------------
  await home(page)
  check('Home shows the XP card', await exists(page, '.xp-card'))
  const fresh = await text(page, '.xp-card')
  check('new account: tier and an honest first-level line', /\w+ · Your first level is \d+ XP/.test(fresh ?? ''), fresh ?? '')
  const ring = await ringInfo(page)
  check('the level is a number inside a ring that is a progressbar with min/max/now and a spoken label', !!ring && ring.role === 'progressbar' && ring.circle && ring.min === '0' && Number(ring.max) > 0 && ring.now === '0' && /^(Level \d+|Getting started), /.test(ring.label ?? '') && /^\d+$/.test(ring.num ?? ''), JSON.stringify(ring))
  check('new account: the ring starts visibly filled (but aria-valuenow is 0)', !!ring && ring.off < ring.dash - 4, JSON.stringify(ring))
  check('the weekly XP is a straight bar beside the ring, on the same row', await page.evaluate(() => { const r = document.querySelector('.xp-ring').getBoundingClientRect(); const w = document.querySelector('.xp-week .xp-track').getBoundingClientRect(); return w.left >= r.right - 1 && w.top < r.bottom && w.height < 16 && w.width > 60 }))
  check('one XP box, the first block on Home, and no separate level bar, weekly card or standalone Today\'s goal card (the goal is a slide in the strip)', await page.evaluate(() => document.querySelector('#study-panel-today')?.firstElementChild?.classList.contains('xp-card') && document.querySelectorAll('.xp-card').length === 1 && !document.querySelector('.weekly-card, .daily-goal') && !!document.querySelector('.carousel [data-slide="goal"]') && !document.querySelector('.home > .goal-slide, .home > .goal-recap') && document.querySelectorAll('.xp-ring').length === 1))
  const pressure = /lose|lost|streak|expire|hurry|ends in|countdown/i.test(fresh ?? '')
  check('XP card has no pressure copy', !pressure, fresh ?? '')
  await snap(page, 'home-fresh-light-390')

  // ---- nothing is covered by the tab bar when scrolled to the end ---------------------------
  await page.waitForSelector('.carousel-continue', { timeout: 5000 }).catch(() => {})
  const endGap = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight)
    const last = document.querySelector('.home').lastElementChild.getBoundingClientRect()
    return { lastBottom: Math.round(last.bottom), tabsTop: Math.round(document.querySelector('nav.tabs').getBoundingClientRect().top) }
  })
  check('scrolled to the end, the last panel clears the tab bar', endGap.lastBottom <= endGap.tabsTop, JSON.stringify(endGap))

  // ---- Continue is not under the tab bar on the first screen at 390x844 (goal already chosen) ----
  const gp = await newPage(ctx, { tag: 'XPgp' })
  await gp.goto(env.base + '/', { waitUntil: 'load' })
  await gp.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ dailyGoal: 40 })))
  await home(gp)
  await gp.waitForSelector('.carousel-continue', { timeout: 5000 }).catch(() => {})
  const cover = await gp.evaluate(() => {
    const b = document.querySelector('.carousel-continue')
    if (!b) return null
    window.scrollTo(0, 0)
    const r = b.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const tabs = document.querySelector('nav.tabs').getBoundingClientRect()
    return { bottom: Math.round(r.bottom), tabsTop: Math.round(tabs.top), vh: innerHeight, hit: at === b || b.contains(at) }
  })
  check('Continue is fully above the tab bar and hit-testable on first load at 390x844', !!cover && cover.hit && cover.bottom <= cover.tabsTop, JSON.stringify(cover))
  await snap(gp, 'home-goal-chosen-light-390')
  await gp.close()

  // ---- seeded XP changes the level ---------------------------------------------------------
  await seedXp(page, 1200)
  await home(page)
  const seeded = await text(page, '.xp-card')
  const seededRing = await ringInfo(page)
  check('seeded 1200 XP: ring says the level and "XP to level" (spoken like "Level 13, 390 XP to level 14"), no first-level line', /^Level [1-9]\d*, \d+ XP to level \d+$/.test(seededRing?.label ?? '') && Number(seededRing?.num) >= 1 && /\d+ XP to level \d+/.test(seeded ?? '') && !/first level/.test(seeded ?? ''), `${seeded} ${JSON.stringify(seededRing)}`)
  check('seeded: progressbar value is inside its range', await page.$eval('.xp-card .xp-ring', (e) => Number(e.getAttribute('aria-valuenow')) > 0 && Number(e.getAttribute('aria-valuenow')) <= Number(e.getAttribute('aria-valuemax'))))
  await snap(page, 'home-seeded-light-390')
  await seedXp(page, 0)

  // ---- 320px, light and dark ---------------------------------------------------------------
  for (const scheme of ['light', 'dark']) {
    const p = await newPage(ctx, { tag: `XP320${scheme}`, width: 320, height: 640, scheme })
    await home(p)
    check(`no horizontal overflow at 320px (${scheme}, new account)`, await noOverflow(p))
    await snap(p, `home-fresh-${scheme}-320`)
    await seedXp(p, 1200); await home(p)
    check(`no horizontal overflow at 320px (${scheme}, with XP)`, await noOverflow(p))
    await snap(p, `home-seeded-${scheme}-320`)
    await seedXp(p, 0)
    await p.close()
  }
  const dark = await newPage(ctx, { tag: 'XPdark', scheme: 'dark' })
  await home(dark)
  await snap(dark, 'home-fresh-dark-390')
  await dark.close()

  // ---- a guided run changes lifetime XP; the Summary shows the level move --------------------
  const beforeDump = await dbDump(page)
  const before = (beforeDump.days ?? []).reduce((n, d) => n + (d.xp ?? 0), 0)
  await openLessonPage(page, T.book, T.lesson)
  await page.click('.guided-card .primary')
  await guidedUp(page)
  let speak = 0
  await playRun(page, {
    prefix: 'xp', overflow: false, netWords: [],
    decide: (step) => (step.type === 'speak-line' ? ['selfreport-yes', 'skip'][speak++ % 2] : 'correct'),
  })
  check('run reached the Summary', await exists(page, '.gl-summary'))
  await page.waitForSelector('.xp-run', { timeout: 10000 }).catch(() => {})
  check('Summary shows the level meter as a progressbar', await exists(page, '.gl-summary .xp-run [role="progressbar"]'))
  await page.waitForSelector('.levelup-card', { timeout: 6000 }).catch(() => {})
  // A first run completes the day: the celebration covers the Summary until it is closed.
  if (await exists(page, '.celebration-continue')) { await page.click('.celebration-continue'); await nap(page, 100, 400) }
  const card = await text(page, '.levelup-card')
  check('a new account levels up in its first run: dismissible card, in an aria-live region, with level and tier', /Level up!/.test(card ?? '') && /(Level \d+|Getting started) · /.test(card ?? '') && (await exists(page, '.xp-live[aria-live="polite"] .levelup-card')), card ?? '')
  check('level-up is not full screen or a dialog', !(await exists(page, '.levelup-card[role="dialog"]')) && (await page.$eval('.levelup-card', (e) => e.getBoundingClientRect().height < innerHeight / 2)))
  await snap(page, 'summary-levelup-light-390')
  // The Summary is taller now that new words are drilled (more answers listed): centre the card first, puppeteer's own scroll can leave it under the sticky top bar.
  await page.$eval('.levelup-card button', (e) => e.scrollIntoView({ block: 'center' })).catch(() => {})
  await page.click('.levelup-card button').catch(() => {})
  check('the level-up card can be dismissed', !(await exists(page, '.levelup-card')))
  const afterDump = await dbDump(page)
  const after = (afterDump.days ?? []).reduce((n, d) => n + (d.xp ?? 0), 0)
  check('lifetime XP in IndexedDB grew after the run', after > before, `${before} -> ${after}`)
  await leaveSummary(page)
  await home(page)
  const afterText = await text(page, '.xp-card')
  check('back on Home the XP box shows the new level and no first-level line', /^Level [1-9]\d*, /.test((await ringInfo(page))?.label ?? '') && !/first level/.test(afterText ?? ''), afterText ?? '')
  await snap(page, 'home-after-run-light-390')

  // ---- the setting hides all XP UI ---------------------------------------------------------
  await openSettings(page, 'Display')
  await page.waitForFunction(() => [...document.querySelectorAll('label')].some((l) => /Show XP and levels/.test(l.textContent)), { timeout: 5000 })
  const on = await page.evaluate(() => [...document.querySelectorAll('label')].find((l) => /Show XP and levels/.test(l.textContent)).querySelector('input').checked)
  check('"Show XP and levels" is on by default', on)
  await page.evaluate(() => [...document.querySelectorAll('label')].find((l) => /Show XP and levels/.test(l.textContent)).querySelector('input').click())
  await clickText(page, 'Study', '.tabs button')
  await page.waitForSelector('.home[data-ready]')
  await nap(page, 100, 300)
  check('with the setting off, the XP card is gone from Home', !(await exists(page, '.xp-card')))
  await ctx.close()

  // Summary with XP hidden: its own page so the setting is set before the run.
  const ctx2 = await env.browser.createBrowserContext()
  const p2 = await newPage(ctx2, { tag: 'XPoff' })
  await p2.goto(env.base + '/', { waitUntil: p2.__fast ? 'load' : 'networkidle0' })
  await p2.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ showXp: false })))
  await openLessonPage(p2, T.book, T.lesson)
  await p2.click('.guided-card .primary')
  await guidedUp(p2)
  let sp = 0
  await playRun(p2, { prefix: 'xpoff', overflow: false, netWords: [], decide: (step) => (step.type === 'speak-line' ? ['selfreport-yes', 'skip'][sp++ % 2] : 'correct') })
  await nap(p2, 800, 2500) // a negative check (no XP anywhere): give the XP panel and level-up card time to show up if they were going to
  const sum = await text(p2, '.gl-summary')
  check('with the setting off, the Summary has no XP, level or level-up', !!sum && !/XP|Level up|Level \d/.test(sum) && !(await exists(p2, '.xp-run')) && !(await exists(p2, '.levelup-card')), (sum ?? '').slice(0, 300))
  await ctx2.close()
}
