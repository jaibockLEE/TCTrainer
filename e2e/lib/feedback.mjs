// Feedback: the "Feedback" link next to "Help" on the Study header opens "Send feedback" (category, text, Send). The page
// validates calmly (at least 10 characters, live count), sends JSON with the X-TCT header and only the allowed fields, says
// thank you, and gives a calm message for each failure (rate limited, unavailable, offline). The server is faked here
// (worker/test/feedback.test.ts covers the real route); also checked: the honeypot is invisible, the header fits at 320 px, and
// the screen in the Chinese interface.
import { check, env, errors, nap, newPage } from './harness.mjs'
import { activePrompt } from './activePrompt.mjs'

async function boot(ctx, { width = 390, settings, answer = () => ({ status: 200, body: '{"ok":true}' }) } = {}) {
  const page = await newPage(ctx, { tag: 'FB', width })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  const sent = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path === '/api/config') return req.respond({ status: 200, contentType: 'application/json', body: '{"accounts":false,"leaderboard":false}' })
    if (path === '/api/feedback') {
      sent.push({ method: req.method(), headers: req.headers(), body: req.postData() })
      const a = answer(sent.length)
      return req.respond({ status: a.status, contentType: 'application/json', body: a.body })
    }
    if (path.startsWith('/api/')) return req.respond({ status: 404, contentType: 'application/json', body: '{}' })
    req.continue()
  })
  await page.evaluateOnNewDocument((settings) => {
    try {
      localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}')
      if (settings) localStorage.setItem('tctrainer.settings', JSON.stringify(settings))
    } catch { /* ignore */ }
  }, settings ?? null)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('header.top .feedback-link', { timeout: 10000 })
  return { page, sent }
}

const open = async (page) => {
  await page.click('header.top .feedback-link')
  await page.waitForSelector('section.feedback textarea', { timeout: 8000 })
}
const typeMsg = async (page, text) => { await page.click('section.feedback textarea'); await page.keyboard.type(text) }
const resultText = (page) => page.$eval('section.feedback', (s) => s.querySelector('.feedback-result')?.textContent ?? '').catch(() => '')

export async function feedback() {
  console.log('\n== Feedback: Study header link, form, validation, send, failures, Chinese ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- the header link, at 320 and 390 px ------------------------------------------------------------------------
  for (const width of [320, 390]) {
    const { page } = await boot(ctx, { width })
    const hd = await page.evaluate(() => {
      const box = (s) => { const e = document.querySelector(s); const r = e?.getBoundingClientRect(); return r ? { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, w: r.width, text: e.textContent.trim() } : null }
      return { help: box('header.top .help-link:not(.feedback-link)'), fb: box('header.top .feedback-link'), h1: box('header.top h1'), vw: innerWidth, sw: document.documentElement.scrollWidth }
    })
    const ok = hd.help && hd.fb && hd.fb.text === 'Feedback' && hd.fb.h >= 43.5 && hd.fb.w >= 43.5 && hd.fb.l >= hd.help.r - 0.5 && hd.fb.r <= hd.vw && hd.sw <= hd.vw && hd.h1.r <= hd.help.l
    check(`${width}px: "Feedback" sits next to "Help" in the Study header, 44px, nothing overlaps or overflows`, ok, JSON.stringify(hd))
    // The streak chip sits on the same line as Help/Feedback, and its 🔥 is not squeezed onto the day count (a global .flame
    // rule from the lesson fire bar once shrank it to a 0.8em box).
    const chip = await page.evaluate(() => {
      const c = document.querySelector('header.top .streak-chip'), f = c?.querySelector('.flame'), d = c?.querySelector('.streak-days'), h = document.querySelector('header.top .help-link')
      if (!c || !f || !d || !h) return null
      const cr = c.getBoundingClientRect(), fr = f.getBoundingClientRect(), dr = d.getBoundingClientRect(), hr = h.getBoundingClientRect()
      return { chipMid: cr.top + cr.height / 2, helpMid: hr.top + hr.height / 2, flameRight: fr.right, daysLeft: dr.left, flameW: fr.width, font: parseFloat(getComputedStyle(f).fontSize) }
    })
    check(`${width}px: the streak chip lines up with Help/Feedback and its flame does not overlap the day count`,
      !!chip && Math.abs(chip.chipMid - chip.helpMid) <= 3 && chip.flameRight <= chip.daysLeft + 0.5 && chip.flameW >= chip.font * 0.9, JSON.stringify(chip))
    await page.close()
  }

  // ---- the form: validation, send, thank you ----------------------------------------------------------------------
  {
    const { page, sent } = await boot(ctx)
    await open(page)
    const form = await page.evaluate(() => ({
      head: document.activeElement?.tagName === 'H2' && document.activeElement.textContent,
      cats: [...document.querySelectorAll('section.feedback select option')].map((o) => o.textContent),
      count: document.querySelector('.feedback-count')?.textContent,
      hp: (() => { const i = document.querySelector('input[name="website"]'); const r = i?.closest('.feedback-hp')?.getBoundingClientRect(); return i ? { tab: i.tabIndex, right: r.right, w: r.width, hidden: i.closest('[aria-hidden="true"]') !== null } : null })(),
    }))
    check('Feedback opens "Send feedback" with focus on its heading', form.head === 'Send feedback', JSON.stringify(form))
    check('four categories to choose from', form.cats.length === 4 && form.cats[0] === "Something isn't working", JSON.stringify(form.cats))
    check('the honeypot field is not visible, not tabbable and hidden from screen readers', !!form.hp && form.hp.tab === -1 && form.hp.hidden && (form.hp.right <= 0 || form.hp.w <= 1), JSON.stringify(form.hp))
    await typeMsg(page, 'Too short')
    await page.click('section.feedback button[type="submit"]')
    await nap(page, 150, 300)
    const short = await page.evaluate(() => { const t = document.querySelector('section.feedback textarea'); return { invalid: t.getAttribute('aria-invalid'), err: document.querySelector('.feedback-error')?.textContent, desc: t.getAttribute('aria-describedby') } })
    check('fewer than 10 characters: a calm inline message, aria-invalid, nothing sent', short.invalid === 'true' && /at least 10/.test(short.err ?? '') && sent.length === 0, JSON.stringify(short))
    await typeMsg(page, ' — the Camera tool is great!')
    check('the count follows the text', /^\d+ of 2000 characters$/.test(await page.$eval('.feedback-count', (e) => e.textContent)))
    await page.select('section.feedback select', 'idea')
    await page.click('section.feedback button[type="submit"]')
    await page.waitForSelector('.feedback-sent', { timeout: 8000 })
    const req = sent[0]
    const body = JSON.parse(req?.body ?? '{}')
    check('Send posts JSON with the X-TCT header and only category, message, version and language',
      req?.method === 'POST' && req.headers['x-tct'] === '1' && /application\/json/.test(req.headers['content-type'] ?? '') && body.category === 'idea' && /Camera tool is great/.test(body.message) &&
      Object.keys(body).every((k) => ['category', 'message', 'appVersion', 'lang', 'website'].includes(k)) && !body.website, JSON.stringify({ body, h: req?.headers['x-tct'] }))
    await page.waitForFunction(() => document.activeElement === document.querySelector('.feedback-sent'), { timeout: 3000 }).catch(() => {})
    const ty = await page.evaluate(() => { const r = document.querySelector('.feedback-sent'); return { role: r?.getAttribute('role'), focused: document.activeElement === r, active: document.activeElement?.outerHTML.slice(0, 80), text: r?.textContent } })
    check('"Thank you" is announced (role=status) and has focus', ty.role === 'status' && ty.focused && /Thank you/.test(ty.text ?? ''), JSON.stringify(ty))
    await page.click('section.feedback .feedback-btn.secondary')
    await page.waitForSelector('section.feedback textarea', { timeout: 5000 })
    check('"Send more feedback" opens an empty form again', (await page.$eval('section.feedback textarea', (t) => t.value)) === '')
    await page.click('section.feedback .help-back')
    await page.waitForSelector('header.top .feedback-link', { timeout: 5000 })
    check('Back returns to the Study page', true)
    await page.close()
  }

  // ---- failures: calm words, the text is kept ----------------------------------------------------------------------
  for (const [status, re, label] of [[429, /a lot of feedback today/, 'rate limited (429)'], [503, /isn't available right now/, 'unavailable (503)']]) {
    const { page } = await boot(ctx, { answer: () => ({ status, body: '{"error":"x"}' }) })
    await open(page)
    await typeMsg(page, 'A long enough message for the test.')
    await page.click('section.feedback button[type="submit"]')
    await page.waitForFunction(() => document.querySelector('.feedback-result.feedback-error'), { timeout: 8000 })
    check(`${label}: a calm message in an alert, the text is kept`, re.test(await resultText(page)) && (await page.$eval('section.feedback textarea', (t) => t.value)) === 'A long enough message for the test.', await resultText(page))
    await page.close()
  }

  // ---- the Chinese interface ------------------------------------------------------------------------------------------------
  {
    const { page } = await boot(ctx, { settings: { uiLang: 'zh-TW' } })
    const link = await page.$eval('header.top .feedback-link', (e) => e.textContent)
    await open(page)
    const zh = await page.evaluate(() => ({ h: document.querySelector('section.feedback h2')?.textContent, send: document.querySelector('section.feedback button[type="submit"]')?.textContent }))
    check('in 繁體中文 the link says 意見 and the page 意見回饋 / 送出', link === '意見' && zh.h === '意見回饋' && zh.send === '送出', JSON.stringify({ link, ...zh }))
    await page.close()
  }

  // ---- the Friday "most active learners" prompt that leads here (activePrompt.mjs) --------------------------------------
  await activePrompt()

  // 429 and 503 are what this suite asks the fake server for: the browser logs them as console errors, which is expected here.
  for (let i = errors.length - 1; i >= errors0; i--) if (/status of (429|503)/.test(errors[i])) errors.splice(i, 1)
  check('no console or page errors during the Feedback checks', errors.length === errors0, errors.slice(errors0).join(' | ').slice(0, 300))
  await ctx.close()
}
