// The "stage": one phone-sized page driving the REAL app (app/dist) against the e2e fake backend, plus the small helper API
// (`h`) that storyboards use. Everything here is condition-based (waits for text/selectors), never fixed sleeps, except the
// deliberate holds that give a viewer time to read.
import { installFake } from '../../e2e/lib/board.mjs'
import { installOverlay } from './overlay.mjs'

export const VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CLICKABLE = 'button, a, [role=button], [role=tab], summary, label, select, input'

/** Finds an element in the page. Target: a CSS selector string, or {text, sel?, nth?, exact?} (visible text of a clickable thing). */
function finder(target) {
  return function find({ target }) {
    const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }
    if (typeof target === 'string') return [...document.querySelectorAll(target)].find(visible) ?? null
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
    const want = norm(target.text).toLowerCase()
    const pool = [...document.querySelectorAll(target.sel ?? 'button, a, [role=button], [role=tab], summary, label')].filter((e) => visible(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true')
    const labels = (e) => [norm(e.textContent).toLowerCase(), norm(e.getAttribute('aria-label')).toLowerCase()]
    let hits = pool.filter((e) => labels(e).some((l) => l === want || l.startsWith(want + ' ') || l.startsWith(want + '：')))
    if (!hits.length && !target.exact) hits = pool.filter((e) => labels(e).some((l) => l.includes(want)))
    return hits[target.nth ?? 0] ?? null
  }
}
void finder

/** English Settings page titles -> page ids (app/src/lib/labels.ts SETTINGS_PAGES). */
const SETTINGS_IDS = { 'Account': 'account', 'Daily goal and reminders': 'goals', 'Lessons and books': 'lessons', 'Sound and speech': 'sound', 'Display': 'display', 'Language': 'language', 'Your data': 'data', 'Help and about': 'help' }

/**
 * @param {import('puppeteer').Browser} browser
 * @param {{ base: string, mode: 'video'|'shots', fake?: object|null, settings?: object, landing?: boolean, lang?: string, seed?: (page: import('puppeteer').Page) => Promise<void>, speed?: number }} o
 */
export async function openStage(browser, o) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  await page.setViewport(VIEWPORT)
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  const video = o.mode === 'video'
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.evaluateOnNewDocument(installOverlay, { enabled: video })
  await page.evaluateOnNewDocument((settings, landing) => {
    try {
      if (!landing) localStorage.setItem('tctrainer.landing', 'skipped')
      if (settings) localStorage.setItem('tctrainer.settings', JSON.stringify(settings))
    } catch { /* ignore */ }
    // The invite link is built from the page's own address (a local test port): show the real one instead.
    setInterval(() => {
      for (const i of document.querySelectorAll('input.lb-link')) if (i.value.startsWith(location.origin)) i.value = i.value.replace(location.origin, 'https://tctrainer.app')
    }, 50)
    // Calm, deterministic visuals: no flashing caret, no smooth-scroll surprises.
    document.addEventListener('DOMContentLoaded', () => {
      const st = document.createElement('style'); st.textContent = '*{caret-color:transparent} .app-status.done{display:none !important} html{scroll-behavior:auto !important}'; document.head.append(st)
    })
  }, o.settings ?? null, !!o.landing)
  const fake = o.fake === null ? null : installFake(page, { leaderboard: false, signedIn: false, ...(o.fake ?? {}) })
  const s = { ctx, page, fake, errors, video, last: null, step: 0, steps: 0 }
  await page.goto(o.base + '/', { waitUntil: 'networkidle0' })
  if (o.seed) {
    await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 15000 })
    await o.seed(page)
    await page.reload({ waitUntil: 'networkidle0' })
  }
  s.h = makeHelpers(s, o)
  return s
}

function makeHelpers(s, o) {
  const { page } = s
  const speed = o.speed ?? 1
  // A target by visible text may carry its Chinese label (`zh`): used when the app runs in Chinese (guides/lib/lang.mjs).
  const localTarget = (t) => (o.lang === 'zh-TW' && t && typeof t === 'object' && !Array.isArray(t) && t.zh ? { ...t, text: t.zh } : t)
  const h = {
    page,
    fake: s.fake,
    video: s.video,
    /** Pause so a viewer can read; skipped (almost) when only taking screenshots. */
    hold: (ms) => sleep(s.video ? ms * speed : Math.min(ms, 120)),
    async handle(target, timeout = 10000) {
      target = localTarget(target)
      const t0 = Date.now()
      for (;;) {
        const hd = await page.evaluateHandle(finder(target), { target })
        const el = hd.asElement()
        if (el) return el
        await hd.dispose()
        if (Date.now() - t0 > timeout) throw new Error('not found within ' + timeout + 'ms: ' + JSON.stringify(target))
        await sleep(150)
      }
    },
    async exists(target) { target = localTarget(target); const hd = await page.evaluateHandle(finder(target), { target }); const ok = !!hd.asElement(); await hd.dispose(); return ok },
    /** Waits until the page text matches (RegExp or string, case-insensitive) or a selector appears. */
    async waitText(re, timeout = 10000) {
      const src = re instanceof RegExp ? re.source : String(re).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      await page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), { timeout }, src)
    },
    async waitFor(selector, timeout = 10000) { await page.waitForSelector(selector, { visible: true, timeout }) },
    /** Scrolls the element into the upper-middle part of the screen (clear of the bottom caption). */
    async reveal(target, at = 0.4) {
      const el = await h.handle(target, 40000)
      await el.evaluate((e, at) => {
        // Pages fit one screen and scroll inside a box (main > section): scroll every scrollable ancestor, then the window.
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
          const cs = getComputedStyle(p)
          if (!/(auto|scroll)/.test(cs.overflowY) || p.scrollHeight <= p.clientHeight + 1) continue
          const pr = p.getBoundingClientRect(), r = e.getBoundingClientRect()
          p.scrollTop += r.top + r.height / 2 - (pr.top + pr.height * at)
        }
        const r = e.getBoundingClientRect()
        window.scrollBy(0, r.top + r.height / 2 - innerHeight * at)
      }, at)
      await sleep(s.video ? 350 : 120)
      return el
    },
    /** Shows the dot, taps (real pointer events) and shows the ring. */
    async tap(target, { at = 0.4, settle = 450 } = {}) {
      const el = await h.reveal(target, at)
      const box = await el.boundingBox()
      if (!box) throw new Error('no box for ' + JSON.stringify(target))
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      s.last = el
      await page.evaluate((x, y) => window.__g.point(x, y), x, y)
      await h.hold(650)
      await page.mouse.click(x, y)
      await page.evaluate((x, y) => window.__g.tapped(x, y), x, y)
      await sleep(s.video ? settle : 150)
    },
    /** Types like a person (visible keystrokes). */
    async type(target, text, { delay = 90 } = {}) {
      await h.tap(target)
      await page.keyboard.type(text, { delay: s.video ? delay : 0 })
      await h.hold(300)
    },
    async swipe(fromSel, dx, { steps = 14 } = {}) {
      const el = await h.handle(fromSel)
      const b = await el.boundingBox()
      const y = b.y + b.height / 2, x0 = b.x + b.width / 2 + (dx < 0 ? b.width * 0.3 : -b.width * 0.3)
      await page.evaluate((x, y) => window.__g.point(x, y), x0, y)
      await h.hold(500)
      await page.mouse.move(x0, y); await page.mouse.down()
      for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + (dx * i) / steps, y); await sleep(s.video ? 22 : 4) }
      await page.mouse.up()
      await page.evaluate(() => window.__g.tapped(-100, -100))
      await sleep(s.video ? 500 : 150)
    },
    async goto(path) { await page.goto(o.base + path, { waitUntil: 'networkidle0' }) },
    /** Bottom tab bar. */
    tab: (name) => h.tap({ text: name, sel: 'nav.tabs button', exact: true }),
    /** A full-screen drawn picture over the app (for things the page cannot show, e.g. the silent switch). Always labelled as an illustration. */
    async showCard(html) {
      await page.evaluate((html, label) => {
        document.getElementById('g-card')?.remove()
        const c = document.createElement('div'); c.id = 'g-card'
        c.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#f4f1ea;font:16px/1.3 system-ui,sans-serif;color:#1c1a17;overflow:hidden'
        c.innerHTML = '<div style="background:#101828;color:#fff;text-align:center;font:700 14px/1 system-ui;padding:8px 0;letter-spacing:.06em">' + label + '</div>' + html
        document.documentElement.append(c)
      }, html, o.lang === 'zh-TW' ? '示意圖' : 'ILLUSTRATION')
      await sleep(s.video ? 400 : 120)
    },
    async hideCard() { await page.evaluate(() => document.getElementById('g-card')?.remove()); await sleep(s.video ? 300 : 80) },
    /**
     * Unrecorded shortcut: from anywhere in Settings, opens a Settings page (Settings is a list of pages). No dot, no ring.
     * `title` is the English page title (or the page id); the row is found by its id, so it works in the Chinese interface too.
     */
    async settingsTo(title) {
      const id = SETTINGS_IDS[title] ?? title
      await page.evaluate(() => {
        const back = document.querySelector('.settings-back')
        if (back) back.click(); else document.querySelector('nav.tabs button:last-child')?.click()
      })
      await page.waitForSelector('.settings-home', { visible: true, timeout: 10000 })
      await page.evaluate((id) => document.querySelector(`[data-settings-row="${id}"]`)?.click(), id)
      await page.waitForFunction((id) => document.querySelector('.settings-page')?.dataset.page === id, { timeout: 10000 }, id)
      await sleep(s.video ? 400 : 120)
    },
    async scrollTop() { await page.evaluate(() => window.scrollTo(0, 0)); await sleep(150) },
  }
  return h
}

/** Draws the static highlight (shots mode) on the element for `target`; null clears it. */
export async function highlight(stage, target) {
  const { page, h } = stage
  if (!target) { await page.evaluate(() => window.__g?.highlight(null)); return }
  const el = await h.handle(target)
  await page.evaluate((e) => window.__g.highlight(e), el)
}
