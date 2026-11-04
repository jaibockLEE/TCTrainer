// Optional accounts UI (Settings > Account) against a FAKE server: puppeteer request interception answers /api/*,
// so no Worker or email is needed. Covers sign-in (new + existing), wrong code, the age step, resend countdown, sign out,
// device list, account deletion, the expired-session banner, accounts-off hiding the section, 320px layout, screenshots.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, openSettings, wait } from './harness.mjs'

const TAG = 'AC'
const GOOD = '123456'
const KNOWN = 'known@example.com' // already has an account; every other address is new and needs the age tick

/** One fake backend per page. `s` is its mutable state (read it in checks). */
/**
 * One account's lessons page shared by several fake backends (devices): the last-writer-wins merge of the lesson ticks,
 * written out again here because the real one is TypeScript. A per-entry register {on, at}; a tie keeps the tick.
 */
export function newAccountStore() {
  return { seq: 0, rev: 0, lessons: null }
}
function mergeSel(a = {}, b = {}) {
  const out = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k], y = b[k]
    out[k] = !x ? y : !y ? x : x.at !== y.at ? (x.at > y.at ? x : y) : x.on ? x : y
  }
  return out
}

export function installFake(page, { accounts = true, store = null } = {}) {
  const s = {
    accounts, signedIn: false, meStatus: 200, ageOk: new Set(), verifyFail: null, ageStrict: false, calls: [], email: '', deleted: false,
    userId: 'u1', syncStatus: 200, pushes: [],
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
      if (s.verifyFail === 'network') return req.abort('failed')
      if (s.verifyFail === 503) return reply(req, 503, { error: 'unavailable' })
      if (body.code !== GOOD) return reply(req, 400, { error: 'bad_code', message: "That code didn't work or has expired." })
      if (body.email !== KNOWN && body.confirm13 !== true && (s.ageStrict || !s.ageOk.has(body.email))) return reply(req, 400, { error: 'age_required' })
      s.signedIn = true; s.email = body.email; s.meStatus = 200
      return reply(req, 200, { ok: true, user: { id: s.userId, email: body.email }, isNew: body.email !== KNOWN })
    }
    if (p === '/api/auth/logout' || p === '/api/auth/logout-all') { s.signedIn = false; return reply(req, 200, { ok: true }) }
    if (p === '/api/account/me') {
      if (!s.signedIn || s.meStatus === 401) return reply(req, 401, { error: 'unauthorized' })
      return reply(req, 200, { id: s.userId, email: s.email[0] + '***@' + s.email.split('@')[1], createdAt: Date.now(), devices: s.devices })
    }
    // Minimal sync server: an empty account that accepts every push as-is (no merge data echoed back).
    if (p === '/api/sync/pull') {
      if (!s.signedIn || s.syncStatus === 401) return reply(req, 401, { error: 'unauthorized' })
      const since = Number(url.searchParams.get('since') ?? 0)
      const pages = store?.lessons && store.seq > since ? [{ kind: 'lessons', page: 0, rev: store.rev, seq: store.seq, data: store.lessons }] : []
      return reply(req, 200, { pages, seq: store?.seq ?? 0, more: false, epoch: 1 })
    }
    if (p === '/api/sync/push') {
      if (!s.signedIn || s.syncStatus === 401) return reply(req, 401, { error: 'unauthorized' })
      s.pushes.push(body)
      if (store) {
        const lp = (body.pages ?? []).find((x) => x.kind === 'lessons')
        if (lp) {
          const before = JSON.stringify(store.lessons?.prefs ?? null)
          const merged = { schema: lp.data.schema, lessons: lp.data.lessons ?? {}, prefs: { sel: mergeSel(store.lessons?.prefs?.sel, lp.data.prefs?.sel) } }
          store.lessons = merged
          if (JSON.stringify(merged.prefs) !== before) { store.seq++; store.rev++ }
        }
        return reply(req, 200, { pages: (body.pages ?? []).map((x) => ({ kind: x.kind, page: x.page, status: 'ok', rev: store.rev, ...(x.kind === 'lessons' ? { data: store.lessons } : {}) })), seq: store.seq, epoch: 1 })
      }
      return reply(req, 200, { pages: (body.pages ?? []).map((x) => ({ kind: x.kind, page: x.page, status: 'ok', rev: 1 })), seq: s.pushes.length, epoch: 1 })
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

// 'Settings' means the Account page here (every check in this suite is about it).
const tab = (page, label) => (label === 'Settings' ? openSettings(page, 'Account') : page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label))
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
  // These tests are about Settings, not the first-launch screen (see landing.mjs).
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
  const s = installFake(page, fake)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  if (fake && fake.accounts === false) await openSettings(page); else await tab(page, 'Settings')
  await page.waitForSelector('.settings', { timeout: 8000 })
  return s
}

async function signInAs(page, email) {
  await typeInto(page, '.account input[type=email]', email)
  await page.click('.account .acct-check input')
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
    await openSettings(page)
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

  // the 13+ confirmation is part of the email form: not ticked => a calm inline error and no request at all
  const NEW = 'newbie@example.com'
  await typeInto(page, '.account input[type=email]', NEW)
  check('email form has a labelled "I am 13 or older" checkbox, unticked', await page.$eval('.account .acct-check input', (i) => i.type === 'checkbox' && !i.checked && i.labels?.length === 1 && /I am 13 or older/.test(i.labels[0].textContent)))
  await click(page, 'Send code')
  await wait(300)
  check('not ticked: inline error, no request sent', /tick the box to confirm you are 13 or older/.test((await accountText(page)) ?? '') && !fake.calls.some((c) => c.path === '/api/auth/start'))
  await page.click('.account .acct-check input')
  await click(page, 'Send code')
  await page.waitForSelector('.account input.acct-code', { timeout: 5000 }).catch(async (e) => { console.log('DEBUG', await accountText(page), JSON.stringify(fake.calls.slice(-3))); throw e })
  const attrs = await page.$eval('.acct-code', (i) => ({ ac: i.autocomplete, im: i.inputMode, pat: i.pattern, ml: i.maxLength, focused: document.activeElement === i, labelled: i.labels?.length === 1 }))
  check('code field: one-time-code, numeric, pattern, maxlength 6, labelled and focused after sending', attrs.ac === 'one-time-code' && attrs.im === 'numeric' && attrs.pat === '[0-9]*' && attrs.ml === 6 && attrs.focused && attrs.labelled, JSON.stringify(attrs))
  const start = fake.calls.find((c) => c.path === '/api/auth/start')
  check('the FIRST start sent {email, confirm13:true} with the X-TCT header', start?.body.email === NEW && start.body.confirm13 === true && start.tct === '1', JSON.stringify(start))
  await snapEl(page, 'code-light-390')

  // resend countdown
  t = await accountText(page)
  const m = /Send a new code in (\d+)s/.exec(t ?? '')
  check('resend button shows a visible countdown from 30 and is disabled', !!m && Number(m[1]) <= 30 && Number(m[1]) >= 15 && await page.evaluate(() => [...document.querySelectorAll('.account button')].find((b) => /Send a new code/.test(b.textContent))?.disabled === true), t ?? '')
  await wait(2200)
  const m2 = /Send a new code in (\d+)s/.exec((await accountText(page)) ?? '')
  check('the countdown ticks down', !!m2 && Number(m2[1]) < Number(m[1]), `${m?.[1]} -> ${m2?.[1]}`)
  await page.evaluate(() => { const o = Date.now; Date.now = () => o() + 31_000 }) // jump the clock instead of waiting 30 s
  await waitFor(page, () => { const b = [...document.querySelectorAll('.account button')].find((x) => x.textContent.trim() === 'Send a new code'); return !!b && !b.disabled })
  check('after 30 s "Send a new code" is enabled', true)
  await click(page, 'Send a new code')
  await waitFor(page, () => /A new code is on its way/.test(document.querySelector('section.account').innerText))
  check('resend asks the server again and says so', fake.calls.filter((c) => c.path === '/api/auth/start').length === 2)
  await waitFor(page, () => /Send a new code in \d+s/.test(document.querySelector('section.account').innerText))
  check('the countdown restarts after a resend', true)

  // wrong code (auto-submits on the 6th digit)
  await page.type('.account input.acct-code', '000000')
  await waitFor(page, () => /isn't right/.test(document.querySelector('section.account').innerText))
  t = await accountText(page)
  check('wrong code: calm message, auto-submitted without pressing a button', /That code isn't right\./.test(t ?? '') && fake.calls.some((c) => c.path === '/api/auth/verify' && c.body.code === '000000'))
  check('wrong code: field cleared and refocused for the next try', await page.$eval('.acct-code', (i) => i.value === '' && document.activeElement === i))
  check('the message does not say whether an account exists', !/exist|no account|not registered|already/i.test(t ?? ''))
  const verify0 = fake.calls.find((c) => c.path === '/api/auth/verify')
  check('verify sends email, code, a valid deviceId and a label', verify0.body.email === NEW && /^[A-Za-z0-9_-]{8,64}$/.test(verify0.body.deviceId) && typeof verify0.body.label === 'string', JSON.stringify(verify0.body))

  // correct code for a NEW account: signed in with no age interstitial and no second email
  await page.type('.account input.acct-code', GOOD)
  await waitFor(page, () => /Signed in as/.test(document.querySelector('section.account').innerText))
  check('new account: no age step, signed in straight after the code', !(await page.$('.account .acct-check')))
  const starts = fake.calls.filter((c) => c.path === '/api/auth/start')
  check('new address -> tick -> code -> signed in: the only extra POST /api/auth/start is the explicit resend (2 total), none after the code', starts.length === 2 && starts.every((c) => c.body.confirm13 === true), JSON.stringify(starts))
  check('verify for a new account did not need confirm13 (the first start carried it)', fake.calls.filter((c) => c.path === '/api/auth/verify').every((c) => c.body.confirm13 === undefined))

  // ---- signed in view ------------------------------------------------------------------------------------
  t = await accountText(page)
  check('signed in: masked email shown, never the full address', /Signed in as n\*\*\*@example\.com/.test(t ?? '') && !/newbie/.test(t ?? ''), t ?? '')
  check('focus moves to the Account heading after sign-in', await page.evaluate(() => document.activeElement?.id === 'account-h'))
  await waitFor(page, () => /Synced/.test(document.querySelector('.acct-chip')?.innerText ?? ''))
  t = await accountText(page)
  check('sync status chip says Synced after sign-in, with a Sync now button', /Synced/.test(t ?? '') && /Sync now/.test(t ?? ''), t ?? '')
  check('device list: labels, "This device", last used, "Remove" for others', /Windows, Chrome This device/.test(t ?? '') && /iPhone, Safari/.test(t ?? '') && /3 days ago/.test(t ?? '') && /Sign out this device/.test(t ?? '') && /Remove/.test(t ?? ''), t ?? '')
  check('Sign out, Sign out of all devices, Export my data (a real download link), Delete my account', /Sign out of all devices/.test(t ?? '') && /Restoring a file later adds it to your account/.test(t ?? '') && /Delete my account/.test(t ?? '')
    && await page.$eval('.account a.acct-export', (a) => a.getAttribute('href') === '/api/account/export' && a.hasAttribute('download') && a.getBoundingClientRect().height >= 43.5))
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
  await waitFor(page, () => /isn't right/.test(document.querySelector('section.account').innerText))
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

  // ---- fallback + visible verify failures (never a second email) ---------------------------------------------------
  {
    const fctx = await env.browser.createBrowserContext()
    const p = await newPage(fctx, { tag: TAG })
    const f = await open(p)
    f.ageStrict = true // the server answers age_required for any new address unless verify carries confirm13
    await p.waitForSelector('section.account')
    await typeInto(p, '.account input[type=email]', 'fallback@example.com')
    await p.click('.account .acct-check input')
    await click(p, 'Send code')
    await p.waitForSelector('.account input.acct-code')
    f.verifyFail = 503
    await p.type('.account input.acct-code', GOOD)
    await waitFor(p, () => /isn't available right now/.test(document.querySelector('section.account').innerText))
    check('verify 503: calm "not available" message, still on the code screen with the digits kept', await p.$eval('.acct-code', (i, g) => i.value === g, GOOD) && !!(await p.$('.account input.acct-code')))
    f.verifyFail = 'network'
    await click(p, 'Sign in')
    await waitFor(p, () => /Couldn't reach the server/.test(document.querySelector('section.account').innerText))
    check('verify network error: calm connection message, code screen kept', !!(await p.$('.account input.acct-code')))
    f.verifyFail = null
    await click(p, 'Sign in')
    await waitFor(p, () => /confirm you are 13 or older/.test(document.querySelector('section.account').innerText))
    check('age_required fallback: tick shown on the CODE screen, code field still there', !!(await p.$('.account .acct-check input')) && !!(await p.$('.account input.acct-code')))
    await p.click('.account .acct-check input')
    await waitFor(p, () => /Signed in as/.test(document.querySelector('section.account').innerText))
    const fv = f.calls.filter((c) => c.path === '/api/auth/verify')
    check('fallback: the SAME code is verified again with confirm13:true', fv.at(-1).body.confirm13 === true && fv.at(-1).body.code === GOOD, JSON.stringify(fv.at(-1)?.body))
    check('fallback: exactly one /api/auth/start in the whole flow (no second email)', f.calls.filter((c) => c.path === '/api/auth/start').length === 1)
    await fctx.close()

    const wctx = await env.browser.createBrowserContext()
    const q = await newPage(wctx, { tag: TAG })
    await open(q)
    await q.waitForSelector('section.account')
    await typeInto(q, '.account input[type=email]', KNOWN)
    await q.click('.account .acct-check input')
    await click(q, 'Send code')
    await q.waitForSelector('.account input.acct-code')
    for (let i = 0; i < 5; i++) {
      await q.type('.account input.acct-code', i % 2 ? '111111' : '000000')
      await wait(600)
    }
    check('five wrong codes: calm "too many wrong codes, send a new code" message', /Too many wrong codes\. Send a new code/.test((await accountText(q)) ?? ''), (await accountText(q)) ?? '')
    await wctx.close()
  }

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
      check(`email form shows the 13+ checkbox (${w}px, ${scheme})`, !!(await p.$('.account .acct-check input')))
      await p.click('.account .acct-check input')
      await click(p, 'Send code')
      await p.waitForSelector('.account input.acct-code')
      check(`no horizontal overflow, code step (${w}px, ${scheme})`, await noOverflow(p))
      await snapEl(p, `code-${scheme}-${w}`)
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
    if (errors[i].startsWith(TAG) && /Failed to load resource: (the server responded with a status of (40[014]|503)|net::ERR_FAILED)|requestfailed: \S+\/api\/auth\/verify net::ERR_FAILED/.test(errors[i])) errors.splice(i, 1)
  }
  await ctx.close()
  await accountSync()
  await lessonSelectionSync()
}

// ---- sync wiring (sign-in starts the engine; conflicts; stop on sign-out; 401) ----------------------------------

const syncCalls = (fake) => fake.calls.filter((c) => c.path.startsWith('/api/sync/'))

/** Writes study rows (and optionally another account's sync bookkeeping) straight into IndexedDB, once the app made the DB. */
async function seedDevice(page, { otherUser = null } = {}) {
  await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await page.evaluate((otherUser) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const d = r.result
      const names = ['cards', 'reviews', 'days', 'syncState'].filter((n) => d.objectStoreNames.contains(n))
      const tx = d.transaction(names, 'readwrite')
      const t0 = Date.now()
      tx.objectStore('cards').put({ id: 'b1-1-1:recall', wordId: 'b1-1-1', skill: 'recall', introduced: '2026-10-01', due: new Date(t0 + 86400000), stability: 3, difficulty: 5, elapsed_days: 0, scheduled_days: 3, learning_steps: 0, reps: 2, lapses: 0, state: 2, last_review: new Date(t0 - 3600000) })
      tx.objectStore('reviews').add({ cardId: 'b1-1-1:recall', rating: 3, stateBefore: 2, reviewedAt: new Date(t0 - 3600000), durationMs: 1500 })
      tx.objectStore('days').put({ date: '2026-10-05', answers: { flashcards: 5 }, finished: [] })
      if (otherUser) tx.objectStore('syncState').put({ key: 'main', userId: otherUser, epoch: 1, cursor: 0, revs: {}, dirty: [], reviewsChunk: { deviceId: 'dev', nextN: 0, lastPushedReviewId: 0 } })
      tx.oncomplete = () => { d.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), otherUser)
}

const localCounts = (page) => page.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('tctrainer')
  r.onsuccess = () => {
    const d = r.result
    const tx = d.transaction(['cards', 'syncState'])
    const out = {}
    tx.objectStore('cards').count().onsuccess = (e) => { out.cards = e.target.result }
    tx.objectStore('syncState').get('main').onsuccess = (e) => { out.userId = e.target.result?.userId }
    tx.oncomplete = () => { d.close(); res(out) }
  }
}))

const signInRaw = async (page, email) => {
  await typeInto(page, '.account input[type=email]', email)
  await page.click('.account .acct-check input')
  await click(page, 'Send code')
  await page.waitForSelector('.account input.acct-code', { timeout: 5000 })
  await page.type('.account input.acct-code', GOOD)
  await waitFor(page, () => /Signed in as|already has progress/.test(document.querySelector('section.account')?.innerText ?? ''))
}
// Sign-in shows "Signed in as" first; the sync engine reports the other-account conflict a moment later and only then does the
// conflict screen replace it. So after signing in on a device that holds another account's progress, wait for the conflict
// screen itself (and its Combine button to be enabled), not for the sign-in text.
const signInToConflict = async (page, email) => {
  await signInRaw(page, email)
  try {
    await waitFor(page, () => [...document.querySelectorAll('.acct-conflict button')].some((b) => !b.disabled && b.textContent.trim() === "Combine this device's progress into this account"), undefined, 8000)
  } catch {
    throw new Error(`sync conflict screen never appeared (enabled Combine button). Account text: ${await accountText(page)}`)
  }
}
const chipSynced = (page) => waitFor(page, () => /Synced/.test(document.querySelector('.acct-chip')?.innerText ?? ''), undefined, 8000)

async function accountSync() {
  console.log('\n== Account: sync wiring ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- same device, never synced, has progress: first push carries it; sign-out stops everything ----------------
  {
    const page = await newPage(await env.browser.createBrowserContext(), { tag: TAG }) // own storage: no marker left by the block before
    const fake = await open(page)
    await seedDevice(page)
    await signInRaw(page, KNOWN)
    await chipSynced(page)
    const pull = syncCalls(fake).findIndex((c) => c.path === '/api/sync/pull')
    const push = syncCalls(fake).findIndex((c) => c.path === '/api/sync/push')
    check('sign-in starts the engine: a pull, then a push', pull >= 0 && push > pull, JSON.stringify(syncCalls(fake).map((c) => c.path)))
    const kinds = new Set(fake.pushes.flatMap((x) => x.pages.map((q) => q.kind)))
    check('the first pushes carry the local cards page and the day page', kinds.has('cards') && kinds.has('days'), JSON.stringify([...kinds]))
    check('sync requests carry X-TCT on POSTs and the same device id as sign-in', syncCalls(fake).filter((c) => c.m === 'POST').every((c) => c.tct === '1') && fake.pushes[0].deviceId === fake.calls.find((c) => c.path === '/api/auth/verify').body.deviceId)
    const t = await accountText(page)
    check('first merge note is shown once and can be dismissed', /reviews from this device/.test(t ?? ''))
    await click(page, 'Dismiss')
    await waitFor(page, () => !/reviews from this device/.test(document.querySelector('section.account').innerText))
    check('Export my data is a plain download link', await page.$eval('a.acct-export', (a) => a.getAttribute('href') === '/api/account/export' && a.hasAttribute('download')))
    await click(page, 'Sync now')
    await chipSynced(page)
    // sign out: no further sync traffic
    await click(page, 'Sign out')
    await waitFor(page, () => /Send code/.test(document.querySelector('section.account').innerText))
    const n = syncCalls(fake).length
    await wait(2500)
    check('after sign-out no more /api/sync requests are made', syncCalls(fake).length === n)
    await page.close()
  }

  // ---- 401 on sync: the sign-in-again banner ------------------------------------------------------------------
  {
    const page = await newPage(await env.browser.createBrowserContext(), { tag: TAG }) // own storage: no marker left by the block before
    const fake = await open(page)
    await signInRaw(page, KNOWN)
    await chipSynced(page)
    fake.syncStatus = 401
    await click(page, 'Sync now')
    await waitFor(page, () => /Sign in again to keep syncing/.test(document.querySelector('section.account')?.innerText ?? ''))
    check('a 401 from sync shows the "Sign in again" banner', true)
    const n = syncCalls(fake).length
    await wait(2000)
    check('and syncing stops', syncCalls(fake).length === n)
    fake.syncStatus = 200
    await click(page, 'Sign in again')
    await page.waitForSelector('.account input[type=email]')
    await signInRaw(page, KNOWN)
    await chipSynced(page)
    check('signing in again resumes syncing', true)
    await page.close()
  }

  // ---- progress from a different account on this device ------------------------------------------------------------
  {
    const page = await newPage(await env.browser.createBrowserContext(), { tag: TAG }) // own storage: no marker left by the block before
    const fake = await open(page)
    await seedDevice(page, { otherUser: 'someone-else' })
    await signInToConflict(page, KNOWN)
    const t = await accountText(page)
    check('other-account conflict: clear explanation and three choices', /This device already has progress from a different account\./.test(t ?? '') && /Combine this device's progress into this account/.test(t ?? '') && /Start fresh on this device/.test(t ?? '') && /Cancel/.test(t ?? ''), t ?? '')
    check('nothing syncs while the question is open', syncCalls(fake).length === 0)
    // start fresh needs a second confirmation that names what is erased
    await click(page, 'Start fresh on this device')
    const t2 = await accountText(page)
    check('start fresh: second step says this device\'s progress is erased, settings kept, other cloud untouched', /study progress stored on this device will be erased/.test(t2 ?? '') && /settings are kept/.test(t2 ?? '') && /not touched/.test(t2 ?? ''), t2 ?? '')
    check('nothing was erased by the first click', (await localCounts(page)).cards > 0)
    await click(page, 'Go back')
    await click(page, 'Cancel')
    await waitFor(page, () => /Send code/.test(document.querySelector('section.account').innerText))
    check('Cancel signs out, keeps local progress and syncs nothing', syncCalls(fake).length === 0 && (await localCounts(page)).cards > 0 && fake.signedIn === false)
    await signInToConflict(page, KNOWN)
    await click(page, 'Start fresh on this device')
    await click(page, 'Erase progress on this device')
    await chipSynced(page)
    const c = await localCounts(page)
    check('start fresh: local study rows erased, account adopted, sync runs', c.cards === 0 && c.userId === 'u1', JSON.stringify(c))
    await page.close()
  }
  {
    const page = await newPage(await env.browser.createBrowserContext(), { tag: TAG }) // own storage: no marker left by the block before
    const fake = await open(page)
    await seedDevice(page, { otherUser: 'someone-else' })
    await signInToConflict(page, KNOWN)
    await click(page, "Combine this device's progress into this account")
    await chipSynced(page)
    const c = await localCounts(page)
    check('combine: progress kept, account adopted, and uploaded', c.cards > 0 && c.userId === 'u1' && fake.pushes[0]?.pages.some((x) => x.kind === 'cards'), JSON.stringify(c))
    await page.close()
  }

  // ---- layout and screenshots of the conflict screen and the chip --------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p)
      await seedDevice(p, { otherUser: 'someone-else' })
      await signInToConflict(p, KNOWN)
      check(`no horizontal overflow, conflict screen (${w}px, ${scheme})`, await noOverflow(p))
      check(`conflict buttons are at least 44px tall (${w}px, ${scheme})`, await p.$$eval('.acct-conflict button', (bs) => bs.every((b) => b.getBoundingClientRect().height >= 43.5)))
      await snapEl(p, `conflict-${scheme}-${w}`)
      await click(p, 'Start fresh on this device')
      check(`no horizontal overflow, confirm-fresh step (${w}px, ${scheme})`, await noOverflow(p))
      await snapEl(p, `conflict-fresh-${scheme}-${w}`)
      await click(p, 'Go back')
      await click(p, "Combine this device's progress into this account")
      await chipSynced(p)
      check(`no horizontal overflow, signed in with sync chip and note (${w}px, ${scheme})`, await noOverflow(p))
      await snapEl(p, `syncchip-${scheme}-${w}`)
      await p.close()
      await lctx.close()
    }
  }

  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of (40[014]|503)/.test(errors[i])) errors.splice(i, 1)
  }
  await ctx.close()
}

// ---- the lesson selection follows the account: two devices (two browser contexts) share one fake account -----------------

const tickedOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings') || '{}').activeLessons ?? null)
const online = (page) => page.evaluate(() => window.dispatchEvent(new Event('online'))) // a forced sync pass

/** Ticks "Study Book B lesson L" on Home (opening the book if it is collapsed). */
async function tickOnHome(page, book, lesson) {
  await tab(page, 'Study')
  await page.waitForSelector('details.book', { timeout: 8000 })
  await page.evaluate((book, lesson) => {
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === `Book ${book}`)
    d.open = true
    d.querySelector(`input[aria-label="Study Book ${book} lesson ${lesson}"]`).click()
  }, book, lesson)
}

async function lessonSelectionSync() {
  console.log('\n== Account: the lesson selection syncs between two devices ==')
  const errors0 = errors.length
  const store = newAccountStore()
  const mk = async () => {
    const ctx = await env.browser.createBrowserContext()
    const page = await newPage(ctx, { tag: TAG })
    const fake = await open(page, { store })
    return { ctx, page, fake }
  }
  const A = await mk()
  const B = await mk()
  await signInRaw(A.page, KNOWN); await chipSynced(A.page)
  await tickOnHome(A.page, 2, 3)
  await tab(A.page, 'Settings'); await A.page.waitForSelector('.settings')
  await online(A.page)
  for (let i = 0; i < 40 && !Object.keys(store.lessons?.prefs?.sel ?? {}).includes('2-3'); i++) await wait(150)
  const sel = () => Object.keys(store.lessons?.prefs?.sel ?? {}).sort()
  check('device A ticked 2-3: the account now holds that tick (and not the untouched default 1-1)', sel().includes('2-3') && !sel().includes('1-1'), JSON.stringify(store.lessons?.prefs))
  await signInRaw(B.page, KNOWN); await chipSynced(B.page)
  await waitFor(B.page, () => (JSON.parse(localStorage.getItem('tctrainer.settings') || '{}').activeLessons ?? []).includes('2-3'), undefined, 8000).catch(() => {})
  check('device B signs in and gets the tick', (await tickedOf(B.page))?.includes('2-3'), JSON.stringify(await tickedOf(B.page)))
  await tickOnHome(B.page, 3, 1)
  await tab(B.page, 'Settings'); await B.page.waitForSelector('.settings')
  await online(B.page)
  for (let i = 0; i < 40 && !sel().includes('3-1'); i++) await wait(150)
  await online(A.page)
  for (let i = 0; i < 40 && !(await tickedOf(A.page))?.includes('3-1'); i++) await wait(150)
  const a = (await tickedOf(A.page)) ?? [], b = (await tickedOf(B.page)) ?? []
  check('both devices ticking different lessons keep both ticks on both devices', ['2-3', '3-1'].every((k) => a.includes(k) && b.includes(k)), JSON.stringify({ a, b, account: sel() }))
  // B unticks 2-3 later; A follows.
  await tickOnHome(B.page, 2, 3)
  await tab(B.page, 'Settings'); await B.page.waitForSelector('.settings')
  await online(B.page)
  await wait(500)
  await online(A.page)
  for (let i = 0; i < 40 && (await tickedOf(A.page))?.includes('2-3'); i++) await wait(150)
  check('an untick on one device reaches the other', !(await tickedOf(A.page))?.includes('2-3') && (await tickedOf(A.page))?.includes('3-1'), JSON.stringify(await tickedOf(A.page)))
  // The synced Home list opens the books that hold ticks.
  // tickOnHome opens books by hand, which is saved as the learner's own choice (and rightly wins); this check is about the tick rule, so start from no saved state.
  await A.page.evaluate(() => localStorage.removeItem('tct.booksOpen'))
  await A.page.reload({ waitUntil: 'networkidle0' })
  await A.page.waitForSelector('details.book')
  const open_ = await A.page.evaluate(() => [...document.querySelectorAll('details.book')].map((d) => d.open))
  check('after a reload Home expands the ticked book (3) and not the others', open_[2] === true && open_[1] === false, JSON.stringify(open_))
  await A.ctx.close(); await B.ctx.close()
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of (40[014]|503)/.test(errors[i])) errors.splice(i, 1)
  }
}
