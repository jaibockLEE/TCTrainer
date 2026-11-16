// First-launch intro: three plain steps, a choice screen, the short invite screen, "Welcome back", and Help > "Replay the intro".
// Runs against the FAKE account server from account.mjs (and the fake board server from board.mjs for the invite link), puppeteer
// request interception, so no Worker or email is needed. newPage() seeds tctrainer.intro for every other suite; here { intro: true }
// leaves it out so a blank browser is a brand-new visitor.
// Covers: steps 1-3 (text, focus, order, Back), Skip -> choice, Continue without an account (Study, remembered across reload), the
// sign-in path, accounts off (two steps, "Start"), the invite visitor flow, Welcome back (restore a backup, bad file, sign in, start
// fresh), existing users (landing key, study data, signed in) never see it, replay from Help, 320/390 light+dark layout, 44px
// targets, reduced motion.
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, putStore, wait } from './harness.mjs'
import { installFake } from './account.mjs'
import { installFake as installBoardFake } from './board.mjs'
import { leftoverEnglish, ZH_SETTINGS } from './zhSystem.mjs'

const TAG = 'INTRO'
const GOOD = '123456'
const LANDING = 'tctrainer.landing'
const INTRO = 'tctrainer.intro'
const CODE = 'ABCD2345'
const SEEN = '{"v":1,"at":1}'

async function launch(ctx, { fake: fakeOpts = {}, path = '/', board = null, seed = null, ...pageOpts } = {}) {
  const page = await newPage(ctx, { tag: TAG, intro: true, ...pageOpts })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  if (seed) await page.evaluateOnNewDocument((s) => { try { for (const [k, v] of Object.entries(s)) if (!localStorage.getItem(k)) localStorage.setItem(k, v) } catch { /* ignore */ } }, seed)
  const fake = board ? installBoardFake(page, board) : installFake(page, fakeOpts)
  await page.goto(env.base + path, { waitUntil: 'networkidle0' })
  return { page, fake }
}
const screenOf = (page) => page.$eval('main.landing', (e) => e.dataset.screen).catch(() => null)
const bodyText = (page) => page.$eval('main.landing', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '')
const labels = (page) => page.$$eval('main.landing button', (bs) => bs.map((b) => b.textContent.trim()))
const store = (page, k) => page.evaluate((k) => localStorage.getItem(k), k)
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const click = async (page, label, root = 'main.landing') => {
  const ok = await page.evaluate((label, root) => {
    const b = [...document.querySelectorAll(`${root} button`)].find((x) => x.textContent.trim() === label && !x.disabled)
    if (!b) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  }, label, root)
  if (!ok) throw new Error(`no enabled "${label}" button in ${root}`)
}
const waitScreen = (page, name, root = 'main.landing') => page.waitForSelector(`${root}[data-screen="${name}"]`, { timeout: 5000 })
const focusIsHeading = (page) => page.evaluate(() => document.activeElement?.tagName === 'H1' && document.activeElement === document.querySelector('[data-screen] h1'))
const targetsOk = (page, root = 'main.landing') => page.$$eval(`${root} button, ${root} input:not([type=hidden]):not([hidden])`, (els) => els.filter((e) => e.offsetParent).map((e) => ({ t: (e.textContent || e.type).trim().slice(0, 24), h: Math.round((e.type === 'checkbox' ? e.closest('label') : e).getBoundingClientRect().height) })).filter((x) => x.h < 44))
const toChoice = async (page) => { await waitScreen(page, 'step-1'); await click(page, 'Skip'); await waitScreen(page, 'choice') }
const fillSignIn = async (page, email) => {
  await page.type('main.landing input[type=email]', email)
  await page.click('main.landing .acct-check input')
  await page.click('main.landing button[type=submit]')
  await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
  await page.type('main.landing input.acct-code', GOOD)
}

const BACKUP = {
  app: 'tc-trainer', format: 5, exportedAt: '2026-01-02T03:04:05.000Z',
  cards: [{ id: 'w1:recognition', wordId: 'w1', skill: 'recognition', due: '2026-02-01T00:00:00.000Z', introduced: '2026-01-01', state: 2, stability: 3, difficulty: 5, elapsed_days: 0, scheduled_days: 3, reps: 1, lapses: 0, learning_steps: 0 }],
  reviews: [], days: [], lessons: [], mastery: [], settings: {},
}

export async function intro() {
  console.log('\n== Intro: first-launch steps, choice, invite, welcome back, replay ==')
  const errors0 = errors.length

  // ---- fresh visitor: step 1, 2, 3, Back, Skip ----------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx)
    await waitScreen(page, 'step-1')
    const t1 = await bodyText(page)
    check('step 1: "Step 1 of 3" as real text, plain-language heading and copy', /Step 1 of 3/.test(t1) && /Learn Traditional Chinese, a little each day/.test(t1) && /Short lessons that teach you to understand, read, write and say real words/.test(t1) && /It is free/.test(t1), t1)
    check('step 1: the app is not shown behind it (no tabs)', !(await page.$('nav.tabs')))
    check('step 1: exactly one h1 and it has focus', await page.evaluate(() => document.querySelectorAll('main.landing h1').length === 1) && await focusIsHeading(page))
    check('step 1: the heading is described by the step text', await page.evaluate(() => { const h = document.querySelector('main.landing h1'); return document.getElementById(h.getAttribute('aria-describedby'))?.textContent === 'Step 1 of 3' }))
    check('step 1: progress dots and the sample card are hidden from screen readers', await page.evaluate(() => document.querySelector('.ob-dots').getAttribute('aria-hidden') === 'true' && document.querySelector('.ob-hero').getAttribute('aria-hidden') === 'true'))
    check('step 1: buttons are Skip, Next, and the Restore link; no Back', (await labels(page)).join('|') === 'Skip|Next|Restore or sign in', (await labels(page)).join('|'))
    check('step 1: screen-reader order is Skip, step text, heading, then Next', await page.evaluate(() => {
      const q = (s) => document.querySelector(s); const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      const skip = [...document.querySelectorAll('main.landing button')].find((b) => b.textContent === 'Skip'); const next = q('main.landing button.primary')
      return before(skip, q('#ob-step')) && before(q('#ob-step'), q('main.landing h1')) && before(q('main.landing h1'), next)
    }))
    check('step 1: every button is at least 44px tall', (await targetsOk(page)).length === 0, JSON.stringify(await targetsOk(page)))
    check('step 1: nothing remembered yet', (await store(page, INTRO)) === null && (await store(page, LANDING)) === null)

    await click(page, 'Next'); await waitScreen(page, 'step-2')
    const t2 = await bodyText(page)
    check('step 2: "Step 2 of 3", how a lesson works, Listen / Tap / Write / Speak, missed words come back', /Step 2 of 3/.test(t2) && /How a lesson works/.test(t2) && ['Listen', 'Tap', 'Write', 'Speak'].every((w) => t2.includes(w)) && /Missed words come back later/.test(t2), t2)
    check('step 2: focus moved to the new heading', await focusIsHeading(page))
    check('step 2: the Chinese glyphs are decoration (aria-hidden, lang zh-TW) and the meaning is in the text', await page.$$eval('.ob-glyph', (g) => g.length === 4 && g.every((x) => x.getAttribute('aria-hidden') === 'true' && x.lang === 'zh-TW')))
    check('step 2: Back and Next, both 44px', (await labels(page)).slice(1).join('|') === 'Back|Next' && (await targetsOk(page)).length === 0)

    await click(page, 'Next'); await waitScreen(page, 'step-3')
    const t3 = await bodyText(page)
    check('step 3: an account is optional, keep progress on every device, join a class group, only an email for the code', /Step 3 of 3/.test(t3) && /An account is optional/.test(t3) && /Keep your progress/.test(t3) && /Join a class group/.test(t3) && /only use your email to send you a sign-in code/.test(t3), t3)
    check('step 3: focus moved to the heading', await focusIsHeading(page))

    await click(page, 'Back'); await waitScreen(page, 'step-2')
    check('Back from step 3 shows step 2 with focus on its heading', /Step 2 of 3/.test(await bodyText(page)) && await focusIsHeading(page))
    await click(page, 'Back'); await waitScreen(page, 'step-1')
    check('Back from step 2 shows step 1', /Step 1 of 3/.test(await bodyText(page)))

    await click(page, 'Next'); await waitScreen(page, 'step-2')
    await click(page, 'Skip'); await waitScreen(page, 'choice')
    check('Skip on step 2 jumps to the choice screen (not into the app)', !(await page.$('nav.tabs')) && /How do you want to start\?/.test(await bodyText(page)))
    check('choice: heading has focus', await focusIsHeading(page))
    check('choice: Continue without an account is the primary button, Sign in with email the secondary, Help and guides and the teacher link kept', await page.evaluate(() => {
      const bs = [...document.querySelectorAll('main.landing button')]
      return bs.map((b) => b.textContent.trim()).join('|') === 'Continue without an account|Sign in with email|Help and guides|Teaching a class? Find out how to create a group' && bs[0].classList.contains('primary') && bs[1].classList.contains('secondary')
    }))
    check('choice: 56px primary and secondary, all targets 44px+', (await targetsOk(page)).length === 0 && await page.evaluate(() => [...document.querySelectorAll('main.landing .ob-big')].every((b) => b.getBoundingClientRect().height >= 55.5)))
    check('choice: still nothing remembered while undecided', (await store(page, INTRO)) === null && (await store(page, LANDING)) === null)

    await click(page, 'Continue without an account')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('Continue without an account: lands on the Study tab', await page.evaluate(() => document.querySelector('nav.tabs button.active')?.textContent === 'Study'))
    check('Continue: tctrainer.landing = skipped and tctrainer.intro = {"v":1,"at":ms}', (await store(page, LANDING)) === 'skipped' && /^\{"v":1,"at":\d+\}$/.test((await store(page, INTRO)) ?? ''), `${await store(page, LANDING)} ${await store(page, INTRO)}`)
    check('Continue: focus moved to the main region', await page.evaluate(() => document.activeElement === document.querySelector('main')))
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('after reload the intro does not come back', !(await page.$('main.landing')))
    await ctx.close()
  }

  // ---- sign-in path from the choice screen --------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page, fake } = await launch(ctx)
    await toChoice(page)
    await click(page, 'Sign in with email'); await waitScreen(page, 'signin')
    check('sign in: the existing form on its own screen, with a Back button and a focused heading', !!(await page.$('main.landing input[type=email]')) && (await labels(page))[0] === '‹ Back' && await focusIsHeading(page), (await labels(page)).join('|'))
    await click(page, '‹ Back'); await waitScreen(page, 'choice')
    check('sign in: Back returns to the choice screen', /How do you want to start\?/.test(await bodyText(page)))
    await click(page, 'Sign in with email'); await waitScreen(page, 'signin')
    await fillSignIn(page, 'known@example.com')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('sign in: a valid code opens the app', fake.signedIn && !(await page.$('main.landing')))
    check('sign in: remembered as signed-in, and the intro as seen', (await store(page, LANDING)) === 'signed-in' && !!(await store(page, INTRO)))
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('sign in: not shown again after reload', !(await page.$('main.landing')))
    await ctx.close()
  }

  // ---- accounts off: two steps, "Start" ---------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { fake: { accounts: false } })
    await waitScreen(page, 'step-1')
    check('accounts off: the intro still shows, with "Step 1 of 2"', /Step 1 of 2/.test(await bodyText(page)))
    check('accounts off: step 1 offers Restore a backup, not sign-in', (await labels(page)).includes('Restore a backup') && !(await labels(page)).includes('Restore or sign in'))
    await click(page, 'Next'); await waitScreen(page, 'step-2')
    check('accounts off: step 2 is the last ("Step 2 of 2"); its button reads Next and goes to the choice', /Step 2 of 2/.test(await bodyText(page)))
    await click(page, 'Next'); await waitScreen(page, 'choice')
    const ls = await labels(page)
    check('accounts off: the choice screen is just Start and Help and guides (no sign-in, no 13+ note)', ls.join('|') === 'Start|Help and guides' && !/13/.test(await bodyText(page)), ls.join('|'))
    await click(page, 'Help and guides')
    await page.waitForSelector('#help-h', { timeout: 8000 })
    check('Help and guides from the choice screen opens Help and remembers the choice', (await store(page, LANDING)) === 'skipped' && !!(await store(page, INTRO)) && !(await page.$('main.landing')))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { fake: { accounts: false } })
    await toChoice(page)
    await click(page, 'Start')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('accounts off: Start opens Study and is remembered across a reload', (await store(page, LANDING)) === 'skipped')
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('accounts off: no intro after reload', !(await page.$('main.landing')))
    await ctx.close()
  }

  // ---- invite visitor ---------------------------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page, fake } = await launch(ctx, { path: `/#join=${CODE}`, board: { signedIn: false } })
    await waitScreen(page, 'invite')
    const t = await bodyText(page)
    check('invite: the short screen, generic banner, no group name', /Welcome to TC Trainer/.test(t) && /You've been invited to join a group/.test(t) && !/Class 3B|ABCD/.test(t), t)
    check('invite: sign-in is the primary action (inline form), Not now is secondary, plus a small "See how it works" link', await page.evaluate(() => {
      const submit = document.querySelector('main.landing button[type=submit]'); const bs = [...document.querySelectorAll('main.landing button')]
      const not = bs.find((b) => b.textContent.startsWith('Not now')); const see = bs.find((b) => b.textContent.startsWith('See how TC Trainer works'))
      return !!document.querySelector('main.landing input[type=email]') && submit.classList.contains('primary') && not.classList.contains('secondary') && see.classList.contains('ob-link')
    }))
    check('invite: the intro is marked as seen at once', !!(await store(page, INTRO)))
    check('invite: heading has focus; 44px targets', await focusIsHeading(page) && (await targetsOk(page)).length === 0, JSON.stringify(await targetsOk(page)))
    await click(page, 'See how TC Trainer works (1 minute)'); await waitScreen(page, 'step-1')
    check('invite: "See how it works" runs the steps; no Restore link; Back goes home', /Step 1 of 3/.test(await bodyText(page)) && !(await labels(page)).includes('Restore or sign in') && (await labels(page)).includes('Back'))
    await click(page, 'Next'); await waitScreen(page, 'step-2')
    await click(page, 'Skip'); await waitScreen(page, 'invite')
    check('invite: Skip in the tour returns to the invite screen (not the choice screen)', /invited to join a group/.test(await bodyText(page)))
    await click(page, 'See how TC Trainer works (1 minute)'); await waitScreen(page, 'step-1')
    await click(page, 'Back'); await waitScreen(page, 'invite')
    await click(page, 'See how TC Trainer works (1 minute)'); await waitScreen(page, 'step-1')
    await click(page, 'Next'); await click(page, 'Next'); await waitScreen(page, 'step-3')
    check('invite: the last step ends with "Back to sign in"', (await labels(page)).includes('Back to sign in'))
    await click(page, 'Back to sign in'); await waitScreen(page, 'invite')
    await fillSignIn(page, 'known@example.com')
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    check('invite: signing in lands on Friends with the Join card, remembered as signed-in', (await store(page, LANDING)) === 'signed-in' && fake.calls.every((c) => c.path !== '/api/board/join'))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { path: `/#join=${CODE}`, board: { signedIn: false } })
    await waitScreen(page, 'invite')
    await click(page, 'Not now, continue without an account')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('invite: "Not now" opens Study, forgets the invite, remembers skipped', (await store(page, LANDING)) === 'skipped' && (await store(page, 'tctrainer.invite')) === null)
    await ctx.close()
  }
  {
    // A visitor who already chose (landing = skipped) and has the intro seen still gets the invite screen.
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { path: `/#join=${CODE}`, board: { signedIn: false }, seed: { [LANDING]: 'skipped', [INTRO]: SEEN } })
    await waitScreen(page, 'invite')
    check('invite: shown even to someone who skipped before', true)
    await ctx.close()
  }

  // ---- Welcome back -----------------------------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page, fake } = await launch(ctx)
    await waitScreen(page, 'step-1')
    await click(page, 'Restore or sign in'); await waitScreen(page, 'welcome-back')
    check('welcome back: heading focused; Sign in, Restore a backup file and Never mind', await focusIsHeading(page) && (await labels(page)).join('|') === '‹ Back|Sign in with email|Restore a backup file|Never mind, start fresh', (await labels(page)).join('|'))
    check('welcome back: 44px targets', (await targetsOk(page)).length === 0, JSON.stringify(await targetsOk(page)))
    await click(page, '‹ Back'); await waitScreen(page, 'step-1')
    await click(page, 'Restore or sign in'); await waitScreen(page, 'welcome-back')

    const dir = mkdtempSync(join(tmpdir(), 'tct-intro-'))
    const bad = join(dir, 'bad.json'); writeFileSync(bad, '{"hello":1}')
    const good = join(dir, 'backup.json'); writeFileSync(good, JSON.stringify(BACKUP))
    const input = await page.$('main.landing input[type=file]')
    await input.uploadFile(bad)
    await page.waitForSelector('main.landing [role=alert]', { timeout: 5000 })
    check('welcome back: a file that is not a backup gives a plain error and changes nothing', /isn't a TC Trainer backup/.test(await bodyText(page)) && !(await store(page, INTRO)))
    await (await page.$('main.landing input[type=file]')).uploadFile(good)
    await page.waitForSelector('main.landing .ob-confirm', { timeout: 5000 })
    check('welcome back: a good file shows what it holds and asks to restore; focus on that heading', /Restore this backup\?/.test(await bodyText(page)) && /1 cards/.test(await bodyText(page)) && await page.evaluate(() => document.activeElement?.id === 'ob-restore-h'))
    await click(page, 'Restore this backup')
    await page.waitForSelector('nav.tabs', { timeout: 15000 })
    check('welcome back: restoring opens the app (reloaded) without the intro, remembered as seen', !(await page.$('main.landing')) && !!(await store(page, INTRO)))
    const cards = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('tctrainer'); r.onsuccess = () => { const q = r.result.transaction('cards').objectStore('cards').get('w1:recognition'); q.onsuccess = () => { r.result.close(); res(q.result ? 1 : 0) } } }))
    check('welcome back: the restored card (w1:recognition) is on the device', cards === 1, String(cards))
    check('welcome back: no account call was made', !fake.calls.some((c) => c.path === '/api/auth/verify'))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const { page, fake } = await launch(ctx)
    await waitScreen(page, 'step-1')
    await click(page, 'Restore or sign in'); await waitScreen(page, 'welcome-back')
    await click(page, 'Never mind, start fresh'); await waitScreen(page, 'choice')
    check('welcome back: "Never mind, start fresh" goes on to the choice screen', /How do you want to start\?/.test(await bodyText(page)))
    await page.reload({ waitUntil: 'networkidle0' })
    await waitScreen(page, 'step-1')
    await click(page, 'Restore or sign in'); await waitScreen(page, 'welcome-back')
    await click(page, 'Sign in with email'); await waitScreen(page, 'signin')
    await fillSignIn(page, 'known@example.com')
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('welcome back: Sign in with email signs in and opens the app', fake.signedIn && (await store(page, LANDING)) === 'signed-in' && !!(await store(page, INTRO)))
    await ctx.close()
  }

  // ---- existing users never see it ------------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { seed: { [LANDING]: 'skipped' } })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('existing user (landing = skipped, no intro key): no intro; the intro key is written quietly', !(await page.$('main.landing')) && !!(await store(page, INTRO)))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { seed: { [LANDING]: 'signed-in' } })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('existing user (landing = signed-in): no intro', !(await page.$('main.landing')))
    await ctx.close()
  }
  {
    // Study data on the device but neither key (e.g. accounts were off): open once to create the database, add a card, then arrive "fresh".
    const ctx = await env.browser.createBrowserContext()
    const first = await newPage(ctx, { tag: TAG })
    await first.setBypassServiceWorker(true)
    await first.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await first.waitForSelector('nav.tabs', { timeout: 8000 })
    await putStore(first, 'cards', BACKUP.cards[0])
    await first.evaluate(() => localStorage.clear())
    await first.close()
    const { page } = await launch(ctx, { fake: { accounts: false } })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('existing user (study data, no keys, accounts off): no intro', !(await page.$('main.landing')) && !!(await store(page, INTRO)))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const first = await newPage(ctx, { tag: TAG })
    await first.setBypassServiceWorker(true)
    await first.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await first.waitForSelector('nav.tabs', { timeout: 8000 })
    await putStore(first, 'lessonRuns', { lessonId: '1-1', savedAt: Date.now(), v: 1, sig: 1, at: 2, of: 9, snapshot: {}, lastUsed: [] })
    await first.evaluate(() => localStorage.clear())
    await first.close()
    const { page } = await launch(ctx, { fake: { accounts: false } })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('existing user (a saved lesson run): no intro', !(await page.$('main.landing')))
    await ctx.close()
  }
  {
    const ctx = await env.browser.createBrowserContext()
    const page = await newPage(ctx, { tag: TAG, intro: true })
    await page.setBypassServiceWorker(true)
    await page.setRequestInterception(true)
    const fake = installFake(page, {})
    fake.signedIn = true
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('nav.tabs', { timeout: 8000 }).catch(() => {})
    check('existing user (signed in on a new address): no intro', !(await page.$('main.landing')) && !!(await page.$('nav.tabs')))
    await ctx.close()
  }

  // ---- replay from Help --------------------------------------------------------------------------------------------
  {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { seed: { [LANDING]: 'skipped', [INTRO]: SEEN } })
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Help').click())
    await page.waitForSelector('button.help-replay', { timeout: 8000 })
    check('Help has a "Replay the intro" button of 44px or more', await page.$eval('button.help-replay', (b) => b.textContent === 'Replay the intro' && b.getBoundingClientRect().height >= 44))
    await page.click('button.help-replay')
    await page.waitForSelector('[role=dialog][data-screen="step-1"]', { timeout: 5000 })
    const rt = await page.$eval('[role=dialog]', (e) => e.innerText.replace(/\s+/g, ' '))
    check('replay: opens as a dialog on step 1 with the same text, focus on the heading, no Restore link', /Step 1 of 3/.test(rt) && !/Restore or sign in/.test(rt) && await page.evaluate(() => document.activeElement === document.querySelector('[role=dialog] h1')), rt)
    await click(page, 'Next', '[role=dialog]'); await click(page, 'Next', '[role=dialog]')
    await waitScreen(page, 'step-3', '[role=dialog]')
    check('replay: the last step says Done, there is no choice screen', await page.$$eval('[role=dialog] button', (bs) => bs.map((b) => b.textContent.trim()).includes('Done')))
    await click(page, 'Done', '[role=dialog]')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 })
    check('replay: Done closes it and focus returns to the Replay button', await page.evaluate(() => new Promise((r) => setTimeout(() => r(document.activeElement?.classList.contains('help-replay')), 100))))
    check('replay: tctrainer.landing and tctrainer.intro are untouched', (await store(page, LANDING)) === 'skipped' && (await store(page, INTRO)) === SEEN)
    await page.click('button.help-replay')
    await page.waitForSelector('[role=dialog]', { timeout: 5000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 })
    check('replay: Escape leaves it like Skip; nothing remembered changed', (await store(page, INTRO)) === SEEN && (await store(page, LANDING)) === 'skipped')
    await page.click('button.help-replay')
    await page.waitForSelector('[role=dialog]', { timeout: 5000 })
    await click(page, 'Skip', '[role=dialog]')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 })
    check('replay: Skip leaves it', !(await page.$('[role=dialog]')))
    await ctx.close()
  }

  // ---- layout: 320 / 390, light / dark -------------------------------------------------------------------------------
  for (const [width, scheme] of [[320, 'light'], [390, 'light'], [320, 'dark'], [390, 'dark']]) {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { width, height: 700, scheme })
    const tag = `${width}px ${scheme}`
    await waitScreen(page, 'step-1')
    const seen = []
    const look = async (name) => {
      await wait(150)
      const bad = await targetsOk(page)
      const ok = await fits(page)
      seen.push(ok && bad.length === 0 ? null : `${name}: fits=${ok} small=${JSON.stringify(bad)}`)
      await page.screenshot({ path: resolve(ARTIFACTS, `intro-${name}-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    }
    await look('step1'); await click(page, 'Next')
    await waitScreen(page, 'step-2'); await look('step2'); await click(page, 'Next')
    await waitScreen(page, 'step-3'); await look('step3'); await click(page, 'Next')
    await waitScreen(page, 'choice'); await look('choice')
    check(`${tag}: Continue without an account is on screen without scrolling the page sideways, 56px tall`, await page.evaluate(() => { const b = document.querySelector('main.landing button.primary'); b.scrollIntoView(); const r = b.getBoundingClientRect(); return r.height >= 55.5 && r.left >= 0 && r.right <= innerWidth }))
    await click(page, 'Sign in with email'); await waitScreen(page, 'signin'); await look('signin')
    check(`${tag}: steps, choice and sign-in screens fit and have 44px targets`, seen.every((x) => x === null), seen.filter(Boolean).join(' | '))
    if (scheme === 'light' && width === 320) {
      check('reduced motion: the screen has no fade animation', await page.evaluate(() => getComputedStyle(document.querySelector('main.landing')).animationName === 'none'))
    }
    await ctx.close()
  }
  for (const [width, scheme] of [[320, 'light'], [390, 'dark']]) {
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { path: `/#join=${CODE}`, board: { signedIn: false }, width, height: 700, scheme })
    await waitScreen(page, 'invite'); await wait(150)
    const a = await fits(page) && (await targetsOk(page)).length === 0
    await page.screenshot({ path: resolve(ARTIFACTS, `intro-invite-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    const ctx2 = await env.browser.createBrowserContext()
    const w = await launch(ctx2, { width, height: 700, scheme })
    await waitScreen(w.page, 'step-1'); await click(w.page, 'Restore or sign in'); await waitScreen(w.page, 'welcome-back'); await wait(150)
    const b = await fits(w.page) && (await targetsOk(w.page)).length === 0
    await w.page.screenshot({ path: resolve(ARTIFACTS, `intro-welcome-back-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    check(`${width}px ${scheme}: invite and welcome-back screens fit with 44px targets`, a && b, `invite=${a} welcome=${b}`)
    await ctx.close(); await ctx2.close()
  }

  // ---- 繁體中文: every intro screen (steps, choice, sign in, welcome back with a backup, invite) has no English left at 320px ----
  {
    const seed = { 'tctrainer.settings': ZH_SETTINGS }
    // The sample card (你好 / Hello) is a lesson word, and the teacher link is the For teachers page's own text.
    const opts = { skip: ['.ob-hero', '.landing-teachers'], allow: ['zh@example.com'] }
    const zhCheck = async (page, name) => {
      await wait(150)
      const left = await leftoverEnglish(page, 'main.landing', opts)
      const h = await page.$eval('main.landing h1', (e) => e.textContent).catch(() => '')
      check(`繁體中文 intro ${name}: Chinese heading, no English left, fits at 320px`, /[一-鿿]/.test(h) && left.length === 0 && await fits(page), `${h} | ${left.join(' ')}`)
      await page.screenshot({ path: resolve(ARTIFACTS, `intro-zh-${name}-320.png`), fullPage: true }).catch(() => {})
    }
    const ctx = await env.browser.createBrowserContext()
    const { page } = await launch(ctx, { seed, width: 320, height: 700 })
    await waitScreen(page, 'step-1')
    check('繁體中文 intro: step text in Chinese', (await page.$eval('#ob-step', (e) => e.textContent)) === '第 1 步，共 3 步')
    await zhCheck(page, 'step-1')
    for (const n of [2, 3]) { await page.click('main.landing .ob-btns button.primary'); await waitScreen(page, `step-${n}`); await zhCheck(page, `step-${n}`) }
    await page.click('main.landing .ob-btns button.primary'); await waitScreen(page, 'choice'); await zhCheck(page, 'choice')
    await page.click('main.landing button.secondary.ob-big'); await waitScreen(page, 'signin'); await zhCheck(page, 'signin')
    await page.type('main.landing input[type=email]', 'zh@example.com')
    await page.click('main.landing .acct-check input')
    await page.click('main.landing button[type=submit]')
    await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
    await zhCheck(page, 'signin-code')
    await ctx.close()

    const ctx2 = await env.browser.createBrowserContext()
    const w = await launch(ctx2, { seed, width: 320, height: 700 })
    await waitScreen(w.page, 'step-1')
    await w.page.click('main.landing .ob-center .ob-link'); await waitScreen(w.page, 'welcome-back'); await zhCheck(w.page, 'welcome-back')
    const file = join(mkdtempSync(join(tmpdir(), 'tct-zh-')), 'backup.json')
    writeFileSync(file, JSON.stringify(BACKUP))
    await (await w.page.$('main.landing input[type=file]')).uploadFile(file)
    await w.page.waitForSelector('main.landing .ob-confirm', { timeout: 5000 })
    check('繁體中文 intro: the backup summary is in Chinese', /1 張卡片、0 次作答。/.test(await w.page.$eval('.ob-confirm', (e) => e.textContent)), await w.page.$eval('.ob-confirm', (e) => e.textContent))
    await zhCheck(w.page, 'welcome-back-restore')
    await ctx2.close()

    const ctx3 = await env.browser.createBrowserContext()
    const inv = await launch(ctx3, { seed, path: `/#join=${CODE}`, board: { signedIn: false }, width: 320, height: 700 })
    await waitScreen(inv.page, 'invite'); await zhCheck(inv.page, 'invite')
    await ctx3.close()
  }

  // Chrome logs every 4xx response as a console error; the fake servers' expected 400/401 answers are not app errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 40[014]/.test(errors[i])) errors.splice(i, 1)
  }
  check('intro suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
}
