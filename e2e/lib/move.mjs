// Move notice (old address -> tctrainer.app). The e2e server runs on 127.0.0.1, so the page pretends to be on the old host through
// window.__TCT_MOVE_TEST__ ({ hostname, now }), set before the app loads (see app/src/lib/moveNotice.ts: read-only hook, can only
// show the banner). That avoids DNS tricks and keeps the real hostname logic under unit test (moveNotice.test.ts).
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage } from './harness.mjs'

const TAG = 'MV'
const OLD = 'tctrainer.jaibock.workers.dev'

async function launch(ctx, hook, opts = {}) {
  const page = await newPage(ctx, { tag: TAG, ...opts })
  await page.setBypassServiceWorker(true)
  if (hook) await page.evaluateOnNewDocument((h) => { window.__TCT_MOVE_TEST__ = h }, hook)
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

  check('move suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
}
