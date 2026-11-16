// Teacher access against the FAKE server from board.mjs (puppeteer request interception, no Worker):
//   - the Friends "Are you a teacher?" card for a signed-in learner: not asked / request sent / declined / approved (-> "Your groups"),
//     below all existing content, the learner view untouched, hidden for admins and when the server cannot answer;
//   - the signed-out "For teachers" page: reachable from the intro's choice screen, Help and (signed in) the Friends card; sign in on it;
//   - the owner's "Teacher requests" list inside Admins: Approve / Decline update the list and are announced; empty state; 404 handled;
//   - layout at 320 and 390, light and dark: no sideways scroll, 44px targets, heading order, AA contrast.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, openSettings, wait } from './harness.mjs'
import { headingOutline, scanContrast, smallTargets } from './a11y.mjs'
import { checkFits } from './overflow.mjs'
import { FAKE_NAMES, englishLeft, installFake, zhInterface } from './board.mjs'
import { installFake as installAccountFake } from './account.mjs'

const TAG = 'TEACH'
const NEW_TEXT = 'Are you a teacher?'
const SEEDED = [
  { id: 'u-amy', email: 'amy.chen@school.example', nickname: 'Quick Panda', note: 'I teach Year 5 Mandarin at St Mary School.', created: Date.UTC(2026, 10, 2, 9) },
  { id: 'u-bob', email: 'bob.li@college.example', nickname: 'Calm Otter', note: '', created: Date.UTC(2026, 10, 3, 9) },
]

const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const click = async (page, label, sel = 'button') => {
  const ok = await page.evaluate((label, sel) => {
    const b = [...document.querySelectorAll(sel)].find((e) => (e.textContent.trim() === label || e.getAttribute('aria-label') === label) && !e.disabled && e.offsetParent)
    if (!b) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  }, label, sel)
  if (!ok) throw new Error(`no enabled "${label}" button in ${sel}`)
}
/** Scrolls the control to the middle of the screen (clear of the fixed tab bar), then taps it. */
const tap = async (page, sel) => { await page.$eval(sel, (e) => e.scrollIntoView({ block: 'center' })); await page.click(sel) }
const waitFor = (page, fn, arg, t = 6000) => page.waitForFunction(fn, { timeout: t }, arg)
const waitText = (page, re, sel) => waitFor(page, (a) => new RegExp(a.src).test(document.querySelector(a.sel)?.innerText ?? ''), { src: re.source, sel })
const textOf = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => null)
const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `teacher-${name}.png`), fullPage: true })
const friendsTab = (page) => waitFor(page, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
const focusIs = async (page, sel) => { await wait(120); return page.evaluate((sel) => document.activeElement === document.querySelector(sel), sel) }

async function open(page, opts, { intro = false, zh = false } = {}) {
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  // These tests are about teacher access, not the first-launch screen (see intro.mjs).
  if (!intro) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
  if (zh) await zhInterface(page)
  const s = installFake(page, opts)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  return s
}
/** Brings the page "back to the foreground" (the card looks again while a request is open). */
const comeBack = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const calls = (f, m, path) => f.calls.filter((c) => c.m === m && c.path === path)

/** Quality checks for whatever is on screen. */
async function quality(page, label, scope = 'body') {
  const ho = await page.evaluate(headingOutline)
  check(`${label}: one h1 and no skipped heading levels`, ho.h1 === 1 && ho.jumps.length === 0, JSON.stringify(ho))
  await checkFits(check, `${label}: no sideways scroll`, page)
  const small = await page.evaluate(smallTargets, 44, scope)
  check(`${label}: every control is at least 44px`, small.length === 0, small.slice(0, 6).join(' | '))
  const c = await page.evaluate(scanContrast)
  check(`${label}: all ${c.scanned} text colours pass AA contrast`, c.bad.length === 0, JSON.stringify(c.bad.slice(0, 6)))
}

export async function teacher() {
  console.log('\n== Teacher access: Friends request card, For teachers page, owner request list, layout ==')
  const errors0 = errors.length
  const ctx = await env.browser.createBrowserContext()
  let t

  // ---- the learner's Friends card: every state ------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user' })
    await friendsTab(p)
    await tab(p, 'Friends')
    await p.waitForSelector('section.ta-card', { timeout: 6000 })
    t = await textOf(p, 'section.lb')
    check('learner: Friends still opens on "Find your group" with "Join with a code" (the learner view is unchanged)', /Find your group/.test(t ?? '') && /Join with a code/.test(t ?? '') && !!(await p.$('.lb-code')))
    check('learner: the teacher card is the last thing in Friends, after the join form', await p.evaluate(() => {
      const lb = document.querySelector('section.lb'); const card = lb.querySelector('.ta-card'); const join = lb.querySelector('.lb-code')
      return lb.lastElementChild === card && !!(join.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
    }))
    t = await textOf(p, '.ta-card')
    check('not asked yet: heading, the owner sentence, the masked address and an "Ask for teacher access" button', /Are you a teacher\?/.test(t ?? '') && /Class tools are switched on by the TC Trainer owner, for your email address/.test(t ?? '') && /Signed in as a\*\*\*@example\.com/.test(t ?? '') && /Ask for teacher access/.test(t ?? ''), t ?? '')
    check('not asked yet: a link to "How teacher access works"', /How teacher access works/.test(t ?? ''))
    check('the card has a polite status region (empty) and a real h2', await p.$eval('.ta-card .ta-status', (e) => e.getAttribute('role') === 'status' && e.getAttribute('aria-live') === 'polite') && (await p.$eval('.ta-card h2', (e) => e.textContent)) === NEW_TEXT)
    check('the request status was read with GET (no write yet)', calls(f, 'GET', '/api/teacher/request').length >= 1 && calls(f, 'POST', '/api/teacher/request').length === 0)
    await snap(p, 'card-none-light-390')

    await click(p, 'Ask for teacher access', '.ta-card button')
    await p.waitForSelector('.ta-card textarea')
    check('Ask opens a note field with focus, a limit of 300 and a live character count', await focusIs(p, '.ta-card textarea') && (await p.$eval('.ta-card textarea', (e) => e.maxLength)) === 300 && /0 of 300 characters/.test((await textOf(p, '.ta-card')) ?? ''))
    await click(p, 'Cancel', '.ta-card button')
    check('Cancel closes the form and returns focus to the Ask button', !(await p.$('.ta-card textarea')) && (await p.evaluate(() => document.activeElement?.textContent)) === 'Ask for teacher access')
    await click(p, 'Ask for teacher access', '.ta-card button')
    await p.waitForSelector('.ta-card textarea')
    await p.type('.ta-card textarea', 'I teach Class 3B')
    check('typing updates the count', /16 of 300 characters/.test((await textOf(p, '.ta-card')) ?? ''))
    await click(p, 'Send request', '.ta-card button')
    await p.waitForSelector('.ta-card[data-state="pending"]', { timeout: 6000 })
    const post = calls(f, 'POST', '/api/teacher/request')[0]
    check('Send posts the note with the X-TCT header', post?.tct === '1' && post.body.note === 'I teach Class 3B', JSON.stringify(post))
    t = await textOf(p, '.ta-card')
    check('request sent: calm pending message, the note shown back, no Ask button', /Your request was sent\. The owner will look at it soon/.test(t ?? '') && /I teach Class 3B/.test(t ?? '') && !/Ask for teacher access/.test(t ?? ''), t ?? '')
    check('request sent: announced in the polite status region and focus is there', /Your request was sent\./.test((await textOf(p, '.ta-status')) ?? '') && await focusIs(p, '.ta-card .ta-status'))
    check('the owner now has this request waiting', f.requests.length === 1 && f.requests[0].note === 'I teach Class 3B')
    await snap(p, 'card-pending-light-390')
    await quality(p, 'request sent (390 light)', 'section.lb')

    await p.reload({ waitUntil: 'networkidle0' })
    await friendsTab(p); await tab(p, 'Friends')
    await p.waitForSelector('.ta-card[data-state="pending"]', { timeout: 6000 })
    check('a reload still shows the pending request (the server remembers it)', true)

    // the owner declines
    f.decideMe('declined')
    await click(p, 'Check again', '.ta-card button')
    await waitFor(p, () => document.querySelector('.ta-card')?.dataset.state === 'declined')
    t = await textOf(p, '.ta-card')
    check('declined: a calm message and "Ask again", never an error style', /has not switched on class tools for this account/.test(t ?? '') && /Ask again/.test(t ?? '') && !(await p.$('.ta-card .ta-error')), t ?? '')
    check('declined: Check again announced "The request was not approved." politely', /The request was not approved\./.test((await textOf(p, '.ta-status')) ?? ''))
    await snap(p, 'card-declined-light-390')
    // asking again, while the server says "too many today"
    f.requestRate = true
    await click(p, 'Ask again', '.ta-card button')
    await p.waitForSelector('.ta-card textarea')
    await click(p, 'Send request', '.ta-card button')
    await p.waitForSelector('.ta-card .ta-error', { timeout: 6000 })
    check('rate limited: a calm "try again tomorrow" message in an alert, the form stays open', /try again tomorrow/i.test((await textOf(p, '.ta-card .ta-error')) ?? '') && (await p.$eval('.ta-card .ta-error', (e) => e.getAttribute('role'))) === 'alert' && !!(await p.$('.ta-card textarea')))
    f.requestRate = false
    await click(p, 'Send request', '.ta-card button')
    await p.waitForSelector('.ta-card[data-state="pending"]', { timeout: 6000 })
    check('asking again after a decline works (a new pending request, no note needed)', calls(f, 'POST', '/api/teacher/request').length === 3 && f.requests.length === 1)

    // the owner approves: coming back to the app switches Friends to the admin view (Find your group + Create a group + an Admin tools row)
    f.decideMe('approved')
    await comeBack(p)
    await waitFor(p, () => /Find your group/.test(document.querySelector('#lb-step-h')?.textContent ?? ''), null, 8000)
    await p.waitForSelector('[data-admin-row=admin-tools]', { timeout: 6000 })
    check('approved: after the refresh Friends switches to the admin view (Create a group, an Admin tools row) and the card is gone', !(await p.$('.ta-card')) && /Create a group/.test((await textOf(p, 'section.lb')) ?? '') && !!(await p.$('[data-admin-row=admin-tools]')))
    check('approved: the Friends data was refreshed from the server', calls(f, 'GET', '/api/board/me').length >= 2)
    await p.close()
  }

  // ---- approved but not yet refreshed: the card says so and offers the button ------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', request: 'approved' })
    await friendsTab(p); await tab(p, 'Friends')
    // The server says approved while /board/me still says user (a race): the card shows the state and the manual button.
    await p.waitForSelector('.ta-card', { timeout: 6000 })
    t = await textOf(p, '.ta-card')
    check('approved (not yet refreshed): "Teacher access is on" and a "Show my group tools" button', /Teacher access is on/.test(t ?? '') && /Show my group tools/.test(t ?? ''), t ?? '')
    f.role = 'admin'
    await click(p, 'Show my group tools', '.ta-card button')
    await waitFor(p, () => /Find your group/.test(document.querySelector('#lb-step-h')?.textContent ?? ''), null, 8000)
    // The heading can paint a frame before the card goes and the admin row appears (seen on CI): wait for the whole state.
    await waitFor(p, () => !document.querySelector('.ta-card') && !!document.querySelector('[data-admin-row=admin-tools]'), null, 8000).catch(() => {})
    check('"Show my group tools" opens the admin view', !(await p.$('.ta-card')) && !!(await p.$('[data-admin-row=admin-tools]')))
    await p.close()
  }

  // ---- no card for admins, none when the server cannot answer, none on other tabs -------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin' })
    await friendsTab(p); await tab(p, 'Friends')
    await waitFor(p, () => /Find your group/.test(document.querySelector('#lb-step-h')?.textContent ?? ''))
    await wait(400)
    check('admin: no teacher card and no request lookup at all', !(await p.$('.ta-card')) && calls(f, 'GET', '/api/teacher/request').length === 0)
    await p.close()
  }
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user' })
    f.teacherDown = true
    await friendsTab(p); await tab(p, 'Friends')
    await waitText(p, /Find your group/, 'section.lb')
    await wait(500)
    check('server cannot answer (migration missing): the learner view is undisturbed and the card stays hidden', !(await p.$('.ta-card')) && /Join with a code/.test((await textOf(p, 'section.lb')) ?? ''))
    await p.close()
  }

  // ---- the "For teachers" page: from Help, signed out, sign in on it ------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', signedIn: false })
    await p.waitForSelector('nav.tabs')
    check('signed out: no Friends tab and no teacher card anywhere', !(await p.$('.ta-card')) && (await p.$$eval('nav.tabs button', (bs) => bs.map((b) => b.textContent))).join('|') === 'Study|Progress|Tools|Settings')
    await click(p, 'Help', 'button.help-link')
    await p.waitForSelector('section.help')
    check('Help has a "Teaching a class? How to create a group" button', await p.evaluate(() => [...document.querySelectorAll('section.help button')].some((b) => b.textContent === 'Teaching a class? How to create a group')))
    await click(p, 'Teaching a class? How to create a group', 'section.help button')
    await p.waitForSelector('section.teachers')
    check('For teachers: the h2 has focus', await focusIs(p, '#teachers-h'))
    t = await textOf(p, 'section.teachers')
    check('For teachers: lead, what you can do (3 things), three steps in order, privacy promise', /^‹ Back For teachers Run a class group: see who practised this week and choose the lessons you want everyone to do\./.test(t ?? '') && /Create a class group\./.test(t ?? '') && /Share an invite link\. Students join with one tap\./.test(t ?? '') && /Choose this week's lessons for the group\./.test(t ?? '') && /1 Sign in.*2 Ask for teacher access.*3 Create a group and share the link/.test(t ?? '') && /Students see only a nickname, emoji and weekly points\. Never their email\./.test(t ?? ''), t ?? '')
    check('For teachers: the steps are an ordered list of 3', (await p.$$eval('section.teachers ol.teachers-steps > li', (l) => l.length)) === 3)
    check('For teachers (signed out): NO direct Teacher guide PDF link anywhere on the page (teacher guides are for teachers; UI-level only)', !(await p.$('section.teachers a[href*="teacher-guide"]')) && !/Teacher guide/.test(t ?? ''))
    check('For teachers (signed out): offers the guide on how to ask for teacher access instead', await p.evaluate(() => [...document.querySelectorAll('section.teachers button')].some((b) => b.textContent === 'Video guide: how to ask for teacher access')))
    check('For teachers: a "Sign in as a teacher" button and a Help and guides button', await p.evaluate(() => { const b = [...document.querySelectorAll('section.teachers button')].map((x) => x.textContent); return b.includes('Sign in as a teacher') && b.includes('Help and guides') }))
    await snap(p, 'page-light-390')
    await quality(p, 'For teachers (390 light)', 'section.teachers')
    await click(p, 'Video guide: how to ask for teacher access', 'section.teachers button')
    await p.waitForSelector('section.help-guide-page', { timeout: 6000 })
    check('the request-access button opens that guide in the Help guide page', (await p.$eval('.help-guide-page h2', (e) => e.textContent)) === 'How to ask for teacher access')
    await p.goBack()
    await p.waitForSelector('section.help .help-list', { timeout: 6000 })
    await click(p, '‹ Back', 'section.help button')
    await p.waitForSelector('section.teachers', { timeout: 6000 })
    check('Back from that guide returns to the Help list, and Back again to the For teachers page', !(await p.$('section.help')))

    await click(p, 'Sign in as a teacher', 'section.teachers button')
    await p.waitForSelector('section.teachers input[type=email]', { timeout: 5000 })
    check('Sign in opens the normal sign-in form on the page, focus on its heading', await focusIs(p, 'section.teachers h3[tabindex]'))
    await p.type('section.teachers input[type=email]', 'teacher@school.example')
    await tap(p, 'section.teachers .acct-check input')
    await tap(p, 'section.teachers button[type=submit]')
    await p.waitForSelector('section.teachers input.acct-code', { timeout: 5000 })
    await p.type('section.teachers input.acct-code', '123456')
    await waitText(p, /You are signed in\. The next step is on the Friends tab\./, 'section.teachers')
    check('after signing in the page says the next step is on Friends and offers "Go to Friends"', await p.evaluate(() => [...document.querySelectorAll('section.teachers button')].some((b) => b.textContent === 'Go to Friends')) && !(await p.$('section.teachers input[type=email]')))
    await click(p, 'Go to Friends', 'section.teachers button')
    await p.waitForSelector('section.lb', { timeout: 6000 })
    await p.waitForSelector('section.ta-card', { timeout: 6000 })
    check('Go to Friends shows the Friends tab with the request card', /Are you a teacher\?/.test((await textOf(p, 'section.lb')) ?? ''))
    await click(p, 'How teacher access works', '.ta-card button')
    await p.waitForSelector('section.help-guide-page', { timeout: 6000 })
    check('the card link opens the guide How to ask for teacher access (the Help guide page)', (await p.$eval('.help-guide-page h2', (e) => e.textContent)) === 'How to ask for teacher access')
    await click(p, '‹ Back to Help', 'section.help-guide-page button')
    await p.waitForSelector('section.help .help-list', { timeout: 6000 })
    await click(p, '‹ Back', 'section.help button')
    await p.waitForSelector('section.lb', { timeout: 6000 })
    check('Back to Help, then Back returns to Friends where it was opened', !(await p.$('section.help')))
    await p.close()
  }

  // ---- a teacher (admin) sees the Teacher guide link on the For teachers page ----
  {
    const p = await newPage(ctx, { tag: TAG })
    await open(p, { role: 'admin' })
    await p.waitForSelector('nav.tabs')
    await click(p, 'Help', 'button.help-link')
    await p.waitForSelector('section.help')
    await click(p, 'Teaching a class? How to create a group', 'section.help button')
    await p.waitForSelector('section.teachers')
    await waitText(p, /You already have teacher access/, 'section.teachers')
    const pdf = await p.$eval('section.teachers a.help-pdf', (a) => ({ href: a.getAttribute('href'), dl: a.hasAttribute('download'), text: a.textContent }))
    check('For teachers (teacher signed in): links to the Teacher guide PDF', pdf.href === '/help/pdf/teacher-guide.pdf' && pdf.dl && pdf.text === 'Teacher guide (PDF)', JSON.stringify(pdf))
    check('For teachers (teacher signed in): no request-access button', !(await p.evaluate(() => [...document.querySelectorAll('section.teachers button')].some((b) => /how to ask for teacher access/.test(b.textContent)))))
    await p.close()
  }

  // ---- the intro's choice screen ---------------------------------------------------------------------------------------------------
  {
    const ictx = await env.browser.createBrowserContext() // a brand-new visitor: nothing remembered
    const p = await newPage(ictx, { tag: TAG, intro: true })
    await open(p, { signedIn: false }, { intro: true })
    await p.waitForSelector('main.landing[data-screen="step-1"]')
    await click(p, 'Skip', 'main.landing button')
    await p.waitForSelector('main.landing[data-screen="choice"]')
    const link = await p.evaluate(() => { const b = [...document.querySelectorAll('main.landing button')].find((x) => /Teaching a class/.test(x.textContent)); return b ? { text: b.textContent.trim(), h: b.getBoundingClientRect().height } : null })
    check('intro choice screen: a small "Teaching a class? Find out how to create a group" link, 44px tall', link?.text === 'Teaching a class? Find out how to create a group' && link.h >= 43.5, JSON.stringify(link))
    check('intro choice screen: the main buttons are still Continue without an account / Sign in with email', await p.evaluate(() => { const b = [...document.querySelectorAll('main.landing .ob-big')].map((x) => x.textContent); return b.join('|') === 'Continue without an account|Sign in with email' }))
    await checkFits(check, 'intro choice screen (390): no sideways scroll with the new link', p)
    await click(p, 'Teaching a class? Find out how to create a group', 'main.landing button')
    await p.waitForSelector('section.teachers', { timeout: 6000 })
    check('the link opens the For teachers page inside the app and remembers the choice (the intro is done)', !(await p.$('main.landing')) && (await p.evaluate(() => localStorage.getItem('tctrainer.landing'))) === 'skipped' && !!(await p.$('nav.tabs')))
    await click(p, '‹ Back', 'section.teachers button')
    await p.waitForSelector('section.teachers', { hidden: true, timeout: 6000 })
    check('Back from the page lands on the Study screen', !(await p.$('section.teachers')))
    await p.close(); await ictx.close()
  }
  {
    // accounts off: there is nothing to sign in to, so the intro does not offer the link
    const ictx = await env.browser.createBrowserContext()
    const p = await newPage(ictx, { tag: TAG, intro: true })
    await p.setBypassServiceWorker(true)
    await p.setRequestInterception(true)
    installAccountFake(p, { accounts: false })
    await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await p.waitForSelector('main.landing[data-screen="step-1"]')
    await click(p, 'Skip', 'main.landing button')
    await p.waitForSelector('main.landing[data-screen="choice"]')
    check('accounts off: the choice screen has no teacher link', !(await p.evaluate(() => [...document.querySelectorAll('main.landing button')].some((b) => /Teaching a class/.test(b.textContent)))))
    await p.close(); await ictx.close()
  }

  // ---- the owner's list ------------------------------------------------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'super', requests: SEEDED })
    await openSettings(p, 'Account')
    await p.waitForSelector('.acct-requests')
    await waitText(p, /2 requests waiting/, '.acct-requests')
    t = await textOf(p, '.acct-requests')
    check('owner: "Teacher requests (2 requests waiting)" with each nickname, full email, note and date', /Teacher requests \(2 requests waiting\)/.test(t ?? '') && /Quick Panda/.test(t ?? '') && /amy\.chen@school\.example/.test(t ?? '') && /I teach Year 5 Mandarin at St Mary School\./.test(t ?? '') && /Calm Otter/.test(t ?? '') && /bob\.li@college\.example/.test(t ?? '') && /No note\./.test(t ?? '') && /2026/.test(t ?? ''), t ?? '')
    check('owner: the list sits inside the Admins section and is a real list with a labelled region', await p.evaluate(() => { const r = document.querySelector('.acct-admins .acct-requests'); return !!r && r.getAttribute('aria-labelledby') === 'req-h' && r.querySelectorAll('li').length === 2 }))
    check('owner: each row has Approve and Decline with the person in their accessible name', JSON.stringify(await p.$$eval('.acct-requests button', (bs) => bs.map((b) => b.getAttribute('aria-label')))) === JSON.stringify(['Approve, Quick Panda, amy.chen@school.example', 'Decline, Quick Panda, amy.chen@school.example', 'Approve, Calm Otter, bob.li@college.example', 'Decline, Calm Otter, bob.li@college.example']))
    check('owner: a live (polite) status region exists for outcomes', await p.$eval('.acct-requests [role=status]', (e) => e.getAttribute('aria-live') === 'polite'))
    await snap(p, 'owner-light-390')
    await quality(p, 'owner requests (390 light)', '.acct-admins')

    await click(p, 'Approve, Quick Panda, amy.chen@school.example', '.acct-requests button')
    await waitText(p, /1 request waiting/, '.acct-requests')
    const ap = calls(f, 'POST', '/api/admin/teacher-requests/u-amy/approve')[0]
    t = await textOf(p, '.acct-requests')
    check('Approve posts to the right id with X-TCT, the row goes, the count drops to 1 and the outcome is announced', ap?.tct === '1' && !/amy\.chen/.test(t ?? '') && /Quick Panda is now an admin\./.test((await textOf(p, '.acct-requests [role=status]')) ?? ''), t ?? '')
    check('Approve: the Admins list below now includes the new admin', /amy\.chen@school\.example/.test((await textOf(p, '.acct-admins ul.acct-devices')) ?? ''))
    check('Approve: focus moves to the Teacher requests heading (the row it was on is gone)', await focusIs(p, '#req-h'))

    // a request that was handled elsewhere in the meantime: calm message, list reloaded
    f.requests = []
    await click(p, 'Decline, Calm Otter, bob.li@college.example', '.acct-requests button')
    await waitText(p, /No one is waiting/, '.acct-requests')
    check('a request that no longer exists (404): a calm "already handled" message and the list reloads to the empty state', /already handled/.test((await textOf(p, '.acct-requests')) ?? '') && /No requests waiting/.test((await textOf(p, '.acct-requests h4')) ?? ''))
    await snap(p, 'owner-empty-light-390')

    f.requests.push({ id: 'u-cy', email: 'cy.wu@school.example', nickname: 'Brave Tiger', note: 'Evening class', created: Date.UTC(2026, 10, 4, 9) })
    await p.reload({ waitUntil: 'networkidle0' })
    await openSettings(p, 'Account')
    await waitText(p, /1 request waiting/, '.acct-requests')
    await click(p, 'Decline, Brave Tiger, cy.wu@school.example', '.acct-requests button')
    await waitText(p, /No one is waiting\. New requests show up here\./, '.acct-requests')
    check('Decline posts, the empty state shows and the outcome is announced; nobody was made an admin', calls(f, 'POST', '/api/admin/teacher-requests/u-cy/decline')[0]?.tct === '1' && /Declined the request from Brave Tiger\./.test((await textOf(p, '.acct-requests [role=status]')) ?? '') && !f.admins.some((a) => a.email === 'cy.wu@school.example'))
    await p.close()
  }
  {
    // only the owner: an admin and a learner never ask for the list
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', requests: SEEDED })
    await openSettings(p, 'Account')
    await p.waitForSelector('section.account')
    await wait(400)
    check('admin (not owner): no Teacher requests and the list is never requested', !(await p.$('.acct-requests')) && calls(f, 'GET', '/api/admin/teacher-requests').length === 0)
    await p.close()
  }

  // ---- layout: 320 and 390, light and dark ---------------------------------------------------------------------------------------------
  for (const [w, scheme] of [[320, 'light'], [320, 'dark'], [390, 'dark']]) {
    const label = `${w} ${scheme}`
    {
      const p = await newPage(ctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'user' })
      await friendsTab(p); await tab(p, 'Friends')
      await p.waitForSelector('.ta-card')
      await quality(p, `card, not asked (${label})`, 'section.lb')
      await click(p, 'Ask for teacher access', '.ta-card button')
      await p.waitForSelector('.ta-card textarea')
      await quality(p, `card, note form (${label})`, 'section.lb')
      await snap(p, `card-form-${scheme}-${w}`)
      await p.type('.ta-card textarea', 'I teach Class 3B at a very long school name that wraps onto several lines on a narrow phone')
      await click(p, 'Send request', '.ta-card button')
      await p.waitForSelector('.ta-card[data-state="pending"]')
      await quality(p, `card, request sent (${label})`, 'section.lb')
      await snap(p, `card-pending-${scheme}-${w}`)
      await p.close()
    }
    {
      const p = await newPage(ctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'user', signedIn: false })
      await p.waitForSelector('nav.tabs')
      await click(p, 'Help', 'button.help-link')
      await p.waitForSelector('section.help')
      await click(p, 'Teaching a class? How to create a group', 'section.help button')
      await p.waitForSelector('section.teachers')
      await quality(p, `For teachers (${label})`, 'section.teachers')
      await snap(p, `page-${scheme}-${w}`)
      await click(p, 'Sign in as a teacher', 'section.teachers button')
      await p.waitForSelector('section.teachers input[type=email]')
      await quality(p, `For teachers, sign-in form (${label})`, 'section.teachers')
      await p.close()
    }
    {
      const p = await newPage(ctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'super', requests: SEEDED })
      await openSettings(p, 'Account')
      await waitText(p, /2 requests waiting/, '.acct-requests')
      await quality(p, `owner requests (${label})`, '.acct-admins')
      await snap(p, `owner-${scheme}-${w}`)
      await p.close()
    }
  }
  {
    const ictx = await env.browser.createBrowserContext()
    const p = await newPage(ictx, { tag: TAG, width: 320, scheme: 'light', intro: true })
    await open(p, { signedIn: false }, { intro: true })
    await p.waitForSelector('main.landing[data-screen="step-1"]')
    await click(p, 'Skip', 'main.landing button')
    await p.waitForSelector('main.landing[data-screen="choice"]')
    await checkFits(check, 'intro choice screen (320): no sideways scroll with the teacher link', p)
    const small = await p.evaluate(smallTargets, 44, 'main.landing')
    check('intro choice screen (320): every control is at least 44px', small.length === 0, small.join(' | '))
    await p.close(); await ictx.close()
  }

  // ---- the Chinese interface (繁體中文) at 320px: the card in each state, For teachers, the owner's list ------------------------------
  {
    const names = [...FAKE_NAMES, ...SEEDED.map((r) => r.note).filter(Boolean)]
    const left = (p, sel) => p.evaluate(englishLeft, { sel, names })
    const zh = async (p, label, sel) => {
      const words = await left(p, sel)
      check(`中文 ${label}: no English interface text left`, words.length === 0, words.join(', '))
      await checkFits(check, `中文 ${label} (320px): no sideways scroll`, p)
    }
    const zctx = await env.browser.createBrowserContext()
    const p = await newPage(zctx, { tag: TAG, width: 320 })
    await open(p, { role: 'user' }, { zh: true })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === '朋友'))
    await tab(p, '朋友')
    await p.waitForSelector('section.ta-card', { timeout: 6000 })
    check('中文 card: 你是老師嗎？ and 申請老師權限', (await p.$eval('.ta-card h2', (e) => e.textContent)) === '你是老師嗎？' && (await p.$eval('.ta-card button.secondary', (e) => e.textContent)) === '申請老師權限')
    await zh(p, 'Friends for a learner (Find your group, the teacher card)', 'section.lb')
    await snap(p, 'zh-card-none-320')
    await tap(p, '.ta-card button.secondary')
    await p.waitForSelector('.ta-card textarea')
    check('中文 note form: the count reads "0 / 300 個字。"', /0 \/ 300 個字。/.test((await textOf(p, '#ta-note-help')) ?? ''))
    await zh(p, 'teacher card, note form', '.ta-card')
    await p.type('.ta-card textarea', 'I teach Class 3B')
    await tap(p, '.ta-card button[type=submit]')
    await p.waitForSelector('.ta-card[data-state="pending"]', { timeout: 6000 })
    await zh(p, 'teacher card, request sent', '.ta-card')
    await snap(p, 'zh-card-pending-320')
    await p.close()

    const q = await newPage(zctx, { tag: TAG, width: 320 })
    await open(q, { role: 'user', signedIn: false }, { zh: true })
    await q.waitForSelector('nav.tabs')
    await tap(q, 'button.help-link:not(.feedback-link)')
    await q.waitForSelector('section.help .help-teachers', { timeout: 8000 })
    await tap(q, 'section.help .help-teachers')
    await q.waitForSelector('section.teachers')
    check('中文 For teachers: the heading is 給老師', (await q.$eval('#teachers-h', (e) => e.textContent)) === '給老師')
    await zh(q, 'For teachers (signed out)', 'section.teachers')
    await snap(q, 'zh-page-320')
    await tap(q, 'section.teachers .teachers-signin button.primary')
    await q.waitForSelector('section.teachers input[type=email]')
    check('中文 For teachers sign-in: 用電子郵件登入', (await q.$eval('section.teachers .teachers-signin h3', (e) => e.textContent)) === '用電子郵件登入')
    await q.close()

    const r = await newPage(zctx, { tag: TAG, width: 320 })
    await open(r, { role: 'super', requests: SEEDED }, { zh: true })
    await tab(r, '設定')
    await r.waitForSelector('.settings-home', { timeout: 8000 })
    await r.evaluate(() => [...document.querySelectorAll('.settings-row')].find((x) => x.querySelector('.settings-row-title')?.textContent === '帳號')?.click())
    await waitText(r, /2 個申請待處理/, '.acct-requests')
    check('中文 owner list: approve / decline buttons are 核准 / 拒絕 with the person in their name', JSON.stringify(await r.$$eval('.acct-requests button', (bs) => bs.map((b) => b.getAttribute('aria-label')))) === JSON.stringify(['核准, Quick Panda, amy.chen@school.example', '拒絕, Quick Panda, amy.chen@school.example', '核准, Calm Otter, bob.li@college.example', '拒絕, Calm Otter, bob.li@college.example']))
    await zh(r, 'owner: Admins and Teacher requests', '.acct-admins')
    await click(r, '核准, Quick Panda, amy.chen@school.example', '.acct-requests button')
    await waitText(r, /1 個申請待處理/, '.acct-requests')
    check('中文 approve: announced as "Quick Panda 現在是管理員了。"', /Quick Panda 現在是管理員了。/.test((await textOf(r, '.acct-requests [role=status]')) ?? ''))
    await snap(r, 'zh-owner-320')
    await r.close()
    await zctx.close()
  }

  await ctx.close()
  // The expected refusals (401 signed out, 404 handled elsewhere, 429 too many requests, 503 migration missing) are logged by the browser as console errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 4(01|03|04|29)|status of 503/.test(errors[i])) errors.splice(i, 1)
  }
  check('teacher access: no page errors or failed requests', errors.length === errors0, errors.slice(errors0).join(' | '))
}
