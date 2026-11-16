// Group invite links (#join=CODE) against the FAKE board server from board.mjs (puppeteer request interception).
// Covers: link opened signed out -> landing banner (no group name) -> sign in -> Friends "Join this group" card -> joined (members are always shown to their group
// with no tick box: the card says plainly who sees what); already signed in -> card straight away; "Not now"; garbage fragment ignored and the URL cleaned;
// a wrong/rotated code -> friendly message and the invite is forgotten; Friends off -> calm notice; layout at 320/390 light/dark.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, wait } from './harness.mjs'
import { FAKE_NAMES, englishLeft, installFake, zhInterface } from './board.mjs'

const TAG = 'IV'
const KEY = 'tctrainer.invite'
const CODE = 'ABCD2345' // the fake's "Class 3B"

async function open(_unused, hash, fakeOpts = {}, pageOpts = {}, { landing = 'skipped', zh = false } = {}) {
  const ctx = await env.browser.createBrowserContext() // a fresh browser profile each time: no leftover sign-in marker
  const page = await newPage(ctx, { tag: TAG, ...pageOpts })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  if (landing) await page.evaluateOnNewDocument((v) => { try { if (!sessionStorage.getItem('__seeded')) { localStorage.setItem('tctrainer.landing', v); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}'); sessionStorage.setItem('__seeded', '1') } } catch { /* ignore */ } }, landing)
  if (zh) await zhInterface(page)
  const fake = installFake(page, fakeOpts)
  await page.goto(env.base + '/' + hash, { waitUntil: 'networkidle0' })
  return { page, fake }
}
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY)
const urlHash = (page) => page.evaluate(() => location.hash + '|' + location.href.includes('join'))
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const text = (sel) => (page) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '')
const lbText = text('section.lb')
const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const press = async (page, label, sel) => {
  const ok = await page.evaluate((label, sel) => {
    const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === label)
    if (!b || b.disabled) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  }, label, sel)
  if (!ok) throw new Error(`no enabled "${label}" button in ${sel}`)
}
const sizesOk = (page, sel) => page.$$eval(sel, (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().height >= 43.5))
const NOTICE = 'Members of this group will see your nickname (Brave Otter 🦦), emoji and weekly XP and rank. Your email is never shown.'

export async function invite() {
  console.log('\n== Invite links: #join=CODE -> landing banner -> sign in -> join card ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- signed out: banner on the sign-in screen, then the join card after signing in ------------------------------
  {
    const { page, fake } = await open(ctx, `#join=${CODE.toLowerCase()}`, { signedIn: false })
    await page.waitForSelector('main.landing', { timeout: 8000 })
    check('link opened: the code is removed from the address bar at once', (await urlHash(page)) === '|false', await urlHash(page))
    check('link opened: the pending invite is kept (normalised)', JSON.parse((await stored(page)) ?? '{}').code === CODE)
    const t = await text('main.landing')(page)
    check('signed out: landing (even after skipping before) shows the friendly invited banner', /You've been invited to join a group/.test(t), t)
    check('signed out: the banner does not reveal the group name or code', !/Class 3B|ABCD/.test(t) && !fake.calls.some((c) => c.path === '/api/board/join'), t)
    check('signed out: no group data was requested before sign-in', !fake.calls.some((c) => c.path.startsWith('/api/board') && c.path !== '/api/board/me'))
    await page.screenshot({ path: resolve(ARTIFACTS, 'invite-landing-390.png'), fullPage: true }).catch(() => {})

    // the pending invite survives a reload on the sign-in screen (and the email-code step)
    await page.type('main.landing input[type=email]', 'known@example.com')
    await page.click('main.landing .acct-check input')
    await page.click('main.landing button[type=submit]')
    await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('main.landing', { timeout: 8000 })
    check('reload mid sign-in: the invite banner is still there', /You've been invited/.test(await text('main.landing')(page)))
    await page.type('main.landing input[type=email]', 'known@example.com')
    await page.click('main.landing .acct-check input')
    await page.click('main.landing button[type=submit]')
    await page.waitForSelector('main.landing input.acct-code', { timeout: 5000 })
    await page.type('main.landing input.acct-code', '123456')
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    check('after sign-in: lands on the Friends tab with the "Join this group" card', await page.evaluate(() => /invited to join a group/.test(document.querySelector('.lb-invite')?.innerText ?? '') && document.querySelector('nav.tabs button.active')?.textContent === 'Friends'))
    const c = await text('.lb-invite')(page)
    check('card: code prefilled, "Join this group", "Not now", installed-app hint', /ABCD 2345/.test(c) && /Join this group/.test(c) && /Not now/.test(c) && /Signed in on the app already\? Open Settings → Account to sign in there too/.test(c), c)
    check('card: states plainly, before joining, that members see nickname, emoji, weekly XP and rank (email never shown)', (await page.$eval('.lb-invite .lb-join-notice', (e) => e.textContent.trim())) === NOTICE, c)
    check('card: no tick box and no Show me / hide wording', !(await page.$('.lb-invite input')) && !/Show me|stay hidden|hide yourself|until you choose/i.test(c), c)
    check('card: buttons are at least 44px tall', await sizesOk(page, '.lb-invite button'))
    await page.screenshot({ path: resolve(ARTIFACTS, 'invite-card-390.png'), fullPage: true }).catch(() => {})
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /You joined Class 3B/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    const join = fake.calls.find((x) => x.path === '/api/board/join')
    check('join: one POST /api/board/join with just the code and X-TCT', fake.calls.filter((x) => x.path === '/api/board/join').length === 1 && join.body.code === CODE && Object.keys(join.body).length === 1 && join.tct === '1', JSON.stringify(join))
    check('joined: the card and the stored invite are gone', !(await page.$('.lb-invite')) && (await stored(page)) === null)
    check('joined: shown on the board with the other members, no hidden card or rank sentences', !/can't see you|You are number/.test(await lbText(page)) && (await page.$$eval('table.lb-table tbody th[scope=row]', (r) => r.length)) >= 10)
    await page.browserContext().close()
  }

  // ---- already signed in: straight to the card; "Not now" forgets it -----------------------------------------------
  {
    const { page, fake } = await open(ctx, `#join=${CODE}`, {})
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    check('signed in: opening the link goes straight to the card on Friends', await page.evaluate(() => document.querySelector('nav.tabs button.active')?.textContent === 'Friends') && (await urlHash(page)) === '|false')
    check('signed in: nothing is joined until the learner taps', !fake.calls.some((c) => c.path === '/api/board/join'))
    await press(page, 'Not now', '.lb-invite button')
    await wait(200)
    check('Not now: card gone, invite forgotten, nothing joined', !(await page.$('.lb-invite')) && (await stored(page)) === null && !fake.calls.some((c) => c.path === '/api/board/join'))
    await page.reload({ waitUntil: 'networkidle0' })
    await wait(300)
    check('Not now: the card does not come back after a reload', !(await page.$('.lb-invite')))
    await page.browserContext().close()
  }

  // ---- garbage fragment: ignored, address bar cleaned, nothing stored ---------------------------------------------
  for (const bad of ['#join=%3Cscript%3Ealert(1)%3C%2Fscript%3E', '#join=nope', '#join=', '#join=ABCD234O']) {
    const { page, fake } = await open(ctx, bad, {})
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check(`garbage fragment ${bad}: ignored, URL cleaned, nothing stored, no card, no request`, (await urlHash(page)) === '|false' && (await stored(page)) === null && !(await page.$('.lb-invite')) && !fake.calls.some((c) => c.path === '/api/board/join'))
    await page.browserContext().close()
  }
  {
    const { page } = await open(ctx, '#section-2', {})
    await page.waitForSelector('nav.tabs', { timeout: 8000 })
    check('an unrelated fragment is left alone', (await urlHash(page)).startsWith('#section-2'))
    await page.browserContext().close()
  }

  // ---- custom names on: choose the nickname from the start ---------------------------------------------------------------
  {
    const { page, fake } = await open(ctx, `#join=${CODE}`, { customNames: true })
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    const f = '#lb-invite-nick'
    check('nickname field: labelled "Your nickname" with the emoji, empty (nothing made up), editable', await page.evaluate((f) => {
      const i = document.querySelector(f); const l = document.querySelector(`label[for="${f.slice(1)}"]`)
      return !!i && i.value === '' && !i.readOnly && !i.disabled && /Your nickname/.test(l?.textContent ?? '') && /🦦/.test(l?.textContent ?? '')
    }, f))
    check('nickname field: described by its help text, calm while empty, 44px, join disabled until a nickname is typed', await page.evaluate((f) => {
      const i = document.querySelector(f); const d = document.getElementById(i.getAttribute('aria-describedby'))
      return !!d && i.getAttribute('aria-invalid') === 'false' && i.getBoundingClientRect().height >= 43.5 && document.querySelector('.lb-invite button.primary').disabled
    }, f))
    check('card: still says plainly that members see nickname, emoji, weekly XP and rank; email never shown', (await page.$eval('.lb-invite .lb-join-notice', (e) => e.textContent.trim())) === NOTICE)
    await page.$eval(f, (i) => { i.focus(); i.select() })
    await page.type(f, 'f u c k')
    check('a blocked name: calm problem text, aria-invalid, Join disabled', await page.evaluate((f) => {
      const i = document.querySelector(f)
      return i.getAttribute('aria-invalid') === 'true' && /different name/.test(document.getElementById(i.getAttribute('aria-describedby')).textContent) && document.querySelector('.lb-invite button.primary').disabled
    }, f))
    await page.$eval(f, (i) => { i.focus(); i.select() })
    await page.type(f, 'x')
    check('too short: the length message, Join disabled', await page.evaluate((f) => /at least 2/.test(document.getElementById(document.querySelector(f).getAttribute('aria-describedby')).textContent) && document.querySelector('.lb-invite button.primary').disabled, f))
    // the server's own check (staff-like words) refuses it: the join does not happen and the invite is kept
    await page.$eval(f, (i) => { i.focus(); i.select() })
    await page.type(f, 'Admin Joe')
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /nickname cannot be used/.test(document.querySelector('.lb-invite')?.innerText ?? ''), { timeout: 8000 })
    check('server refuses the nickname: nothing joined, the invite is kept, the field keeps focus and its text', fake.groups.length === 0 && (await stored(page)) !== null && (await page.evaluate((f) => document.activeElement === document.querySelector(f) && document.querySelector(f).value === 'Admin Joe', f)))
    await page.$eval(f, (i) => { i.focus(); i.select() })
    await page.type(f, 'Mei  Mei')
    check('notice follows the chosen nickname', /\(Mei Mei 🦦\)/.test(await text('.lb-invite .lb-join-notice')(page)))
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /You joined Class 3B/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    const posts = fake.calls.filter((x) => x.path === '/api/board/join')
    const last = posts[posts.length - 1]
    check('join POST carries the cleaned nickname with the code and X-TCT; the profile now has it', last.body.nickname === 'Mei Mei' && last.body.code === CODE && last.tct === '1' && fake.profile.custom === 'Mei Mei', JSON.stringify(last))
    check('joined: the card and the stored invite are gone', !(await page.$('.lb-invite')) && (await stored(page)) === null)
    await page.browserContext().close()
  }
  {
    // a nickname is required: nothing is made up for the learner
    const { page, fake } = await open(ctx, `#join=${CODE}`, { customNames: true })
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    check('untouched: Join is disabled and no join was sent', await page.evaluate(() => document.querySelector('.lb-invite button.primary').disabled) && !fake.calls.some((x) => x.path === '/api/board/join'))
    await page.type('#lb-invite-nick', 'Kai Lee')
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /You joined Class 3B/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    check('typed nickname: join sends it with the code', fake.calls.find((x) => x.path === '/api/board/join').body.nickname === 'Kai Lee' && fake.profile.custom === 'Kai Lee')
    await page.browserContext().close()
  }

  // ---- the emoji picker next to the nickname ------------------------------------------------------------------------------
  {
    const { page, fake } = await open(ctx, `#join=${CODE}`, { customNames: true })
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    check('emoji picker: collapsed at first, showing the current emoji on a 44px button (aria-expanded=false)', await page.evaluate(() => {
      const b = document.querySelector('.lb-invite .lb-avatar-toggle')
      return !!b && b.getAttribute('aria-expanded') === 'false' && /🦦/.test(b.textContent) && /otter/.test(b.textContent) && b.getBoundingClientRect().height >= 43.5 && !document.querySelector('.lb-invite [role=radiogroup]')
    }))
    await page.click('.lb-invite .lb-avatar-toggle')
    await page.waitForSelector('.lb-invite [role=radiogroup]')
    check('emoji picker: opens a radiogroup of 24 named 44px options with the current one checked and tabbable', await page.evaluate(() => {
      const g = document.querySelector('.lb-invite [role=radiogroup]'); const rs = [...g.querySelectorAll('[role=radio]')]
      const on = rs.filter((r) => r.getAttribute('aria-checked') === 'true')
      return rs.length === 24 && g.getAttribute('aria-label') && rs.every((r) => r.getAttribute('aria-label') && r.getBoundingClientRect().height >= 43.5 && r.getBoundingClientRect().width >= 43.5) && on.length === 1 && on[0].getAttribute('aria-label') === 'otter' && rs.filter((r) => r.tabIndex === 0).length === 1 && document.querySelector('.lb-invite .lb-avatar-toggle').getAttribute('aria-expanded') === 'true'
    }))
    await page.focus('.lb-invite [role=radio][aria-checked=true]')
    await page.keyboard.press('ArrowRight')
    await wait(100)
    check('emoji picker: ArrowRight selects and focuses the next option', await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'rabbit' && document.activeElement.getAttribute('aria-checked') === 'true'))
    await page.keyboard.press('End')
    await wait(100)
    check('emoji picker: End goes to the last option', await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'bee'))
    await page.click('.lb-invite [role=radio][aria-label=tiger]')
    check('emoji picker: choosing shows in the toggle, the field label and the notice', await page.evaluate(() => /🐯/.test(document.querySelector('.lb-avatar-toggle').textContent) && /🐯/.test(document.querySelector('label[for=lb-invite-nick]').textContent) && /Brave Otter 🐯/.test(document.querySelector('.lb-join-notice').textContent)))
    await page.keyboard.press('Escape')
    check('emoji picker: Escape closes it and focus returns to the toggle', await page.evaluate(() => !document.querySelector('.lb-invite [role=radiogroup]') && document.activeElement === document.querySelector('.lb-avatar-toggle')))
    check('no "New suggestion" button: nicknames are never made up', !(await page.$('.lb-invite .lb-shuffle')))
    await page.type('#lb-invite-nick', 'Kai Lee')
    await page.click('.lb-invite .lb-avatar-toggle')
    await page.click('.lb-invite [role=radio][aria-label=tiger]')
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /You joined Class 3B/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    const j = fake.calls.filter((x) => x.path === '/api/board/join').pop()
    check('join body carries the chosen avatar (and the typed nickname); the profile has it', j.body.avatar === '🐯' && typeof j.body.nickname === 'string' && fake.profile.avatar === '🐯', JSON.stringify(j.body))
    await page.browserContext().close()
  }
  {
    // a server-rejected emoji leaves the invite intact
    const { page, fake } = await open(ctx, `#join=${CODE}`, { customNames: true, rejectAvatar: '🐯' })
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    await page.click('.lb-invite .lb-avatar-toggle')
    await page.click('.lb-invite [role=radio][aria-label=tiger]')
    await page.type('#lb-invite-nick', 'Kai Lee')
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /emoji cannot be used/.test(document.querySelector('.lb-invite')?.innerText ?? ''), { timeout: 8000 })
    check('server refuses the emoji: nothing joined, the invite and the picker stay', fake.groups.length === 0 && (await stored(page)) !== null && !!(await page.$('.lb-invite [role=radiogroup]')))
    await page.click('.lb-invite [role=radio][aria-label=panda]')
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /You joined Class 3B/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    check('after picking another emoji the join works', fake.profile.avatar === '🐼')
    await page.browserContext().close()
  }
  {
    // custom names off: the picker is still offered, and an unchanged emoji sends no avatar
    const { page, fake } = await open(ctx, `#join=${CODE}`, {})
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    check('custom names off: no nickname field, but the emoji picker is there', !(await page.$('#lb-invite-nick')) && !!(await page.$('.lb-invite .lb-avatar-toggle')) && !(await page.$('.lb-invite .lb-shuffle')))
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /You joined Class 3B/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    check('untouched emoji: join sends only the code', Object.keys(fake.calls.find((x) => x.path === '/api/board/join').body).join() === 'code')
    await page.browserContext().close()
  }

  // ---- wrong / rotated code: friendly message, invite forgotten ----------------------------------------------------
  {
    const { page, fake } = await open(ctx, '#join=ZZZZ2222', {})
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    await press(page, 'Join this group', '.lb-invite button')
    await page.waitForFunction(() => /no longer valid/.test(document.querySelector('.lb-invite')?.innerText ?? ''), { timeout: 8000 })
    check('wrong code: friendly message, nothing joined, invite forgotten', (await stored(page)) === null && fake.groups.length === 0 && /Ask for a new link/.test(await text('.lb-invite')(page)))
    await press(page, 'OK', '.lb-invite button')
    check('wrong code: OK dismisses the message', !(await page.$('.lb-invite')))
    await page.browserContext().close()
  }

  // ---- Friends switched off / signed out and offline: calm notice ----------------------------------------------------
  {
    const { page } = await open(ctx, `#join=${CODE}`, { leaderboard: false })
    await page.waitForSelector('.lb-invite-note', { timeout: 8000 })
    const t = await text('.lb-invite-note')(page)
    check('Friends off: calm notice, no card, no Friends tab', /Friends isn't switched on right now/.test(t) && !(await page.$('.lb-invite:not(.lb-invite-note)')) && !(await page.evaluate(() => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))), t)
    check('Friends off: notice buttons are 44px', await sizesOk(page, '.lb-invite-note button'))
    await press(page, 'Dismiss', '.lb-invite-note button')
    check('Friends off: Dismiss clears the invite', !(await page.$('.lb-invite-note')) && (await stored(page)) === null)
    await page.browserContext().close()
  }

  // ---- the Chinese interface (繁體中文) at 320px: the join card, the emoji picker, a dead link and the notice ------------------------
  {
    const { page, fake } = await open(ctx, `#join=${CODE}`, { customNames: true }, { width: 320 }, { zh: true })
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    await page.click('.lb-invite .lb-avatar-toggle')
    await page.waitForSelector('.lb-invite [role=radiogroup]')
    const zc = await page.evaluate(() => ({
      h: document.querySelector('#lb-invite-h')?.textContent, join: document.querySelector('.lb-invite button.primary')?.textContent,
      label: document.querySelector('label[for=lb-invite-nick]')?.textContent, toggle: document.querySelector('.lb-avatar-toggle')?.textContent,
      otter: document.querySelector('.lb-invite [role=radio][aria-checked=true]')?.getAttribute('aria-label'), notice: document.querySelector('.lb-join-notice')?.textContent,
    }))
    check('中文 join card: 有人邀請你加入群組, 加入這個群組, 你的暱稱, the emoji named in Chinese (水獺), the notice in Chinese',
      zc.h === '有人邀請你加入群組' && zc.join === '加入這個群組' && /你的暱稱/.test(zc.label ?? '') && /表情符號：水獺。關閉/.test(zc.toggle ?? '') && zc.otter === '水獺' && /^群組成員會看到你的暱稱/.test(zc.notice ?? ''), JSON.stringify(zc))
    const words = await page.evaluate(englishLeft, { sel: '.lb-invite', names: FAKE_NAMES })
    check('中文 join card: no English interface text left', words.length === 0, words.join(', '))
    check('中文 join card (320px): fits', await fits(page))
    await page.screenshot({ path: resolve(ARTIFACTS, 'invite-card-zh-320.png'), fullPage: true }).catch(() => {})
    await page.type('#lb-invite-nick', 'x')
    check('中文 a too-short nickname: the problem text is Chinese', await page.evaluate(() => document.getElementById(document.querySelector('#lb-invite-nick').getAttribute('aria-describedby'))?.textContent === '至少要 2 個字。'))
    await page.type('#lb-invite-nick', 'iao Mei')
    await page.click('.lb-invite button.primary')
    await page.waitForFunction(() => /你已加入「Class 3B」。/.test(document.querySelector('.lb-notice')?.innerText ?? ''), { timeout: 8000 })
    check('中文 joined: announced as 你已加入「Class 3B」。', fake.groups.length === 1)
    await page.browserContext().close()
  }
  {
    const { page } = await open(ctx, '#join=ZZZZ2222', {}, { width: 320 }, { zh: true })
    await page.waitForSelector('.lb-invite', { timeout: 10000 })
    await page.click('.lb-invite button.primary')
    await page.waitForFunction(() => /失效/.test(document.querySelector('.lb-invite')?.innerText ?? ''), { timeout: 8000 })
    const words = await page.evaluate(englishLeft, { sel: '.lb-invite', names: FAKE_NAMES })
    check('中文 a dead invite link: a calm Chinese message and 好, no English left', words.length === 0 && (await page.$eval('.lb-invite button', (b) => b.textContent)) === '好', words.join(', '))
    await page.browserContext().close()
  }
  {
    const { page } = await open(ctx, `#join=${CODE}`, { leaderboard: false }, { width: 320 }, { zh: true })
    await page.waitForSelector('.lb-invite-note', { timeout: 8000 })
    const words = await page.evaluate(englishLeft, { sel: '.lb-invite-note', names: FAKE_NAMES })
    check('中文 Friends off: the invite notice and 關閉 are Chinese', words.length === 0 && (await page.$eval('.lb-invite-note button', (b) => b.textContent)) === '關閉', words.join(', '))
    await page.browserContext().close()
  }

  // ---- layout: 320 / 390, light / dark --------------------------------------------------------------------------------
  for (const [width, scheme] of [[320, 'light'], [390, 'light'], [320, 'dark'], [390, 'dark']]) {
    const a = await open(ctx, `#join=${CODE}`, { signedIn: false }, { width, height: 700, scheme })
    await a.page.waitForSelector('main.landing', { timeout: 8000 })
    await wait(250)
    check(`${width}px ${scheme}: sign-in screen with the invite banner fits`, await fits(a.page) && /You've been invited/.test(await text('main.landing')(a.page)))
    await a.page.screenshot({ path: resolve(ARTIFACTS, `invite-landing-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    await a.page.browserContext().close()
    const b = await open(ctx, `#join=${CODE}`, {}, { width, height: 700, scheme })
    await b.page.waitForSelector('.lb-invite', { timeout: 10000 })
    await wait(250)
    check(`${width}px ${scheme}: join card fits, buttons 44px, inside the viewport`, await fits(b.page) && await sizesOk(b.page, '.lb-invite button') && await b.page.$$eval('.lb-invite button', (bs) => bs.every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth })))
    await b.page.screenshot({ path: resolve(ARTIFACTS, `invite-card-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    await b.page.browserContext().close()
    const c = await open(ctx, `#join=${CODE}`, { customNames: true }, { width, height: 700, scheme })
    await c.page.waitForSelector('#lb-invite-nick', { timeout: 10000 })
    await c.page.type('#lb-invite-nick', ' with a rather long extra bit') // overflow check with problem text showing
    await c.page.click('.lb-invite .lb-avatar-toggle') // the expanded emoji grid must fit too
    await wait(250)
    check(`${width}px ${scheme}: card with the nickname field fits, controls 44px, inside the viewport`, await fits(c.page) && await sizesOk(c.page, '.lb-invite button, .lb-invite input') && await c.page.$$eval('.lb-invite button, .lb-invite input', (bs) => bs.every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth })))
    await c.page.screenshot({ path: resolve(ARTIFACTS, `invite-card-nick-${scheme}-${width}.png`), fullPage: true }).catch(() => {})
    await c.page.browserContext().close()
  }

  // Chrome logs every 4xx response as a console error; the fake's expected 400/401/404 answers are not app errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 40[014]/.test(errors[i])) errors.splice(i, 1)
  }
  check('invite suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
  await ctx.close()
}
