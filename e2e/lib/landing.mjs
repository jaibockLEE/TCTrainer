// First-launch CHOICE screen (the end of the intro, see intro.mjs for the steps) against the FAKE account server from account.mjs
// (puppeteer request interception). Covers: shown on first launch with accounts on, "Continue without an account" is the primary
// action and persists across reload, the sign-in path, the new-address 13+ tick, accounts off / unreachable config (the intro
// still shows, ending in a plain "Start"), 320/390 light/dark fit, 44px targets, keyboard focus order.
// The other suites never see it: newPage() seeds tctrainer.intro unless a suite passes { intro: true }.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, wait } from './harness.mjs'
import { installFake } from './account.mjs'

const TAG = 'LD'
const INTRO_KEY = 'tctrainer.intro'
const GOOD = '123456'
const KEY = 'tctrainer.landing'

async function launch(ctx, opts = {}, fakeOpts = {}) {
  const page = await newPage(ctx, { tag: TAG, intro: true, ...opts })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  const fake = installFake(page, fakeOpts)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  return { page, fake }
}
const landingShown = (page) => page.$('main.landing').then((e) => !!e)
const clickBtn = (page, label) => page.evaluate((label) => { const b = [...document.querySelectorAll('main.landing button')].find((x) => x.textContent.trim() === label); if (!b) return false; b.click(); return true }, label)
/** Intro step 1 -> Skip -> the choice screen. */
async function toChoice(page) {
  await page.waitForSelector('main.landing', { timeout: 8000 })
  await clickBtn(page, 'Skip')
  await page.waitForSelector('main.landing[data-screen=choice]', { timeout: 4000 })
}
/** Choice screen -> Sign in with email -> the form. */
async function toSignIn(page) {
  await toChoice(page)
  await clickBtn(page, 'Sign in with email')
  await page.waitForSelector('main.landing input[type=email]', { timeout: 4000 })
}
const choice = (page) => page.evaluate((k) => localStorage.getItem(k), KEY)
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const tapTargets = (page) => page.evaluate(() => [...document.querySelectorAll('main.landing button, main.landing input')].map((e) => {
  const r = (e.type === 'checkbox' ? e.closest('label') : e).getBoundingClientRect(); return { t: (e.textContent || e.type).trim().slice(0, 30), h: Math.round(r.height), w: Math.round(r.width) }
}))

export async function landing() {
  console.log('\n== Landing: first-launch welcome screen ==')
  const errors0 = errors.length

  // ---- accounts on: shown, copy, skip, persistence --------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx)
    await page.waitForSelector('main.landing', { timeout: 8000 }).catch(() => {})
    check('accounts on, first launch: the intro shows first (step 1)', await landingShown(page) && (await page.$eval('main.landing', (e) => e.dataset.screen)) === 'step-1')
    await toChoice(page)
    const txt = await page.$eval('main.landing', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '')
    check('choice: heading, add-an-account-later line and 13+ copy', /How do you want to start\?/.test(txt) && /add an account later in Settings/.test(txt) && /13/.test(txt), txt)
    check('choice: has an h1 and the heading has focus on mount', await page.evaluate(() => document.querySelectorAll('main.landing h1').length === 1 && document.activeElement === document.querySelector('main.landing h1')))
    check('choice: app tabs are not shown behind it', !(await page.$('nav.tabs')))
    const buttons = await page.$$eval('main.landing button', (bs) => bs.map((b) => b.textContent.trim()))
    check('choice: "Continue without an account" first, then "Sign in with email", "Help and guides" and the teacher link', buttons.join('|') === 'Continue without an account|Sign in with email|Help and guides|Teaching a class? Find out how to create a group', buttons.join('|'))
    check('choice: "Continue without an account" is the primary button, sign-in the secondary', await page.evaluate(() => {
      const bs = [...document.querySelectorAll('main.landing button')]
      return bs[0].classList.contains('primary') && bs[1].classList.contains('secondary') && !bs[1].classList.contains('primary')
    }))

    // Keyboard order: heading (programmatic) -> Continue without an account -> Sign in with email -> Help and guides.
    const order = []
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab')
      order.push(await page.evaluate(() => (document.activeElement.textContent || '').trim()))
    }
    check('keyboard focus order: Continue without an account, Sign in with email, Help and guides', order.join(' > ') === 'Continue without an account > Sign in with email > Help and guides', order.join(' > '))

    const sizes = await tapTargets(page)
    check('buttons are at least 44px tall', sizes.length >= 3 && sizes.every((s) => s.h >= 44), JSON.stringify(sizes))

    await page.focus('main.landing button.primary')
    await page.keyboard.press('Enter')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('continue: the app opens and the landing is gone', !(await landingShown(page)) && !!(await page.$('nav.tabs')))
    check('continue: remembered as "skipped", and the intro as seen', (await choice(page)) === 'skipped' && !!(await page.evaluate((k) => localStorage.getItem(k), INTRO_KEY)))
    check('continue: focus moved to the main region', await page.evaluate(() => document.activeElement === document.querySelector('main')))
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('after continue and reload: landing does not come back', !(await landingShown(page)))
    // Settings still offers sign-in.
    await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Settings')?.click() })
    await page.waitForSelector('section.account', { timeout: 8000 })
    check('after skip: sign-in is still available in Settings > Account', !!(await page.$('section.account input[type=email]')))
    await ctx.close()
  }

  // ---- sign-in path ----------------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page, fake } = await launch(ctx)
    await toSignIn(page)
    await page.type('main.landing input[type=email]', 'known@example.com')
    await page.click('main.landing .acct-check input')
    await page.click('main.landing button[type=submit]')
    await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
    await page.type('main.landing input.acct-code', GOOD)
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('sign-in path: valid code closes the landing and opens the app', !(await landingShown(page)) && fake.signedIn)
    check('sign-in path: remembered as "signed-in"', (await choice(page)) === 'signed-in')
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('sign-in path: not shown again after reload', !(await landingShown(page)))
    await ctx.close()
  }

  // ---- new address: the 13+ tick is on the email form, ONE start request, no age interstitial ----------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page, fake } = await launch(ctx)
    await toSignIn(page)
    await page.type('main.landing input[type=email]', 'new@example.com')
    check('new address: the 13+ checkbox is on the sign-in email form', await page.$eval('main.landing .acct-check', (e) => /13 or older/.test(e.textContent)))
    await page.click('main.landing button[type=submit]')
    await wait(300)
    check('not ticked: no request, inline error', !fake.calls.some((c) => c.path === '/api/auth/start') && /13 or older/.test(await page.$eval('main.landing .acct-error', (e) => e.textContent).catch(() => '')))
    await page.click('main.landing .acct-check input')
    await page.click('main.landing button[type=submit]')
    await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
    await page.type('main.landing input.acct-code', GOOD)
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    const starts = fake.calls.filter((c) => c.path === '/api/auth/start')
    check('new address: exactly ONE start with confirm13:true, then signed in', starts.length === 1 && starts[0].body.confirm13 === true && fake.signedIn, JSON.stringify(starts))
    check('new address: remembered as "signed-in"', (await choice(page)) === 'signed-in')
    await ctx.close()
  }

  // ---- accounts off / config unreachable: the intro without the account parts --------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, {}, { accounts: false })
    await page.waitForSelector('main.landing', { timeout: 8000 })
    check('accounts off: the intro still shows, with two steps (no account step)', /Step 1 of 2/.test(await page.$eval('main.landing', (e) => e.innerText)))
    await toChoice(page)
    const labels = await page.$$eval('main.landing button', (bs) => bs.map((b) => b.textContent.trim()))
    check('accounts off: the choice is just "Start" and "Help and guides"', labels.join('|') === 'Start|Help and guides', labels.join('|'))
    await clickBtn(page, 'Start')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('accounts off: Start opens the app and is remembered', !(await landingShown(page)) && (await choice(page)) === 'skipped')
    await ctx.close()
  }
  {
    // No /api/config at all (what every other suite sees): silently skipped.
    const ctx = await env.browser.createBrowserContext()
    const page = await newPage(ctx, { tag: TAG, intro: true })
    await page.setBypassServiceWorker(true)
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('main.landing', { timeout: 8000 })
    await toChoice(page)
    check('no usable /api/config: the intro runs as for accounts off (Start, no sign-in)', !(await clickBtn(page, 'Sign in with email')) && (await clickBtn(page, 'Start')))
    await ctx.close()
  }

  // ---- layout: 320 / 390, light / dark ----------------------------------------------------------------
  for (const [width, scheme] of [[320, 'light'], [390, 'light'], [320, 'dark'], [390, 'dark']]) {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { width, height: 700, scheme })
    await toChoice(page)
    await wait(300)
    check(`${width}px ${scheme}: no horizontal overflow`, await fits(page))
    check(`${width}px ${scheme}: Continue without an account is reachable and 44px tall`, await page.evaluate(() => {
      const b = document.querySelector('main.landing button.primary'); b.scrollIntoView(); const r = b.getBoundingClientRect()
      return r.height >= 44 && r.left >= 0 && r.right <= window.innerWidth
    }))
    await page.screenshot({ path: resolve(ARTIFACTS, `landing-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    await ctx.close()
  }

  // Chrome logs every 4xx response as a console error; the fake server's expected 400/401 answers are not app errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 40[014]/.test(errors[i])) errors.splice(i, 1)
  }
  check('landing suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
}
