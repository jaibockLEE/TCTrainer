// The owner-only "You're one of our most active learners!" prompt (components/ActivePrompt.tsx, lib/activePrompt.ts), run as part
// of the feedback suite. A fake server (board.mjs installFake) signs in as the owner (role 'super'), a plain user, or nobody.
// Checked: the owner sees it once per launch on Study (Today) after the screen settles, as a proper modal dialog (labelled,
// focus inside and trapped, 44px buttons); "Give feedback" opens the Feedback screen; "Maybe later", Escape and the backdrop
// close it and focus goes back; it does not come back on Study -> Progress -> Study, but does after a reload; a plain user and
// a signed-out visitor never see it; 320px fits; the Chinese interface; reduced motion means no animation. Screenshots at 390px.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, wait } from './harness.mjs'
import { installFake } from './board.mjs'
import { checkFits } from './overflow.mjs'
import { smallTargets } from './a11y.mjs'

const DIALOG = '[data-testid="active-prompt"] [role="dialog"]'
const HEADLINE = "You're one of our most active learners!"

async function boot(ctx, { role = 'super', signedIn = true, width = 390, scheme = 'light', reduceMotion = true, zh = false } = {}) {
  const page = await newPage(ctx, { tag: 'AP', width, scheme, reduceMotion, activePrompt: true })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  await page.evaluateOnNewDocument((zh) => {
    try {
      localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}')
      localStorage.setItem('tctrainer.settings', JSON.stringify({ uiLang: zh ? 'zh-TW' : 'en' }))
    } catch { /* ignore */ }
  }, zh)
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
  await page.waitForSelector('section.home[data-ready]', { timeout: 10000 })
  return { page, fake }
}

const appears = (page, timeout = 6000) => page.waitForSelector(DIALOG, { timeout }).then(() => true, () => false)
const gone = (page) => page.waitForFunction((s) => !document.querySelector(s), { timeout: 4000 }, '[data-testid="active-prompt"]').then(() => true, () => false)
const tab = (page, label) => page.evaluate((label) => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent.trim() === label)?.click(), label)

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
  // A browser context of its own: nothing the other Feedback checks saved (the Chinese interface) carries over.
  const ctx = await env.browser.createBrowserContext()
  // ---- the owner: once after load, dialog semantics, focus, close, no repeat, reload ----------------------------------------
  {
    const { page } = await boot(ctx)
    check('owner: the "most active learners" prompt opens on Study (Today) after load', await appears(page))
    const times = await page.evaluate(() => window.__apTimes)
    check('owner: it waits for the Study screen to settle first (about 0.8 s after it is ready)', times.shown - times.ready >= 600, JSON.stringify(times))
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
    await page.evaluate(() => [...document.querySelectorAll('[data-testid="active-prompt"] button')].find((b) => b.textContent.trim() === 'Maybe later')?.click())
    check('"Maybe later" closes it', await gone(page))
    const back = await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('#root'))
    check('after closing, focus is back on the page', back)
    await tab(page, 'Progress')
    await wait(400)
    await tab(page, 'Study')
    await page.waitForSelector('section.home[data-ready]', { timeout: 8000 })
    check('it does not come back on Study -> Progress -> Study in the same launch', !(await appears(page, 2200)))
    await page.reload({ waitUntil: 'networkidle0' })
    check('after a reload (a new launch) it opens again', await appears(page))
    await page.keyboard.press('Escape')
    check('Escape closes it', await gone(page))
    await page.reload({ waitUntil: 'networkidle0' })
    await appears(page)
    await page.mouse.click(6, 6)
    check('a tap on the backdrop closes it', await gone(page))
    await page.reload({ waitUntil: 'networkidle0' })
    await appears(page)
    await page.evaluate(() => [...document.querySelectorAll('[data-testid="active-prompt"] button')].find((b) => b.textContent.trim() === 'Give feedback')?.click())
    const fb = await page.waitForSelector('section.feedback textarea', { timeout: 6000 }).then(() => true, () => false)
    check('"Give feedback" opens the Feedback screen', fb && !(await page.$('[data-testid="active-prompt"]')))
    await page.close()
  }

  // ---- nobody else -----------------------------------------------------------------------------------------------------------
  for (const [label, opts] of [['a plain user (role user)', { role: 'user' }], ['an admin (teacher)', { role: 'admin' }], ['a signed-out visitor', { signedIn: false }]]) {
    const errors0 = errors.length
    const { page } = await boot(ctx, opts)
    check(`${label} never sees the prompt`, !(await appears(page, 2500)))
    await page.close()
    // Signed out, the session check answers 401 (expected); the browser logs that as a console error.
    if (opts.signedIn === false) for (let i = errors.length - 1; i >= errors0; i--) if (/status of 401/.test(errors[i])) errors.splice(i, 1)
  }

  // ---- 320px, Chinese ----------------------------------------------------------------------------------------------------
  {
    const { page } = await boot(ctx, { width: 320, zh: true })
    check('320px (繁體中文): the prompt opens', await appears(page))
    const d = await describe(page)
    check('320px: the dialog fits the screen', d.left >= 0 && d.right <= d.vw, JSON.stringify(d))
    await checkFits(check, '320px: no sideways scroll with the prompt open', page)
    check('in 繁體中文 the headline and buttons are Chinese', d.title.startsWith('你是我們最活躍的學習者之一！') && d.buttons.join('|') === '提供意見|下次再說', JSON.stringify(d))
    check('reduced motion: the card does not animate', d.anim === 'none', d.anim)
    await page.close()
  }

  // ---- with motion: the entrance animates; screenshots at 390 light and dark ----------------------------------------------------
  for (const scheme of ['light', 'dark']) {
    const { page } = await boot(ctx, { scheme, reduceMotion: false })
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
  }
  await ctx.close()
}
