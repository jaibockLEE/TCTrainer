// Move notice (old address -> tctrainer.app). The e2e server runs on 127.0.0.1, so the page pretends to be on the old host through
// window.__TCT_MOVE_TEST__ ({ hostname, now }), set before the app loads (see app/src/lib/moveNotice.ts: read-only hook, can only
// show the banner). That avoids DNS tricks and keeps the real hostname logic under unit test (moveNotice.test.ts).
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage } from './harness.mjs'
import { leftoverEnglish, ZH_SETTINGS } from './zhSystem.mjs'

const TAG = 'MV'
const OLD = 'tctrainer.jaibock.workers.dev'

async function launch(ctx, hook, { zh = false, ...opts } = {}) {
  const page = await newPage(ctx, { tag: TAG, ...opts })
  await page.setBypassServiceWorker(true)
  if (hook) await page.evaluateOnNewDocument((h) => { window.__TCT_MOVE_TEST__ = h }, hook)
  if (zh) await page.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.settings', s) } catch { /* ignore */ } }, ZH_SETTINGS)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  return page
}
const banner = (page) => page.$('section.move-notice').then((e) => !!e)
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

export async function move() {
  console.log('\n== Move notice: old address banner ==')
  const errors0 = errors.length

  // ---- not shown on localhost / the new host -------------------------------------------------------
  for (const hook of [null, { hostname: 'tctrainer.app' }]) {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, hook)
    await page.waitForSelector('nav.tabs', { timeout: 8000 }).catch(() => {})
    check(`${hook ? hook.hostname : 'localhost'}: no move notice`, !(await banner(page)))
    await ctx.close()
  }

  // ---- old host: copy, buttons, export, dismiss for the session ---------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, { hostname: OLD, now: Date.UTC(2026, 10, 5) })
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    const txt = await page.$eval('section.move-notice', (e) => e.innerText.replace(/\s+/g, ' '))
    check('old host: new-home wording with the date', /TC Trainer has a new home: tctrainer\.app/.test(txt) && /will stop working on 4 January 2027/.test(txt), txt)
    check('old host: sign-in and export advice, restore path', /sign in \(Settings → Account\)/.test(txt) && /Export my data/.test(txt) && /Restore a backup/.test(txt), txt)
    check('region has an accessible name', await page.$eval('section.move-notice', (e) => e.getAttribute('role') === 'region' && !!e.getAttribute('aria-label')))
    check('the app is still usable under the banner (tabs present)', !!(await page.$('nav.tabs')))
    const link = await page.$eval('a.move-btn', (a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target') }))
    check('"Open tctrainer.app" is a same-tab link to the new host', link.href === 'https://tctrainer.app/' && !link.target, JSON.stringify(link))
    check('iPhone note is inside a collapsed "More"', await page.$eval('details.move-more', (d) => !d.open && /Add to Home Screen/.test(d.textContent) && d.querySelector('summary').textContent === 'More'))
    check('buttons and link are at least 44px tall', await page.$$eval('.move-notice .move-btn, .move-notice summary', (els) => els.length === 4 && els.every((e) => e.getBoundingClientRect().height >= 44)))

    // Export my data reuses the Settings backup (a download); the page reports it.
    const client = await page.createCDPSession()
    await client.send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true }).catch(() => {})
    const dl = new Promise((res) => { client.on('Browser.downloadWillBegin', (e) => res(e.suggestedFilename)); setTimeout(() => res(null), 6000) })
    await page.evaluate(() => [...document.querySelectorAll('.move-notice button')].find((b) => b.textContent === 'Export my data').click())
    const name = await dl
    check('Export my data starts a tctrainer-progress backup download', /^tctrainer-progress-\d{4}-\d{2}-\d{2}\.json$/.test(name ?? ''), String(name))
    await page.waitForFunction(() => /Backup saved/.test(document.querySelector('.move-status')?.textContent ?? ''), { timeout: 6000 }).catch(() => {})
    check('export confirms "Backup saved"', /Backup saved/.test(await page.$eval('.move-status', (e) => e.textContent)))

    await page.evaluate(() => [...document.querySelectorAll('.move-notice button')].find((b) => b.textContent === 'Remind me later').click())
    check('Remind me later hides the banner', !(await banner(page)))
    await page.reload({ waitUntil: 'networkidle0' })
    check('dismissal lasts the session (reload in the same tab: still hidden)', !(await banner(page)))
    const fresh = await launch(ctx, { hostname: OLD, now: Date.UTC(2026, 10, 5) })
    await fresh.waitForSelector('section.move-notice', { timeout: 8000 }).catch(() => {})
    check('a new session shows it again', await banner(fresh))
    await ctx.close()
  }

  // ---- after the date: wording switches ----------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, { hostname: OLD, now: Date.UTC(2027, 0, 5) })
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    const txt = await page.$eval('section.move-notice', (e) => e.innerText.replace(/\s+/g, ' '))
    check('after the date: "has moved" wording, no future date', /has moved to tctrainer\.app/.test(txt) && !/will stop working/.test(txt), txt)
    await ctx.close()
  }

  // ---- signed in with healthy sync: the compact one-liner ----------------------------------------------------
  const T = Date.UTC(2026, 10, 5)
  const DAY = 86_400_000
  const healthy = { hostname: OLD, now: T, authStatus: 'signed-in', syncState: 'idle' }
  const text = (page) => page.$eval('section.move-notice', (e) => e.innerText.replace(/\s+/g, ' ').trim())
  {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, healthy)
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    const txt = await text(page)
    check('signed in + healthy sync: compact one-liner with the exact wording', txt.startsWith('TC Trainer is moving to tctrainer.app on 4 January 2027. Sign in there with the same email and your progress follows you.'), txt)
    check('compact: no Export button, no "More", no full-notice advice', !/Export my data|Remind me later|More|Restore a backup/.test(txt) && !(await page.$('details.move-more')), txt)
    const link = await page.$eval('a.move-btn', (a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target'), text: a.textContent }))
    check('compact: "Open tctrainer.app" is a same-tab link to the new host', link.href === 'https://tctrainer.app/' && !link.target && link.text === 'Open tctrainer.app', JSON.stringify(link))
    check('compact: link and dismiss button are at least 44px tall', await page.$$eval('.move-compact .move-btn', (els) => els.length === 2 && els.every((e) => e.getBoundingClientRect().height >= 44 && e.getBoundingClientRect().width >= 44)))
    check('compact: the app is usable under it (tabs present)', !!(await page.$('nav.tabs')))
    // dismissal is remembered for 7 days in localStorage (this variant only)
    await page.evaluate(() => [...document.querySelectorAll('.move-compact button')].find((b) => b.textContent === 'Dismiss').click())
    check('compact: Dismiss hides it', !(await banner(page)))
    check('compact: dismissal is stored in localStorage with the time', (await page.evaluate(() => localStorage.getItem('tctrainer.moveNotice.compactDismissedAt'))) === String(T))
    await page.reload({ waitUntil: 'networkidle0' })
    check('compact: still hidden after a reload', !(await banner(page)))
    const later = async (days, hook = healthy) => {
      const p = await launch(ctx, { ...hook, now: T + days * DAY })
      await p.waitForSelector('nav.tabs', { timeout: 8000 }).catch(() => {})
      await new Promise((r) => setTimeout(r, 300))
      return p
    }
    check('compact: still hidden 6 days later (new session, same browser)', !(await banner(await later(6))))
    check('compact: back after 7 days', await banner(await later(7)))
    // the 7-day memory is for the compact variant only: a learner whose sync is unhealthy still sees the full notice
    const unhealthyLater = await later(1, { ...healthy, syncState: 'error' })
    await unhealthyLater.waitForSelector('section.move-notice', { timeout: 8000 }).catch(() => {})
    check('compact dismissal does not hide the full notice (sync unhealthy)', (await banner(unhealthyLater)) && !(await unhealthyLater.$('.move-compact')))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, { ...healthy, now: Date.UTC(2027, 0, 5) })
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    const txt = await text(page)
    check('compact after the date: "has moved" wording', /^TC Trainer has moved to tctrainer\.app\. Sign in there with the same email/.test(txt) && !/is moving|4 January/.test(txt), txt)
    await ctx.close()
  }

  // ---- everyone else keeps the full notice -------------------------------------------------------------------
  for (const [label, hook] of [
    ['signed in, sync error', { authStatus: 'signed-in', syncState: 'error' }],
    ['signed in, sync offline', { authStatus: 'signed-in', syncState: 'offline' }],
    ['signed in, sync not started (off)', { authStatus: 'signed-in', syncState: 'off' }],
    ['signed in, update needed', { authStatus: 'signed-in', syncState: 'update-needed' }],
    ['signed in, signed-out-needed', { authStatus: 'signed-in', syncState: 'signed-out-needed' }],
    ['signed out', { authStatus: 'signed-out', syncState: 'idle' }],
    ['session expired', { authStatus: 'expired', syncState: 'idle' }],
  ]) {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, { hostname: OLD, now: T, ...hook })
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    const txt = await text(page)
    check(`${label}: full notice with Export my data and session-only dismissal`, /Export my data/.test(txt) && /Remind me later/.test(txt) && !(await page.$('.move-compact')), txt)
    await ctx.close()
  }
  {
    // real stores (no auth/sync in the hook): a fresh browser is signed out, so the full notice shows
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, { hostname: OLD, now: T })
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    check('no override: real (signed-out) state shows the full notice', !(await page.$('.move-compact')) && /Export my data/.test(await text(page)))
    await ctx.close()
  }

  // ---- compact layout: 320 and 390, light and dark -----------------------------------------------------------
  for (const width of [320, 390]) {
    for (const scheme of ['light', 'dark']) {
      const ctx = await env.browser.createBrowserContext()
      const page = await launch(ctx, healthy, { width, scheme })
      await page.waitForSelector('section.move-compact', { timeout: 8000 })
      check(`compact ${width}px ${scheme}: no horizontal overflow`, await fits(page))
      check(`compact ${width}px ${scheme}: stays inside the viewport and both targets are 44px`, await page.$eval('section.move-notice', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && [...e.querySelectorAll('.move-btn')].every((b) => b.getBoundingClientRect().height >= 44) }))
      await page.screenshot({ path: resolve(ARTIFACTS, `move-compact-${scheme}-${width}.png`) }).catch(() => {})
      await ctx.close()
    }
  }

  // ---- layout: 320 and 390, light and dark -----------------------------------------------------------------
  for (const width of [320, 390]) {
    for (const scheme of ['light', 'dark']) {
      const ctx = await env.browser.createBrowserContext()
      const page = await launch(ctx, { hostname: OLD, now: Date.UTC(2026, 10, 5) }, { width, scheme })
      await page.waitForSelector('section.move-notice', { timeout: 8000 })
      await page.evaluate(() => { document.querySelector('details.move-more').open = true })
      check(`${width}px ${scheme}: no horizontal overflow`, await fits(page))
      check(`${width}px ${scheme}: banner stays inside the viewport`, await page.$eval('section.move-notice', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth }))
      await page.screenshot({ path: resolve(ARTIFACTS, `move-${scheme}-${width}.png`) }).catch(() => {})
      await ctx.close()
    }
  }

  // ---- 繁體中文: the full notice (before and after the date) and the compact one are Chinese, and fit at 320px -----------------
  for (const [name, hook, want] of [
    ['full', { hostname: OLD, now: T }, /TC Trainer 有了新家：tctrainer\.app。.*2027年1月4日停止使用/],
    ['full after the date', { hostname: OLD, now: Date.UTC(2027, 0, 5) }, /TC Trainer 已經搬到 tctrainer\.app。/],
    ['compact', healthy, /^TC Trainer 將在 2027年1月4日搬到 tctrainer\.app。/],
  ]) {
    const ctx = await env.browser.createBrowserContext()
    const page = await launch(ctx, hook, { zh: true, width: 320 })
    await page.waitForSelector('section.move-notice', { timeout: 8000 })
    await page.evaluate(() => { const d = document.querySelector('details.move-more'); if (d) d.open = true })
    const txt = await text(page)
    // tctrainer.app is the address itself; iPhone and Safari are product names.
    const left = await leftoverEnglish(page, 'section.move-notice', { allow: ['tctrainer.app', 'iPhone', 'Safari'] })
    const label = await page.$eval('section.move-notice', (e) => e.getAttribute('aria-label'))
    check(`繁體中文 move notice (${name}): Chinese wording and name, no English left, fits at 320px`, want.test(txt) && /[一-鿿]/.test(label ?? '') && left.length === 0 && await fits(page), `${txt} | ${left.join(' ')}`)
    await page.screenshot({ path: resolve(ARTIFACTS, `move-zh-${name.replace(/ /g, '-')}-320.png`) }).catch(() => {})
    await ctx.close()
  }

  check('move suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
}
