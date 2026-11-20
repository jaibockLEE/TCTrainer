// The Friday "You're one of our most active learners!" prompt (components/ActivePrompt.tsx, lib/activePrompt.ts), run as part of
// the feedback suite. A fake server (board.mjs installFake) signs in with a given role, or nobody. "Today" is set through the
// localhost-only hook window.__TCT_NOW__ (read from localStorage 'tct.e2e.now' on every page load, so a test can move the day and
// reload), and studied days are seeded into IndexedDB `days` as complete days (they count for the streak).
// Checked: on a Friday a signed-in learner (any role) with 3 studied days of the last 7 sees it once, after Study (Today) settles,
// as a proper modal dialog (labelled, focus inside and trapped, 44px buttons); "Maybe later", Escape and the backdrop close it
// and focus goes back; it does not come back on Study -> Progress -> Study, nor after a reload that same Friday (after Maybe later
// or after Give feedback); the following Friday it shows again; "Give feedback" opens the Feedback screen; never on another
// weekday, never with only 2 studied days, never signed out; 320px fits; the Chinese interface; reduced motion means no
// animation. Screenshots at 390px.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, putStore, wait } from './harness.mjs'
import { installFake } from './board.mjs'
import { checkFits } from './overflow.mjs'
import { smallTargets } from './a11y.mjs'

const DIALOG = '[data-testid="active-prompt"] [role="dialog"]'
const HEADLINE = "You're one of our most active learners!"
const SHOWN_KEY = 'tctrainer.activePrompt.shownOn'
// 2026-11-20 and 2026-11-27 are Fridays; 2026-11-26 is a Thursday. Local times.
const FRIDAY = '2026-11-20T10:00:00'
const NEXT_FRIDAY = '2026-11-27T10:00:00'
const THURSDAY = '2026-11-26T10:00:00'
/** Three studied days in the week ending on FRIDAY, and three in the week ending on NEXT_FRIDAY. */
const WEEK1 = ['2026-11-16', '2026-11-17', '2026-11-18']
const WEEK2 = ['2026-11-23', '2026-11-24', '2026-11-25']

const ready = (page) => page.waitForSelector('section.home[data-ready]', { timeout: 10000 })
const relaunch = async (page) => { await page.reload({ waitUntil: 'networkidle0' }); await ready(page) }
const setNow = (page, iso) => page.evaluate((iso) => localStorage.setItem('tct.e2e.now', iso), iso)
const forget = (page) => page.evaluate((k) => localStorage.removeItem(k), SHOWN_KEY)
const shownOn = (page) => page.evaluate((k) => localStorage.getItem(k), SHOWN_KEY)
/** Complete days under the current day rule (lib/streak.ts dayCounts): they count for the streak. */
const seedDays = async (page, dates) => { for (const date of dates) await putStore(page, 'days', { date, answers: {}, finished: [], rule: 2, complete: true }) }

/**
 * A browser context of its own (its own localStorage and IndexedDB), the app loaded on `now`, then `days` seeded and the app
 * relaunched (the first load only creates the database; with no studied days yet it cannot show the prompt).
 */
async function boot({ role = 'user', signedIn = true, width = 390, scheme = 'light', reduceMotion = true, zh = false, now = FRIDAY, days = WEEK1 } = {}) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'AP', width, scheme, reduceMotion, activePrompt: true })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  await page.evaluateOnNewDocument((zh, now) => {
    try {
      localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}')
      localStorage.setItem('tctrainer.settings', JSON.stringify({ uiLang: zh ? 'zh-TW' : 'en' }))
      if (!localStorage.getItem('tct.e2e.now')) localStorage.setItem('tct.e2e.now', now)
      window.__TCT_NOW__ = localStorage.getItem('tct.e2e.now')
    } catch { /* ignore */ }
  }, zh, now)
  // When Study became ready and when the prompt first appeared (page time), to see that it waits for the screen to settle.
  await page.evaluateOnNewDocument(() => {
    window.__apTimes = {}
    new MutationObserver(() => {
      const t = window.__apTimes
      if (t.ready === undefined && document.querySelector('section.home[data-ready]')) t.ready = performance.now()
      if (t.shown === undefined && document.querySelector('[data-testid="active-prompt"]')) t.shown = performance.now()
    }).observe(document, { subtree: true, childList: true, attributes: true })
  })
  const fake = installFake(page, { role, signedIn, leaderboard: false })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await ready(page)
  if (days.length) { await seedDays(page, days); await relaunch(page) }
  return { ctx, page, fake }
}

const appears = (page, timeout = 6000) => page.waitForSelector(DIALOG, { timeout }).then(() => true, () => false)
const gone = (page) => page.waitForFunction((s) => !document.querySelector(s), { timeout: 4000 }, '[data-testid="active-prompt"]').then(() => true, () => false)
const tab = (page, label) => page.evaluate((label) => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent.trim() === label)?.click(), label)
const press = (page, label) => page.evaluate((label) => [...document.querySelectorAll('[data-testid="active-prompt"] button')].find((b) => b.textContent.trim() === label)?.click(), label)

const describe = (page) => page.evaluate((sel) => {
  const d = document.querySelector(sel)
  const h = d && document.getElementById(d.getAttribute('aria-labelledby') ?? '')
  const r = d?.getBoundingClientRect()
  return {
    modal: d?.getAttribute('aria-modal'), title: h?.textContent.trim() ?? '', inside: !!d && d.contains(h),
    buttons: [...(d?.querySelectorAll('button') ?? [])].map((b) => b.textContent.trim()),
    focused: document.activeElement?.textContent.trim() ?? '', focusInside: !!d && d.contains(document.activeElement),
    left: r?.left, right: r?.right, vw: innerWidth, anim: d ? getComputedStyle(d).animationName : '',
  }
}, DIALOG)

export async function activePrompt() {
  // ---- a plain learner (role user), Friday, 3 studied days: once, dialog semantics, focus, close, no repeat ------------------
  {
    const { ctx, page } = await boot()
    check('Friday, signed in (plain user), 3 studied days: the "most active learners" prompt opens on Study (Today)', await appears(page))
    const times = await page.evaluate(() => window.__apTimes)
    check('it waits for the Study screen to settle first (about 0.8 s after it is ready)', times.shown - times.ready >= 600, JSON.stringify(times))
    check('opening it stores today\'s date (once a week)', (await shownOn(page)) === '2026-11-20', String(await shownOn(page)))
    const d = await describe(page)
    check('the prompt is a modal dialog labelled by its headline, with Give feedback and Maybe later',
      d.modal === 'true' && d.inside && d.title.startsWith(HEADLINE) && d.buttons.join('|') === 'Give feedback|Maybe later', JSON.stringify(d))
    check('focus moves into the dialog, onto Give feedback', d.focused === 'Give feedback' && d.focusInside, JSON.stringify(d))
    const small = await page.evaluate(smallTargets, 44, '[data-testid="active-prompt"]')
    check('the dialog\'s buttons are at least 44px', small.length === 0, small.join(' | '))
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
    const t1 = await describe(page)
    await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift')
    const t2 = await describe(page)
    check('Tab and Shift+Tab keep focus inside the dialog', t1.focusInside && t2.focusInside, JSON.stringify({ a: t1.focused, b: t2.focused }))
    await press(page, 'Maybe later')
    check('"Maybe later" closes it', await gone(page))
    const back = await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('#root'))
    check('after closing, focus is back on the page', back)
    await tab(page, 'Progress')
    await wait(400)
    await tab(page, 'Study')
    await ready(page)
    check('it does not come back on Study -> Progress -> Study in the same launch', !(await appears(page, 2200)))
    await relaunch(page)
    check('after Maybe later, reopening the app the same Friday does not show it again', !(await appears(page, 2500)))

    // The following Friday, with 3 studied days in that week: once more.
    await setNow(page, NEXT_FRIDAY)
    await seedDays(page, WEEK2)
    await relaunch(page)
    check('the following Friday it shows again', await appears(page))
    await page.keyboard.press('Escape')
    check('Escape closes it', await gone(page))
    check('the stored date moves to that Friday', (await shownOn(page)) === '2026-11-27', String(await shownOn(page)))

    // (forget the stored date to see the other ways to close it)
    await forget(page)
    await relaunch(page)
    await appears(page)
    await page.mouse.click(6, 6)
    check('a tap on the backdrop closes it', await gone(page))
    await forget(page)
    await relaunch(page)
    await appears(page)
    await press(page, 'Give feedback')
    const fb = await page.waitForSelector('section.feedback textarea', { timeout: 6000 }).then(() => true, () => false)
    check('"Give feedback" opens the Feedback screen', fb && !(await page.$('[data-testid="active-prompt"]')))
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await ready(page)
    check('after Give feedback, reopening the app the same Friday does not show it again', !(await appears(page, 2500)))

    // A Thursday, never shown before: not on other weekdays.
    await forget(page)
    await setNow(page, THURSDAY)
    await relaunch(page)
    check('on another weekday (Thursday, 3+ studied days, never shown) it never opens', !(await appears(page, 2500)))
    check('...and nothing is stored', (await shownOn(page)) === null)
    await page.close()
    await ctx.close()
  }

  // ---- any role qualifies; too few days or signed out never -----------------------------------------------------------------
  for (const [label, opts, expected] of [
    ['the owner (role super)', { role: 'super' }, true],
    ['a teacher (role admin)', { role: 'admin' }, true],
    ['only 2 studied days in the last 7 (an older one does not count)', { days: ['2026-11-13', '2026-11-17', '2026-11-19'] }, false],
    ['a signed-out visitor with 3 studied days', { signedIn: false }, false],
  ]) {
    const errors0 = errors.length
    const { ctx, page } = await boot(opts)
    const seen = await appears(page, expected ? 6000 : 2500)
    check(`Friday: ${label} ${expected ? 'sees' : 'never sees'} the prompt`, seen === expected)
    await page.close()
    await ctx.close()
    // Signed out, the session check answers 401 (expected); the browser logs that as a console error.
    if (opts.signedIn === false) for (let i = errors.length - 1; i >= errors0; i--) if (/status of 401/.test(errors[i])) errors.splice(i, 1)
  }

  // ---- 320px, Chinese ----------------------------------------------------------------------------------------------------
  {
    const { ctx, page } = await boot({ width: 320, zh: true })
    check('320px (繁體中文): the prompt opens', await appears(page))
    const d = await describe(page)
    check('320px: the dialog fits the screen', d.left >= 0 && d.right <= d.vw, JSON.stringify(d))
    await checkFits(check, '320px: no sideways scroll with the prompt open', page)
    check('in 繁體中文 the headline and buttons are Chinese', d.title.startsWith('你是我們最活躍的學習者之一！') && d.buttons.join('|') === '提供意見|下次再說', JSON.stringify(d))
    check('reduced motion: the card does not animate', d.anim === 'none', d.anim)
    await page.close()
    await ctx.close()
  }

  // ---- with motion: the entrance animates; screenshots at 390 light and dark ----------------------------------------------------
  for (const scheme of ['light', 'dark']) {
    const { ctx, page } = await boot({ scheme, reduceMotion: false })
    await appears(page)
    const anim = await page.$eval(DIALOG, (e) => getComputedStyle(e).animationName)
    if (scheme === 'light') check('with motion the card pops in (an entrance animation runs)', anim === 'ap-pop', anim)
    await wait(220)
    await page.screenshot({ path: resolve(ARTIFACTS, `active-prompt-390-${scheme}-entrance.png`) })
    await wait(900)
    await page.screenshot({ path: resolve(ARTIFACTS, `active-prompt-390-${scheme}.png`) })
    await page.keyboard.press('Escape')
    check(`${scheme}: with motion it closes with its exit animation`, await gone(page))
    await page.close()
    await ctx.close()
  }
}
