// Optional accounts UI (Settings > Account) against a FAKE server: puppeteer request interception answers /api/*,
// so no Worker or email is needed. Covers sign-in (new + existing), wrong code, the age step, resend countdown, sign out,
// device list, account deletion, the expired-session banner, accounts-off hiding the section, 320px layout, screenshots.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, wait } from './harness.mjs'

const TAG = 'AC'
const GOOD = '123456'
const KNOWN = 'known@example.com' // already has an account; every other address is new and needs the age tick

/** One fake backend per page. `s` is its mutable state (read it in checks). */
function installFake(page, { accounts = true } = {}) {
  const s = {
    accounts, signedIn: false, meStatus: 200, ageOk: new Set(), calls: [], email: '', deleted: false,
    devices: [
      { id: 'thisdevice1', label: 'Windows, Chrome', lastUsed: Date.now(), current: true },
      { id: 'otherdevice2', label: 'iPhone, Safari', lastUsed: Date.now() - 3 * 86_400_000, current: false },
    ],
  }
  const reply = (req, status, body, headers = {}) => req.respond({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store', ...headers }, body: JSON.stringify(body) })
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (!url.pathname.startsWith('/api/')) return req.continue()
    const m = req.method()
    const h = req.headers()
    let body = {}
    try { body = req.postData() ? JSON.parse(req.postData()) : {} } catch { /* not JSON */ }
    s.calls.push({ m, path: url.pathname, body, tct: h['x-tct'] })
    if (m !== 'GET' && h['x-tct'] !== '1') return reply(req, 403, { error: 'forbidden' })
    const p = url.pathname
    if (p === '/api/config') return reply(req, 200, { accounts: s.accounts, leaderboard: false })
    if (p === '/api/auth/start') {
      if (body.confirm13 === true) s.ageOk.add(body.email)
      return reply(req, 200, { ok: true })
    }
    if (p === '/api/auth/verify') {
      if (body.code !== GOOD) return reply(req, 400, { error: 'bad_code', message: "That code didn't work or has expired." })
      if (body.email !== KNOWN && !s.ageOk.has(body.email)) return reply(req, 400, { error: 'age_required' })
      s.signedIn = true; s.email = body.email; s.meStatus = 200
      return reply(req, 200, { ok: true, user: { id: 'u1', email: body.email }, isNew: body.email !== KNOWN })
    }
    if (p === '/api/auth/logout' || p === '/api/auth/logout-all') { s.signedIn = false; return reply(req, 200, { ok: true }) }
    if (p === '/api/account/me') {
      if (!s.signedIn || s.meStatus === 401) return reply(req, 401, { error: 'unauthorized' })
      return reply(req, 200, { email: s.email[0] + '***@' + s.email.split('@')[1], createdAt: Date.now(), devices: s.devices })
    }
    const rev = /^\/api\/account\/devices\/([^/]+)\/revoke$/.exec(p)
    if (rev) { s.devices = s.devices.filter((d) => d.id !== rev[1]); return reply(req, 200, { ok: true }) }
    if (p === '/api/account/delete/start') return reply(req, 200, { ok: true })
    if (p === '/api/account' && m === 'DELETE') {
      if (body.code !== GOOD) return reply(req, 400, { error: 'bad_code', message: 'x' })
      s.signedIn = false; s.deleted = true
      return reply(req, 200, { ok: true })
    }
    return reply(req, 404, { error: 'not_found' })
  })
  return s
}

const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const click = async (page, label, sel = '.account button') => {
  const ok = await page.evaluate((label, sel) => {
    const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === label || e.getAttribute('aria-label') === label)
    if (!b || b.disabled) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  }, label, sel)
  if (!ok) throw new Error(`no enabled "${label}" button`)
}
const accountText = (page) => page.$eval('section.account', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const waitFor = (page, fn, arg, t = 6000) => page.waitForFunction(fn, { timeout: t }, arg)
const typeInto = async (page, sel, v) => { await page.focus(sel); await page.$eval(sel, (i) => i.select()); await page.keyboard.press('Backspace'); await page.type(sel, v) }

async function open(page, fake) {
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  const s = installFake(page, fake)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await tab(page, 'Settings')
  await page.waitForSelector('.settings', { timeout: 8000 })
  return s
}

async function signInAs(page, email) {
  await typeInto(page, '.account input[type=email]', email)
  await click(page, 'Send code')
  await page.waitForSelector('.account input.acct-code', { timeout: 5000 })
  await page.type('.account input.acct-code', GOOD)
  await waitFor(page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
}

const snapEl = async (page, name) => (await page.$('section.account')).screenshot({ path: resolve(ARTIFACTS, `account-${name}.png`) })

export async function account() {
  console.log('\n== Account: sign-in, age step, resend, devices, sign out, delete, expired banner ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- accounts off: the section is not there at all ------------------------------------------------
  {
    const page = await newPage(ctx, { tag: TAG })
    await open(page, { accounts: false })
    check('accounts off: no Account section in Settings', !(await page.$('section.account')))
    check('accounts off: no "Account" heading or sign-in text anywhere on Settings', !(await page.evaluate(() => /Send code|Sign in with your email|What we store/.test(document.body.innerText))))
    await page.close()
  }
  {
    const page = await newPage(ctx, { tag: TAG })
    await page.setBypassServiceWorker(true)
    await page.setRequestInterception(true)
    page.on('request', (r) => (new URL(r.url()).pathname === '/api/config' ? r.respond({ status: 404, body: 'nope' }) : r.continue()))
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await tab(page, 'Settings')
    await page.waitForSelector('.settings')
    check('/api/config failing (404): treated as OFF, section hidden', !(await page.$('section.account')))
    await page.close()
  }

  // ---- signed out view, new account (age step), resend countdown, signed in ----------------------------
  const page = await newPage(ctx, { tag: TAG })
  const fake = await open(page)
  await page.waitForSelector('section.account', { timeout: 8000 })
  const settingsBefore = await page.evaluate(() => localStorage.getItem('tctrainer.settings'))
  let t = await accountText(page)
  check('signed out: plain-words explanation', /Optional\. Sign in with your email to keep your progress safe and use it on other devices\. Nothing changes if you don't\./.test(t ?? ''), t ?? '')
  check('signed out: Send code button and an email field with a real label', /Send code/.test(t ?? '') && await page.$eval('.account input[type=email]', (i) => i.labels?.length === 1))
  check('"What we store" panel lists email, synced data, leaderboard nickname/score, no name or birth date',
    await page.$eval('.acct-store', (d) => /email address/.test(d.textContent) && /progress and settings/.test(d.textContent) && /nickname and weekly score/.test(d.textContent) && /never store your name or birth date/.test(d.textContent) && /delete everything here at any time/.test(d.textContent)))
  await snapEl(page, 'signedout-light-390')

  await typeInto(page, '.account input[type=email]', 'not an email')
  await click(page, 'Send code')
  check('an invalid address is rejected locally, no request sent', /valid email/.test((await accountText(page)) ?? '') && !fake.calls.some((c) => c.path === '/api/auth/start'))

  const NEW = 'newbie@example.com'
  await typeInto(page, '.account input[type=email]', NEW)
  await click(page, 'Send code')
  await page.waitForSelector('.account input.acct-code', { timeout: 5000 }).catch(async (e) => { console.log('DEBUG', await accountText(page), JSON.stringify(fake.calls.slice(-3))); throw e })
  const attrs = await page.$eval('.acct-code', (i) => ({ ac: i.autocomplete, im: i.inputMode, pat: i.pattern, ml: i.maxLength, focused: document.activeElement === i, labelled: i.labels?.length === 1 }))
  check('code field: one-time-code, numeric, pattern, maxlength 6, labelled and focused after sending', attrs.ac === 'one-time-code' && attrs.im === 'numeric' && attrs.pat === '[0-9]*' && attrs.ml === 6 && attrs.focused && attrs.labelled, JSON.stringify(attrs))
  const start = fake.calls.find((c) => c.path === '/api/auth/start')
  check('start sent {email} with the X-TCT header and no confirm13 yet', start?.body.email === NEW && start.body.confirm13 === undefined && start.tct === '1', JSON.stringify(start))
  await snapEl(page, 'code-light-390')

  // resend countdown
  t = await accountText(page)
  const m = /Resend code in (\d+)s/.exec(t ?? '')
  check('resend button shows a visible countdown from 30 and is disabled', !!m && Number(m[1]) <= 30 && Number(m[1]) >= 27 && await page.evaluate(() => [...document.querySelectorAll('.account button')].find((b) => /Resend code/.test(b.textContent))?.disabled === true), t ?? '')
  await wait(2200)
  const m2 = /Resend code in (\d+)s/.exec((await accountText(page)) ?? '')
  check('the countdown ticks down', !!m2 && Number(m2[1]) < Number(m[1]), `${m?.[1]} -> ${m2?.[1]}`)
  await page.evaluate(() => { const o = Date.now; Date.now = () => o() + 31_000 }) // jump the clock instead of waiting 30 s
  await waitFor(page, () => { const b = [...document.querySelectorAll('.account button')].find((x) => x.textContent.trim() === 'Resend code'); return !!b && !b.disabled })
  check('after 30 s "Resend code" is enabled', true)
  await click(page, 'Resend code')
  await waitFor(page, () => /A new code is on its way/.test(document.querySelector('section.account').innerText))
  check('resend asks the server again and says so', fake.calls.filter((c) => c.path === '/api/auth/start').length === 2)
  await waitFor(page, () => /Resend code in \d+s/.test(document.querySelector('section.account').innerText))
  check('the countdown restarts after a resend', true)

  // wrong code (auto-submits on the 6th digit)
  await page.type('.account input.acct-code', '000000')
  await waitFor(page, () => /didn't work or has expired/.test(document.querySelector('section.account').innerText))
  t = await accountText(page)
  check('wrong code: calm constant message, auto-submitted without pressing a button', /That code didn't work or has expired\./.test(t ?? '') && fake.calls.some((c) => c.path === '/api/auth/verify' && c.body.code === '000000'))
  check('wrong code: field cleared and refocused for the next try', await page.$eval('.acct-code', (i) => i.value === '' && document.activeElement === i))
  check('the message does not say whether an account exists', !/exist|no account|not registered|already/i.test(t ?? ''))
  const verify0 = fake.calls.find((c) => c.path === '/api/auth/verify')
  check('verify sends email, code, a valid deviceId and a label', verify0.body.email === NEW && /^[A-Za-z0-9_-]{8,64}$/.test(verify0.body.deviceId) && typeof verify0.body.label === 'string', JSON.stringify(verify0.body))

  // correct code for a NEW account => age_required => age step
  await page.type('.account input.acct-code', GOOD)
  await waitFor(page, () => /I confirm I am 13 or older/.test(document.querySelector('section.account').innerText))
  check('new account: the age step appears (checkbox "I confirm I am 13 or older")', true)
  check('age step: Continue is disabled until ticked', await page.evaluate(() => [...document.querySelectorAll('.account button')].find((b) => b.textContent.trim() === 'Continue').disabled))
  await snapEl(page, 'age-light-390')
  await page.click('.account .acct-check input')
  const startsBefore = fake.calls.filter((c) => c.path === '/api/auth/start').length
  await click(page, 'Continue')
  await page.waitForSelector('.account input.acct-code', { timeout: 5000 })
  const again = fake.calls.filter((c) => c.path === '/api/auth/start').slice(startsBefore)
  check('ticking and continuing starts again WITH confirm13:true', again.length === 1 && again[0].body.confirm13 === true && again[0].body.email === NEW, JSON.stringify(again))
  check('then asks for the new code (empty, focused field)', await page.$eval('.acct-code', (i) => i.value === '' && document.activeElement === i))
  await page.type('.account input.acct-code', GOOD)
  await waitFor(page, () => /Signed in as/.test(document.querySelector('section.account').innerText))

  // ---- signed in view ------------------------------------------------------------------------------------
  t = await accountText(page)
  check('signed in: masked email shown, never the full address', /Signed in as n\*\*\*@example\.com/.test(t ?? '') && !/newbie/.test(t ?? ''), t ?? '')
  check('focus moves to the Account heading after sign-in', await page.evaluate(() => document.activeElement?.id === 'account-h'))
  check('sync status chip (stub says it is not on yet)', /Sync is not turned on yet/.test(t ?? ''), t ?? '')
  check('device list: labels, "This device", last used, "Remove" for others', /Windows, Chrome This device/.test(t ?? '') && /iPhone, Safari/.test(t ?? '') && /3 days ago/.test(t ?? '') && /Sign out this device/.test(t ?? '') && /Remove/.test(t ?? ''), t ?? '')
  check('Sign out, Sign out of all devices, Export (disabled, coming soon), Delete my account', /Sign out of all devices/.test(t ?? '') && /coming soon/i.test(t ?? '') && /Delete my account/.test(t ?? '') && await page.evaluate(() => [...document.querySelectorAll('.account button')].find((b) => /Export my data/.test(b.textContent))?.disabled === true))
  const marker = await page.evaluate(() => localStorage.getItem('tctrainer.auth'))
  check('only a minimal marker is stored (no token, no full email)', !!marker && JSON.parse(marker).signedIn === true && !/newbie/.test(marker) && !/token/i.test(marker), marker ?? '')
  check('all account buttons are at least 44px tall', await page.$$eval('.account button', (bs) => bs.filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().height >= 43.5)))
  await snapEl(page, 'signedin-light-390')

  // a reload keeps the session (cookie is the fake's `signedIn`)
  await page.reload({ waitUntil: 'networkidle0' })
  await tab(page, 'Settings')
  await waitFor(page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
  check('after a reload /api/account/me restores the signed-in view', true)

  // revoke another device
  await click(page, 'Remove iPhone, Safari')
  await waitFor(page, () => !/iPhone, Safari/.test(document.querySelector('.acct-devices').innerText))
  check('removing another device updates the list', fake.calls.some((c) => c.path === '/api/account/devices/otherdevice2/revoke' && c.m === 'POST'))

  // ---- expired session ------------------------------------------------------------------------------------
  fake.meStatus = 401
  await page.reload({ waitUntil: 'networkidle0' })
  await tab(page, 'Settings')
  await waitFor(page, () => /Sign in again to keep syncing/.test(document.querySelector('section.account')?.innerText ?? ''))
  t = await accountText(page)
  check('401 after a reload with the marker: expired banner, not a silent sign-out', /Sign in again to keep syncing/.test(t ?? '') && /Sign in again/.test(t ?? '') && !/Send code/.test(t ?? ''), t ?? '')
  await snapEl(page, 'expired-light-390')
  await click(page, 'Sign in again')
  await page.waitForSelector('.account input[type=email]')
  check('"Sign in again" opens the sign-in step with nothing prefilled', await page.$eval('.account input[type=email]', (i) => i.value === ''))
  fake.meStatus = 200
  await signInAs(page, KNOWN)
  check('an existing account signs in with no age step', !/13 or older/.test((await accountText(page)) ?? ''))

  // ---- sign out ----------------------------------------------------------------------------------------------
  await click(page, 'Sign out')
  await waitFor(page, () => /Send code/.test(document.querySelector('section.account').innerText))
  t = await accountText(page)
  check('sign out: back to the sign-in view, with a calm confirmation that study data is unchanged', /You are signed out\. Your study data on this device is unchanged\./.test(t ?? ''), t ?? '')
  check('sign out removed the marker and left settings (local data) untouched', (await page.evaluate(() => localStorage.getItem('tctrainer.auth'))) === null && (await page.evaluate(() => localStorage.getItem('tctrainer.settings'))) === settingsBefore)
  check('sign out called /api/auth/logout with X-TCT', fake.calls.some((c) => c.path === '/api/auth/logout' && c.tct === '1'))

  // ---- delete account (two steps + code) ------------------------------------------------------------------
  await signInAs(page, KNOWN)
  await click(page, 'Delete my account')
  t = await accountText(page)
  check('delete step 1 explains what is deleted and that local data stays', /permanently deletes your email address/.test(t ?? '') && /stays where it is/.test(t ?? ''), t ?? '')
  await snapEl(page, 'delete-light-390')
  await click(page, 'Send me a code')
  await page.waitForSelector('.account .acct-delete input.acct-code', { timeout: 5000 })
  check('delete step 2: a fresh code was requested; the field is focused', fake.calls.some((c) => c.path === '/api/account/delete/start' && c.m === 'POST') && await page.evaluate(() => document.activeElement?.classList.contains('acct-code')))
  check('the delete button stays disabled until 6 digits', await page.evaluate(() => [...document.querySelectorAll('.account button')].find((b) => /Delete my account for good/.test(b.textContent)).disabled))
  await page.type('.acct-delete input.acct-code', '999999')
  await click(page, 'Delete my account for good')
  await waitFor(page, () => /didn't work or has expired/.test(document.querySelector('section.account').innerText))
  check('a wrong delete code shows the constant message and keeps the account', fake.deleted === false)
  await page.type('.acct-delete input.acct-code', GOOD)
  await click(page, 'Delete my account for good')
  await waitFor(page, () => /Your account was deleted/.test(document.querySelector('section.account').innerText))
  t = await accountText(page)
  check('after deleting: signed-out view and a note that study data on this device is unchanged', fake.deleted && /Send code/.test(t ?? '') && /study data on this device is unchanged/.test(t ?? ''), t ?? '')
  const del = fake.calls.find((c) => c.path === '/api/account' && c.m === 'DELETE' && c.body.code === GOOD)
  check('DELETE /api/account sent {code} with X-TCT', del?.tct === '1')
  check('aria-live status region exists in the panel', !!(await page.$('section.account [role=status][aria-live=polite]')))
  await page.close()

  // ---- layout and screenshots: 320 and 390, light and dark ---------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext() // fresh storage: a leftover sign-in marker would show the expired banner
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p)
      await p.waitForSelector('section.account')
      check(`no horizontal overflow, signed out (${w}px, ${scheme})`, await noOverflow(p))
      if (!(w === 390 && scheme === 'light')) await snapEl(p, `signedout-${scheme}-${w}`)
      await typeInto(p, '.account input[type=email]', 'new2@example.com')
      await click(p, 'Send code')
      await p.waitForSelector('.account input.acct-code')
      check(`no horizontal overflow, code step (${w}px, ${scheme})`, await noOverflow(p))
      await snapEl(p, `code-${scheme}-${w}`)
      await p.type('.acct-code', GOOD)
      await waitFor(p, () => /13 or older/.test(document.querySelector('section.account').innerText))
      check(`no horizontal overflow, age step (${w}px, ${scheme})`, await noOverflow(p))
      await p.click('.account .acct-check input')
      await click(p, 'Continue')
      await p.waitForSelector('.account input.acct-code')
      await p.type('.acct-code', GOOD)
      await waitFor(p, () => /Signed in as/.test(document.querySelector('section.account').innerText))
      check(`no horizontal overflow, signed in (${w}px, ${scheme})`, await noOverflow(p))
      await snapEl(p, `signedin-${scheme}-${w}`)
      await click(p, 'Delete my account')
      check(`no horizontal overflow, delete step (${w}px, ${scheme})`, await noOverflow(p))
      if (w === 320) await snapEl(p, `delete-${scheme}-${w}`)
      await p.close()
      await lctx.close()
    }
  }

  // Chrome logs every 4xx response as a console error; the expected 400/401 answers of the fake server are not app errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 40[014]/.test(errors[i])) errors.splice(i, 1)
  }
  await ctx.close()
}
