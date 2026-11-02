// First-launch landing screen against the FAKE account server from account.mjs (puppeteer request interception).
// Covers: shown on first launch with accounts on, skip hides it and persists across reload, the sign-in path, not shown with
// accounts off / offline-style failure, 320/390 light/dark fit, 44px targets, keyboard focus order.
// The other suites never see it: the static e2e server has no /api/config (SPA fallback answers HTML), so accounts are "off".
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, wait } from './harness.mjs'
import { installFake } from './account.mjs'

const TAG = 'LD'
const GOOD = '123456'
const KEY = 'tctrainer.landing'

async function launch(ctx, opts = {}, fakeOpts = {}) {
  const page = await newPage(ctx, { tag: TAG, ...opts })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  const fake = installFake(page, fakeOpts)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  return { page, fake }
}
const landingShown = (page) => page.$('main.landing').then((e) => !!e)
const choice = (page) => page.evaluate((k) => localStorage.getItem(k), KEY)
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const tapTargets = (page) => page.evaluate(() => [...document.querySelectorAll('main.landing button, main.landing input')].map((e) => {
  const r = e.getBoundingClientRect(); return { t: (e.textContent || e.type).trim().slice(0, 30), h: Math.round(r.height), w: Math.round(r.width) }
}))

export async function landing() {
  console.log('\n== Landing: first-launch welcome screen ==')
  const errors0 = errors.length

  // ---- accounts on: shown, copy, skip, persistence --------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx)
    await page.waitForSelector('main.landing', { timeout: 8000 }).catch(() => {})
    check('accounts on, first launch: landing screen shown', await landingShown(page))
    const txt = await page.$eval('main.landing', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '')
    check('landing: heading, account benefits, works-without-account and 13+ copy', /Welcome/.test(txt) && /all your devices/.test(txt) && /friends leaderboard/i.test(txt) && /works fully without an account/.test(txt) && /13/.test(txt), txt)
    check('landing: has an h1 and the heading has focus on mount', await page.evaluate(() => document.querySelectorAll('main.landing h1').length === 1 && document.activeElement === document.querySelector('main.landing h1')))
    check('landing: app tabs are not shown behind it', !(await page.$('nav.tabs')))
    const buttons = await page.$$eval('main.landing button', (bs) => bs.map((b) => b.textContent.trim()))
    check('landing: "Send code" sign-in and "Continue without an account" both present', buttons.includes('Send code') && buttons.includes('Continue without an account'), buttons.join('|'))

    // Keyboard order: heading (programmatic) -> email field -> Send code -> Continue without an account.
    const order = []
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab')
      order.push(await page.evaluate(() => { const a = document.activeElement; return a.tagName === 'INPUT' ? 'input:' + a.type : (a.textContent || '').trim() }))
    }
    check('keyboard focus order: email, Send code, Continue without an account', order.join(' > ') === 'input:email > Send code > Continue without an account', order.join(' > '))

    const sizes = await tapTargets(page)
    check('buttons and email field are at least 44px tall', sizes.length >= 3 && sizes.every((s) => s.h >= 44), JSON.stringify(sizes))

    await page.focus('main.landing .landing-skip button')
    await page.keyboard.press('Enter')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('skip: the app opens and the landing is gone', !(await landingShown(page)) && !!(await page.$('nav.tabs')))
    check('skip: remembered as "skipped"', (await choice(page)) === 'skipped')
    check('skip: focus moved to the main region', await page.evaluate(() => document.activeElement === document.querySelector('main')))
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('after skip and reload: landing does not come back', !(await landingShown(page)))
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
    await page.waitForSelector('main.landing input[type=email]', { timeout: 8000 })
    await page.type('main.landing input[type=email]', 'known@example.com')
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

  // ---- new account: the 13+ confirmation is the existing step in the same flow ------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx)
    await page.waitForSelector('main.landing input[type=email]', { timeout: 8000 })
    await page.type('main.landing input[type=email]', 'new@example.com')
    await page.click('main.landing button[type=submit]')
    await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
    await page.type('main.landing input.acct-code', GOOD)
    await page.waitForSelector('main.landing .acct-check', { timeout: 5000 })
    check('new address: the existing "I confirm I am 13 or older" step appears inside the landing', await page.$eval('main.landing .acct-check', (e) => /13 or older/.test(e.textContent)))
    check('new address: still on the landing (nothing remembered yet)', (await choice(page)) === null)
    await ctx.close()
  }

  // ---- accounts off / config unreachable: never shown --------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, {}, { accounts: false })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('accounts off: no landing, app opens straight away', !(await landingShown(page)) && (await choice(page)) === null)
    await ctx.close()
  }
  {
    // No /api/config at all (what every other suite sees): silently skipped.
    const ctx = await env.browser.createBrowserContext()
    const page = await newPage(ctx, { tag: TAG })
    await page.setBypassServiceWorker(true)
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('no usable /api/config: landing skipped silently', !(await landingShown(page)))
    await ctx.close()
  }

  // ---- layout: 320 / 390, light / dark ----------------------------------------------------------------
  for (const [width, scheme] of [[320, 'light'], [390, 'light'], [320, 'dark'], [390, 'dark']]) {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { width, height: 700, scheme })
    await page.waitForSelector('main.landing', { timeout: 8000 })
    await wait(300)
    check(`${width}px ${scheme}: no horizontal overflow`, await fits(page))
    check(`${width}px ${scheme}: Continue without an account is reachable and 44px tall`, await page.evaluate(() => {
      const b = document.querySelector('.landing-skip button'); b.scrollIntoView(); const r = b.getBoundingClientRect()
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
