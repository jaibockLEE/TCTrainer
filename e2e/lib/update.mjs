// Automatic updates and the What's new list. The real service worker is not involved: the page pretends a new version is waiting
// through window.__TCT_PWA_TEST__ (app/src/lib/pwa.ts; honoured on 127.0.0.1/localhost only, set before the app loads), and a
// simulated apply reloads the page. What is covered: the update applies by itself on a quiet screen behind a modal that then
// disappears, it waits during a guided lesson and applies after leaving, it never reloads in a loop (and the Update now button
// still works), the failure path, the modal's accessibility (role, label, live status, focus trap, reduced motion), the offline
// case, the About box (version, Check for updates, collapsed What's new, Show older), and the layout at 320/390 in light and dark.
import { resolve } from 'node:path'
import { ARTIFACTS, check, clickText, env, errors, guidedUp, newPage, openLessonPage, openSettings, playRun, wait } from './harness.mjs'
import { checkFits } from './overflow.mjs'
import { leftoverEnglish, ZH_SETTINGS } from './zhSystem.mjs'

const TAG = 'UP'

async function launch(hook, { width = 390, scheme = 'light', reduceMotion = true, offline = false, zh = false } = {}) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: TAG, width, scheme, reduceMotion })
  const close = page.close.bind(page)
  page.close = async () => { await close().catch(() => {}); await ctx.close().catch(() => {}) }
  await page.setBypassServiceWorker(true)
  await page.evaluateOnNewDocument((h, zhSettings) => {
    try {
      localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}')
      if (zhSettings) localStorage.setItem('tctrainer.settings', zhSettings)
    } catch { /* ignore */ }
    if (h) window.__TCT_PWA_TEST__ = h
  }, hook, zh ? ZH_SETTINGS : null)
  page.__navs = 0
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) page.__navs++ })
  if (offline) await page.setOfflineMode(true)
  await page.goto(env.base + '/', { waitUntil: 'load' })
  return page
}
// The apply reloads the page, which destroys the execution context of a query that is in flight: look again once the new page is up.
const dialogUp = async (page) => {
  for (let i = 0; ; i++) {
    try { return !!(await page.$('[role="dialog"][aria-modal="true"]')) } catch (e) { if (i >= 5 || !/context|navigat|detached/i.test(String(e))) throw e; await wait(250) }
  }
}
const waitDialog = (page, timeout = 15000) => page.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout })
const waitNoDialog = (page, timeout = 15000) => page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-modal="true"]'), { timeout })
const applies = (page) => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('tctrainer.update.applies') ?? '[]').length } catch { return -1 } })
// There is no "Update now" banner or button any more, anywhere.
const updateNow = (page) => page.evaluate(() => /Update now/i.test(document.body.innerText) || !!document.querySelector('.app-status.update'))
const bar = (page) => page.evaluate(() => {
  const b = document.querySelector('[role="dialog"] [role="progressbar"]')
  return b ? { now: b.getAttribute('aria-valuenow'), min: b.getAttribute('aria-valuemin'), max: b.getAttribute('aria-valuemax'), text: b.getAttribute('aria-valuetext'), label: document.querySelector('[role="dialog"] .update-label')?.textContent ?? '' } : null
})

export async function update() {
  console.log('\n== Automatic updates and What\'s new ==')
  const errors0 = errors.length

  // ---- Study: applies by itself behind a modal, then the modal is gone after the reload ---------------------------------
  {
    const page = await launch({ ready: true, once: true, applyMs: 1800 })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await waitDialog(page)
    check('Study: a waiting update applies by itself (modal appears, no button pressed)', true)
    const d = await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]')
      const title = document.getElementById(el.getAttribute('aria-labelledby'))?.textContent
      const status = el.querySelector('[role="status"][aria-live="polite"]')
      const fill = el.querySelector('.update-bar > span')
      const back = document.querySelector('.update-backdrop').getBoundingClientRect()
      return {
        modal: el.getAttribute('aria-modal'), title, status: status?.textContent ?? null,
        anim: fill ? getComputedStyle(fill).animationName : null, focusInside: el.contains(document.activeElement) || document.activeElement === el,
        described: !!document.getElementById(el.getAttribute('aria-describedby')),
        full: back.width === innerWidth && back.height === innerHeight,
      }
    })
    check('modal: role=dialog, aria-modal, labelled "Updating TC Trainer"', d.modal === 'true' && d.title === 'Updating TC Trainer', JSON.stringify(d))
    check('modal: polite live status in plain words (Installing… or Restarting TC Trainer…)', /^(Installing…|Restarting TC Trainer…)$/.test(d.status ?? ''), d.status)
    check('modal: the bar does not animate under reduced motion', d.anim === 'none', JSON.stringify(d))
    check('modal: covers the whole screen', d.full, JSON.stringify(d))
    const pb = await bar(page)
    check('progress bar: role=progressbar, min 0, max 100, labelled, no fake percentage while the phase has no count', pb && pb.min === '0' && pb.max === '100' && pb.now === null && /Installing|Restarting/.test(pb.text ?? '') && pb.text === pb.label, JSON.stringify(pb))
    // Not dismissable: Escape and a tap on the backdrop do nothing; no button at all.
    await page.keyboard.press('Escape')
    await page.mouse.click(3, 3)
    check('modal: Escape and a tap on the backdrop do not close it', await dialogUp(page))
    check('modal: focus moved into the dialog and it has a description', d.focusInside && d.described, JSON.stringify(d))
    // Focus trap: Tab and Shift+Tab never leave the dialog.
    let trapped = true
    for (const shift of [false, true, false, false]) {
      if (shift) await page.keyboard.down('Shift')
      await page.keyboard.press('Tab')
      if (shift) await page.keyboard.up('Shift')
      if (!(await page.evaluate(() => { const el = document.querySelector('[role="dialog"]'); return !!el && (el.contains(document.activeElement) || document.activeElement === el) }))) trapped = false
    }
    check('modal: Tab / Shift+Tab keep focus inside (trap)', trapped)
    check('modal: nothing to click away (no Close button while applying)', !(await page.$('[role="dialog"] button')))
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]') && !!document.querySelector('.home[data-ready]'), { timeout: 15000 })
    check('after the reload the modal is gone by itself', !(await dialogUp(page)))
    check('the page reloaded once for the update', page.__navs === 2, String(page.__navs))
    await page.waitForFunction(() => /Updated to the version of \d+ \w+ \d{4}\./.test(document.querySelector('.update-toast')?.textContent ?? ''), { timeout: 5000 }).catch(() => {})
    check('a brief "Updated to the version of <date>" note shows after the reload', /Updated to the version of \d+ \w+ \d{4}\./.test(await page.$eval('.update-toast', (e) => e.textContent).catch(() => '')))
    check('no "Update now" banner or button anywhere after the update', !(await updateNow(page)))
    check('the apply was recorded once for the loop guard', (await applies(page)) === 1)
    await page.close()
  }

  // ---- deferred during a guided lesson, applied after leaving -------------------------------------------------------------
  {
    const page = await launch({ ready: true, once: true, applyMs: 800, readyAfterMs: 1500 })
    await openLessonPage(page, 4, 5)
    await page.click('.guided-card .primary')
    await guidedUp(page)
    // Answer a few steps so there is a saved run to resume.
    await playRun(page, { prefix: 'upd', overflow: false, stopAfter: 3, dialogueDone: false, decide: () => 'correct' })
    await wait(2500)
    check('during a guided lesson the update is not applied and nothing announces a button', !(await dialogUp(page)) && !(await updateNow(page)))
    const navsInLesson = page.__navs
    await wait(6000) // well past the idle time and several evaluation rounds
    check('still not applied after waiting in the lesson (no modal, no reload)', !(await dialogUp(page)) && page.__navs === navsInLesson && (await page.$('.guided')) !== null, String(page.__navs))
    check('nothing was recorded as applied', (await applies(page)) === 0)
    await page.evaluate(() => document.querySelector('.gl-exit')?.click()); await wait(500)
    await clickText(page, 'Leave', '.gl-dialog-actions button')
    await page.waitForSelector('.gl-summary', { timeout: 5000 })
    await wait(5000)
    check('on the lesson summary it is still deferred', !(await dialogUp(page)))
    await clickText(page, 'Done')
    await page.waitForSelector('.lesson-head', { timeout: 8000 })
    await wait(5000)
    check('on a lesson page (not a quiet screen) it is still deferred', !(await dialogUp(page)))
    await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Study')?.click() })
    await waitDialog(page)
    check('after leaving to the Study screen it applies (modal appears)', true)
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]') && !!document.querySelector('nav.tabs'), { timeout: 15000 })
    check('and the modal is gone after the reload', !(await dialogUp(page)))
    // The saved run survives the reload: the lesson page still offers Resume.
    await page.evaluate(() => { document.querySelector('.home')?.scrollIntoView() })
    const resumable = await page.evaluate(() => /Resume/.test(document.body.innerText))
    check('the unfinished lesson run is still there after the update (Resume offered)', resumable)
    await page.close()
  }

  // ---- Progress and Settings list are quiet screens; a Settings page is not -------------------------------------------------
  {
    const page = await launch({ ready: true, once: true, applyMs: 500, readyAfterMs: 1000 })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await openSettings(page, 'Display')
    await wait(6000)
    check('on a Settings page (controls) the update waits', !(await dialogUp(page)))
    await openSettings(page)
    await waitDialog(page)
    check('on the Settings list it applies', true)
    await page.close()
  }

  // ---- offline: never attempted --------------------------------------------------------------------------------------------
  {
    const page = await launch({ ready: true, once: true, applyMs: 500, readyAfterMs: 1500 })
    await page.setOfflineMode(true)
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await wait(6000)
    check('offline: no attempt (no modal)', !(await dialogUp(page)) && page.__navs === 1)
    await page.setOfflineMode(false)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await waitDialog(page, 10000)
    check('back online: it applies', true)
    await page.close()
    // Offline mode makes unrelated background requests fail on purpose; do not count those.
    for (let i = errors.length - 1; i >= errors0; i--) if (/ERR_INTERNET_DISCONNECTED|net::ERR_/.test(errors[i])) errors.splice(i, 1)
  }

  // ---- no reload loop, and the button still works -------------------------------------------------------------------------
  {
    const page = await launch({ ready: true, applyMs: 500 }) // the "new version" comes back after every reload
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await waitDialog(page)
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]') && !!document.querySelector('.home[data-ready]'), { timeout: 15000 })
    await wait(300)
    const navsAfterFirst = page.__navs
    await wait(9000)
    check('no loop: the update came back after the reload but was not applied again', !(await dialogUp(page)) && page.__navs === navsAfterFirst, `${navsAfterFirst} -> ${page.__navs}`)
    check('no loop: exactly one automatic apply is recorded', (await applies(page)) === 1)
    check('no "Update now" button is offered', !(await updateNow(page)))
    await openSettings(page, 'Help and about')
    const navsBeforeCheck = page.__navs
    await clickText(page, 'Check for updates')
    await waitDialog(page, 5000)
    await wait(2500)
    check('and Check for updates still starts the update (modal, then reload)', page.__navs === navsBeforeCheck + 1, `${navsBeforeCheck} -> ${page.__navs}`)
    await page.close()
  }

  // ---- Check for updates while a version is still downloading: real counts, then Installing, Restarting ----------------------
  {
    const page = await launch({ downloadMs: 5000, applyMs: 2400, once: true })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await openSettings(page, 'Help and about')
    await clickText(page, 'Check for updates')
    await waitDialog(page, 5000)
    const seen = []
    const t0 = Date.now()
    while (Date.now() - t0 < 14000 && (await dialogUp(page))) {
      const b = await bar(page).catch(() => null)
      if (b) seen.push(b)
      await wait(120)
    }
    const dl = seen.filter((b) => /^Downloading the new version… \d+%$/.test(b.label))
    const nums = dl.map((b) => Number(b.now))
    check('download phase: the bar shows real counts and the label matches aria-valuenow', dl.length >= 3 && dl.every((b) => b.now !== null && b.label.includes(b.now + '%') && b.min === '0' && b.max === '100'), JSON.stringify(dl.slice(0, 3)))
    check('download phase: the percentage only goes up', nums.every((n, i) => i === 0 || n >= nums[i - 1]), nums.join(','))
    check('then Installing… and Restarting TC Trainer… are shown in order', seen.some((b) => b.label === 'Installing…') && seen.some((b) => b.label === 'Restarting TC Trainer…') && seen.findIndex((b) => b.label === 'Installing…') < seen.findIndex((b) => b.label === 'Restarting TC Trainer…'), [...new Set(seen.map((b) => b.label.replace(/\d+%/, 'N%')))].join(' | '))
    check('the modal is gone after the restart', !(await dialogUp(page)))
    await page.close()
  }

  // ---- failure: calm message, Close, button fallback, no stuck modal ------------------------------------------------------
  {
    const page = await launch({ ready: true, apply: 'fail', timeoutMs: 2500 })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await waitDialog(page)
    await page.waitForFunction(() => /Couldn't update\. We'll try again\./.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), { timeout: 10000 })
    check('failure: the modal turns into "Couldn\'t update. We\'ll try again."', true)
    const f = await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]')
      return { buttons: [...el.querySelectorAll('button')].map((b) => b.textContent), focusOnClose: document.activeElement?.textContent === 'Close', labelled: !!document.getElementById(el.getAttribute('aria-labelledby'))?.textContent }
    })
    check('failure: the progress bar is gone, only the calm text and Close remain', !(await bar(page)))
    check('failure: one Close button, focused, dialog still labelled', f.buttons.length === 1 && f.buttons[0] === 'Close' && f.focusOnClose && f.labelled, JSON.stringify(f))
    let trapped = true
    for (const shift of [false, true, false]) {
      if (shift) await page.keyboard.down('Shift')
      await page.keyboard.press('Tab')
      if (shift) await page.keyboard.up('Shift')
      if (!(await page.evaluate(() => document.activeElement?.textContent === 'Close'))) trapped = false
    }
    check('failure: the focus trap holds on the single Close button', trapped)
    await page.keyboard.press('Escape')
    await waitNoDialog(page, 3000)
    check('Escape closes the failure message', !(await dialogUp(page)))
    check('after Close there is no Update now button; the app is usable', !(await updateNow(page)) && !!(await page.$('nav.tabs')))
    await wait(5000)
    check('it does not retry right away (cooldown), so it never gets stuck behind the modal', !(await dialogUp(page)) && page.__navs === 1)
    await page.close()
    const again = await launch({ ready: true, apply: 'fail', timeoutMs: 2000 })
    await waitDialog(again)
    await again.waitForFunction(() => document.querySelector('[role="dialog"] button'), { timeout: 8000 })
    await clickText(again, 'Close', '[role="dialog"] button')
    await waitNoDialog(again, 3000)
    check('the Close button closes the message', !(await dialogUp(again)))
    await again.close()
  }

  // ---- layout: 320 and 390, light and dark, applying and failed -----------------------------------------------------------
  for (const width of [320, 390]) {
    for (const scheme of ['light', 'dark']) {
      for (const failed of [false, true]) {
        const page = await launch(failed ? { ready: true, apply: 'fail', timeoutMs: 1500 } : { ready: true, applyMs: 20000 }, { width, scheme })
        await waitDialog(page)
        if (failed) await page.waitForSelector('[role="dialog"] button', { timeout: 8000 })
        await checkFits(check, `layout ${width} ${scheme} ${failed ? 'failed' : 'applying'}: no sideways scroll`, page)
        const box = await page.evaluate(() => { const r = document.querySelector('.update-modal').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight } })
        check(`layout ${width} ${scheme} ${failed ? 'failed' : 'applying'}: the dialog sits inside the screen`, box.l >= 0 && box.r <= box.vw && box.t >= 0 && box.b <= box.vh, JSON.stringify(box))
        const contrast = await page.evaluate(() => {
          const el = document.querySelector('.update-modal')
          const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number)
          const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
          const a = lum(rgb(getComputedStyle(el).color)); const b = lum(rgb(getComputedStyle(el).backgroundColor))
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        })
        check(`layout ${width} ${scheme}: dialog text contrast is at least 4.5:1`, contrast >= 4.5, contrast.toFixed(1))
        if (width === 320 || scheme === 'dark') await page.screenshot({ path: resolve(ARTIFACTS, `update-${width}-${scheme}${failed ? '-failed' : ''}.png`) })
        await page.close()
      }
    }
  }

  // ---- Settings -> Help and about -> About: version, Check for updates, What's new --------------------------------------------
  {
    const page = await launch(null)
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await openSettings(page, 'Help and about')
    const about = await page.evaluate(() => {
      const fs = [...document.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent === 'About')
      const det = fs?.querySelector('details.changelog')
      return {
        version: /Version \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(fs?.textContent ?? ''),
        check: [...(fs?.querySelectorAll('button') ?? [])].some((b) => b.textContent === 'Check for updates'),
        closed: !!det && !det.open,
        summary: det?.querySelector('summary')?.textContent ?? '',
        entries: det?.querySelectorAll('.changelog-entry').length ?? 0,
        older: [...(det?.querySelectorAll('button') ?? [])].some((b) => b.textContent === 'Show older'),
      }
    })
    check('About: shows the version, a Check for updates button and a What\'s new list', about.version && about.check && about.summary.startsWith("What's new"), JSON.stringify(about))
    check('What\'s new is a native <details>, closed, with the latest entry\'s title visible', about.closed && /\d+ \w+ 2026: /.test(about.summary), about.summary)
    check('What\'s new lists 10 entries and offers Show older when there are more', about.entries === 10 && about.older, JSON.stringify(about))
    await page.evaluate(() => { document.querySelector('details.changelog').open = true })
    await clickText(page, 'Show older')
    const after = await page.evaluate(() => ({ n: document.querySelectorAll('.changelog-entry').length, older: [...document.querySelectorAll('button')].some((b) => b.textContent === 'Show older'), h: document.querySelector('.changelog-entry h4')?.textContent }))
    check('Show older reveals the rest and goes away', after.n > 10 && !after.older, JSON.stringify(after))
    check('each entry has a dated heading and items', /^\d+ \w+ \d{4}/.test(after.h ?? ''), after.h)
    await clickText(page, 'Check for updates')
    await page.waitForFunction(() => /\S/.test(document.querySelector('.about-update [role="status"]')?.textContent ?? ''), { timeout: 5000 }).catch(() => {})
    check('Check for updates answers in words', /version|automatically|offline/i.test(await page.$eval('.about-update [role="status"]', (e) => e.textContent).catch(() => '')))
    await page.close()
    for (const width of [320, 390]) {
      for (const scheme of ['light', 'dark']) {
        const p = await launch(null, { width, scheme })
        await p.waitForSelector('.home[data-ready]', { timeout: 15000 })
        await openSettings(p, 'Help and about')
        await p.evaluate(() => { document.querySelector('details.changelog').open = true })
        await clickText(p, 'Show older')
        await checkFits(check, `About + What's new ${width} ${scheme}: no sideways scroll`, p)
        if (scheme === 'dark') await p.screenshot({ path: resolve(ARTIFACTS, `changelog-${width}-${scheme}.png`), fullPage: true })
        await p.close()
      }
    }
  }

  // ---- 繁體中文: the update dialog, its failure message and About / What's new have no English left; 320px fits ----------------
  {
    const page = await launch({ ready: true, applyMs: 20000 }, { zh: true, width: 320 })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await waitDialog(page)
    const d = await page.evaluate(() => ({ title: document.getElementById('update-modal-title')?.textContent, label: document.querySelector('.update-label')?.textContent }))
    const left = await leftoverEnglish(page, '.update-backdrop')
    check('繁體中文: the update dialog says 正在更新 TC Trainer with a Chinese step, no English left', d.title === '正在更新 TC Trainer' && /^正在/.test(d.label ?? '') && left.length === 0, `${JSON.stringify(d)} | ${left.join(' ')}`)
    await checkFits(check, '繁體中文 320px update dialog: no sideways scroll', page)
    await page.screenshot({ path: resolve(ARTIFACTS, 'update-zh-320.png') })
    await page.close()
  }
  {
    const page = await launch({ ready: true, apply: 'fail', timeoutMs: 1500 }, { zh: true, width: 320 })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await waitDialog(page)
    await page.waitForFunction(() => /無法更新。我們稍後會再試一次。/.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), { timeout: 10000 }).catch(() => {})
    const f = await page.evaluate(() => ({ text: document.querySelector('[role="dialog"]')?.textContent, buttons: [...document.querySelectorAll('[role="dialog"] button')].map((b) => b.textContent) }))
    check('繁體中文: the failure message and its Close button are Chinese', /無法更新。我們稍後會再試一次。/.test(f.text ?? '') && f.buttons.join('|') === '關閉' && (await leftoverEnglish(page, '.update-backdrop')).length === 0, JSON.stringify(f))
    await page.close()
  }
  {
    const page = await launch(null, { zh: true, width: 320 })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await page.click('nav.tabs button:last-child')
    await page.waitForSelector('.settings-home', { timeout: 5000 })
    await page.click('[data-settings-row="help"]')
    await page.waitForSelector('.about-update', { timeout: 5000 })
    await page.evaluate(() => { document.querySelector('details.changelog').open = true })
    const summary = await page.$eval('details.changelog summary', (e) => e.textContent)
    const entries = await page.$$eval('.changelog-entry h4', (hs) => hs.map((h) => h.textContent))
    const left = [...await leftoverEnglish(page, '.about-update'), ...await leftoverEnglish(page, 'details.changelog')]
    check('繁體中文: What\'s new shows 最新消息, Chinese dates and the ten newest entries in Chinese', /^最新消息\d{4}年\d{1,2}月\d{1,2}日：/.test(summary) && entries.length === 10 && entries.every((h) => /^\d{4}年\d{1,2}月\d{1,2}日 /.test(h)) && left.length === 0, `${summary} | ${entries[0]} | ${left.join(' ')}`)
    await page.$eval('.about-update button', (b) => b.click())
    await page.waitForFunction(() => /\S/.test(document.querySelector('.about-update [role="status"]')?.textContent ?? ''), { timeout: 5000 }).catch(() => {})
    const said = await page.$eval('.about-update [role="status"]', (e) => e.textContent).catch(() => '')
    check('繁體中文: Check for updates (檢查更新) answers in Chinese', /[一-鿿]/.test(said) && !/[A-Za-z]{3,}/.test(said.replace('App', '')), said)
    await checkFits(check, '繁體中文 320px About + What\'s new: no sideways scroll', page)
    await page.screenshot({ path: resolve(ARTIFACTS, 'changelog-zh-320.png'), fullPage: true })
    await page.close()
  }

  const fresh = errors.slice(errors0).filter((e) => !/Failed to load resource/.test(e))
  check('no page errors during the update checks', fresh.length === 0, fresh.slice(0, 3).join(' | '))
}
