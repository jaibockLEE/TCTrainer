// Settings: a list of eight groups with a live one-line summary each, one short page per group (own heading, Back to the list,
// Escape / browser Back / tab tap all return), every control that used to sit on the one long page is still reachable (checklist),
// the deep links (Change goal, weekly goal, account, backup, help) land on the right page, the Replay-the-intro row, confirmation
// dialogs keep their focus behaviour, and the layout holds at 320/390 in light and dark and at 200% text. Accounts use the fake server
// from account.mjs (no Worker needed).
import { resolve } from 'node:path'
import { ARTIFACTS, ROOT, check, env, errors, nap, newPage, openSettings, settingsBack, wait } from './harness.mjs'
import { installFake } from './account.mjs'
import { headingOutline, smallTargets } from './a11y.mjs'
import { checkFits } from './overflow.mjs'
import { leftoverEnglish } from './zhSystem.mjs'

const TAG = 'SET'
const GROUPS = ['Account', 'Daily goal and reminders', 'Lessons and books', 'Sound and speech', 'Display', 'Language', 'Your data', 'Help and about']

/**
 * Every control label of the old single page, and the page it moved to. A label must be found on that page (and nowhere else).
 * The "Replay the intro" and "Help and guides" rows are checked on Help and about; account controls need a signed-in session (below).
 */
const CHECKLIST = {
  'Account': ['Email address', 'I am 13 or older', 'Send code', 'What we store'],
  'Daily goal and reminders': ['Daily goal', 'Weekly goal', 'Gentle', 'Custom', 'Reminders'],
  'Lessons and books': ['New words per day', 'Questions per practice session', 'Hearts in lessons', 'Writing practice in lessons', 'Number keys answer questions', 'Offline books'],
  'Sound and speech': [
    'Play audio when the answer is shown', 'Sound effects', 'Say the word or sentence after you answer', "Let other apps' audio keep playing",
    'Voice', 'Tone checking (Speaking)', 'Relaxed', 'Normal', 'Strict', 'Include full sentences in Speaking practice', 'Check words by voice', 'Reset voice calibration',
  ],
  'Display': ['Pronunciation guide', 'Pinyin', 'Zhuyin', 'Pinyin + Zhuyin', 'Color syllables by tone', 'Show XP and levels', 'Show weekly goal', 'Show mastery'],
  'Language': ['App language', 'English', '繁體中文（台灣）'],
  'Your data': ['Download a backup', 'Restore from a backup', 'Reset progress'],
  'Help and about': ['Help and guides', 'Replay the intro', 'Version'],
}
const SIGNED_IN_CONTROLS = ['Your devices', 'Sign out', 'Sign out of all devices', 'Export my data', 'Delete my account', 'Sync now']

async function boot(_ctx, { signedIn = false, accounts = true, width = 390, scheme = 'light', settings } = {}) {
  // A fresh browser context per page: sign-in markers in localStorage must not leak into the next scenario.
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: TAG, width, scheme })
  const close = page.close.bind(page)
  page.close = async () => { await close().catch(() => {}); await ctx.close().catch(() => {}) }
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  await page.evaluateOnNewDocument((signedIn) => {
    try {
      localStorage.setItem('tctrainer.landing', signedIn ? 'signed-in' : 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}')
      if (signedIn) localStorage.setItem('tctrainer.auth', JSON.stringify({ signedIn: true, emailMasked: 'j***@example.com', since: Date.now() }))
    } catch { /* ignore */ }
  }, signedIn)
  const fake = installFake(page, { accounts })
  if (signedIn) { fake.signedIn = true; fake.email = 'jay@example.com' }
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  if (settings) { await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), settings); await page.reload({ waitUntil: 'networkidle0' }) }
  await page.waitForSelector('nav.tabs', { timeout: 10000 })
  return { page, fake }
}

const rowsOf = (page) => page.$$eval('.settings-row', (rs) => rs.map((r) => ({
  title: r.querySelector('.settings-row-title')?.textContent, sub: r.querySelector('.settings-row-sub')?.textContent,
  h: Math.round(r.getBoundingClientRect().height), describedBy: r.getAttribute('aria-describedby'), subId: r.querySelector('.settings-row-sub')?.id,
})))
const pageText = (page) => page.$eval('.settings', (e) => e.innerText.replace(/\s+/g, ' '))
const focused = (page) => page.evaluate(() => ({ id: document.activeElement?.id, row: document.activeElement?.getAttribute('data-settings-row'), tag: document.activeElement?.tagName }))
const histClean = async (page) => { await wait(400); return page.evaluate(() => !history.state?.tctSettings) } // history.back() lands a moment later
const labelHas = (text, label) => new RegExp('(^|[^A-Za-z])' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Za-z]|$)').test(text)

export async function settings() {
  console.log('\n== Settings: list with live summaries, one page per group, every control reachable, deep links, layout ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- the list --------------------------------------------------------------------------------------------------
  {
    const { page } = await boot(ctx)
    await openSettings(page)
    const rows = await rowsOf(page)
    check('the list shows the eight groups in order', JSON.stringify(rows.map((r) => r.title)) === JSON.stringify(GROUPS), JSON.stringify(rows.map((r) => r.title)))
    const sub = Object.fromEntries(rows.map((r) => [r.title, r.sub]))
    check('each row has a live one-line summary of its current state', rows.length === 8 && rows.every((r) => (r.sub ?? '').length > 3), JSON.stringify(sub))
    check('summaries: Not signed in / Goal: 20 answers a day · Reminders off / Sound on · Speech check on / Pinyin',
      sub['Account'] === 'Not signed in' && sub['Daily goal and reminders'] === 'Goal: 20 answers a day · Reminders off' && /^Sound on · Speech check (on|off)$/.test(sub['Sound and speech']) && /^Pinyin · Tone colors on$/.test(sub['Display']) && /^10 new words a day · Hearts on$/.test(sub['Lessons and books']), JSON.stringify(sub))
    check('rows are real buttons in a list, 64px or taller, described by their summary, chevron hidden from screen readers',
      rows.every((r) => r.h >= 64 && r.describedBy === r.subId) && (await page.$$eval('ul.settings-rows > li > button.settings-row', (b) => b.length)) === 8 && (await page.$$eval('.settings-chev', (c) => c.every((x) => x.getAttribute('aria-hidden') === 'true'))))
    const ho = await page.evaluate(headingOutline)
    check('list: one h1 (the app title), h2 Settings, no skipped levels', ho.h1 === 1 && ho.jumps.length === 0 && ho.titles.includes('Settings'), JSON.stringify(ho))
    check('list: Settings is the current tab', (await page.$eval('nav.tabs [aria-current="page"]', (b) => b.textContent)) === 'Settings')
    check('list: no "For teachers" row (that page belongs to the teacher flow)', !rows.some((r) => /teacher/i.test(r.title ?? '')))
    await page.screenshot({ path: resolve(ARTIFACTS, 'settings-list-light-390.png') })

    // summaries are live: change a setting on its page, the list follows
    await openSettings(page, 'Daily goal and reminders')
    await page.select('#settings-daily-goal', '40')
    await settingsBack(page)
    check('changing the daily goal updates the list summary at once', (await rowsOf(page)).find((r) => r.title === 'Daily goal and reminders').sub === 'Goal: 40 answers a day · Reminders off')
    await openSettings(page, 'Sound and speech')
    await page.evaluate(() => [...document.querySelectorAll('label.radio')].find((l) => /^Sound effects/.test(l.textContent.trim())).querySelector('input').click())
    await settingsBack(page)
    check('turning sound effects off updates "Sound off"', /^Sound off · /.test((await rowsOf(page)).find((r) => r.title === 'Sound and speech').sub))
    await openSettings(page, 'Display')
    await page.evaluate(() => [...document.querySelectorAll('label.radio')].find((l) => /Pinyin \+ Zhuyin/.test(l.textContent)).querySelector('input').click())
    await settingsBack(page)
    check('choosing Pinyin + Zhuyin updates the Display summary', /^Pinyin \+ Zhuyin · /.test((await rowsOf(page)).find((r) => r.title === 'Display').sub))
    await page.close()
  }
  {
    const { page } = await boot(ctx, { signedIn: true })
    await openSettings(page)
    await page.waitForFunction(() => /Signed in as/.test(document.querySelector('[data-settings-row="account"] .settings-row-sub')?.textContent ?? ''), { timeout: 8000 })
    const s = (await rowsOf(page))[0].sub
    check('signed in: the Account summary says who (masked address)', /^Signed in as j\*\*\*@example\.com$/.test(s), s)
    await page.close()
  }
  {
    const { page } = await boot(ctx, { accounts: false })
    await openSettings(page)
    const titles = (await rowsOf(page)).map((r) => r.title)
    check('accounts off on the server: no Account row (seven rows)', JSON.stringify(titles) === JSON.stringify(GROUPS.slice(1)), JSON.stringify(titles))
    await page.close()
  }

  // ---- each page: opens, heading focus, Back / Escape / browser Back / tab tap ----------------------------------------
  {
    const { page } = await boot(ctx)
    for (const g of GROUPS) {
      await openSettings(page, g)
      const f = await focused(page)
      const ho = await page.evaluate(headingOutline)
      check(`${g}: opens as its own page with focus on the heading`, f.id === 'settings-page-h' && (await page.$eval('#settings-page-h', (h) => h.tagName === 'H2' && h.textContent)) === g, JSON.stringify(f))
      check(`${g}: one h1, h2 is the group name, no skipped levels`, ho.h1 === 1 && ho.jumps.length === 0 && ho.titles.includes(g), JSON.stringify(ho))
      check(`${g}: Settings stays the current tab`, (await page.$eval('nav.tabs [aria-current="page"]', (b) => b.textContent)) === 'Settings')
      const back = await page.$eval('.settings-back', (b) => ({ t: b.textContent, h: b.getBoundingClientRect().height }))
      check(`${g}: a clear Back button of 44px or more`, /Back to Settings/.test(back.t) && back.h >= 43.5, JSON.stringify(back))
      // UI Back: list, focus on the row we left, no leftover history entry
      await settingsBack(page)
      await nap(page, 100, 300)
      const fb = await focused(page)
      check(`${g}: Back returns to the list with focus on its row and no leftover history entry`, fb.row !== null && (await rowsOf(page)).find((r) => r.title === g) && (await page.evaluate((g) => document.activeElement?.querySelector('.settings-row-title')?.textContent === g, g)) && (await histClean(page)), JSON.stringify(fb))
    }
    // Escape
    await openSettings(page, 'Display')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.settings-home', { timeout: 4000 }).catch(() => {})
    check('Escape on a page returns to the list', !!(await page.$('.settings-home')))
    // browser / hardware Back
    await openSettings(page, 'Your data')
    const len0 = await page.evaluate(() => history.length)
    await page.goBack()
    await page.waitForSelector('.settings-home', { timeout: 4000 }).catch(() => {})
    check('browser Back from a page returns to the Settings list (and stays in the app)', !!(await page.$('.settings-home')) && page.url().startsWith(env.base), page.url())
    await page.goForward().catch(() => {})
    await nap(page, 100, 300)
    check('browser Forward does not reopen a page by surprise (no stuck entry)', !!(await page.$('.settings-home')) && len0 >= 1)
    await page.evaluate(() => history.replaceState(null, '')) // Forward lands on the old entry; start the next checks from a clean one
    // tab tap while on a page
    await openSettings(page, 'Lessons and books')
    await page.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Settings').click())
    await page.waitForSelector('.settings-home', { timeout: 4000 }).catch(() => {})
    check('tapping the Settings tab while on a page returns to the list, history clean', !!(await page.$('.settings-home')) && (await histClean(page)))
    // leaving to another tab from a page pops the entry as well
    await openSettings(page, 'Lessons and books')
    await page.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Progress').click())
    await page.waitForSelector('.progress-view', { timeout: 4000 })
    await nap(page, 200, 400)
    check('leaving a page through another tab leaves no stuck history entry', await histClean(page))
    // several round trips do not pile up entries
    const before = await page.evaluate(() => history.length)
    for (let i = 0; i < 3; i++) { await openSettings(page, 'Display'); await settingsBack(page); await nap(page, 80, 200) }
    check('three open/back round trips leave the history as it was', (await page.evaluate(() => history.length)) <= before + 1 && (await histClean(page)))
    await page.close()
  }

  // ---- checklist: every old control is on exactly the page it moved to -------------------------------------------------
  {
    const { page } = await boot(ctx)
    const seen = new Map()
    for (const g of GROUPS) {
      await openSettings(page, g)
      await nap(page, 100, 300)
      const t = await pageText(page)
      const missing = CHECKLIST[g].filter((l) => !labelHas(t, l))
      check(`${g}: every control moved here is reachable (${CHECKLIST[g].length} labels)`, missing.length === 0, `missing: ${missing.join(', ')} | ${t.slice(0, 200)}`)
      for (const l of CHECKLIST[g]) seen.set(l, [...(seen.get(l) ?? []), g])
    }
    // same word on two pages is fine for sub-words (Pinyin inside Pinyin + Zhuyin); the full control labels must be unique
    const dup = [...seen].filter(([l, gs]) => gs.length > 1).map(([l]) => l)
    check('no control is listed on two pages', dup.length === 0, dup.join(', '))
    const kinds = await (async () => {
      await openSettings(page, 'Daily goal and reminders')
      const sel = await page.$eval('#settings-daily-goal', (s) => s.tagName)
      const presets = await page.$$eval('.pv-preset[data-preset]', (b) => b.length)
      return { sel, presets }
    })()
    check('the weekly goal presets (moved from Progress) are on the Daily goal and reminders page', kinds.sel === 'SELECT' && kinds.presets === 4, JSON.stringify(kinds))
    await page.close()
  }
  {
    const { page } = await boot(ctx, { signedIn: true })
    await openSettings(page, 'Account')
    await page.waitForFunction(() => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''), { timeout: 8000 })
    const t = await pageText(page)
    const missing = SIGNED_IN_CONTROLS.filter((l) => !labelHas(t, l))
    check('Account (signed in): devices, sign out, sign out everywhere, export, delete and the sync chip are all there', missing.length === 0, `missing: ${missing.join(', ')}`)

    // confirmations keep their focus behaviour on the Your data page
    await openSettings(page, 'Your data')
    await (await page.$('input[type=file]')).uploadFile(resolve(ROOT, 'fixtures/old-backup.json'))
    await page.waitForSelector('.restore-confirm', { timeout: 5000 })
    await wait(700)
    const st = await page.evaluate(() => { const d = document.querySelector('.restore-confirm[role="dialog"]'); const r = d.getBoundingClientRect(); return { focus: document.activeElement === document.getElementById('restore-h'), inView: r.top >= 0 && r.top < innerHeight } })
    check('Restore a backup: the confirmation scrolls into view and focus is on its heading', st.focus && st.inView, JSON.stringify(st))
    await page.evaluate(() => [...document.querySelectorAll('.restore-confirm button')].find((b) => b.textContent === 'Cancel').click())
    check('Restore: Cancel puts focus back on the file chooser', await page.evaluate(() => document.activeElement?.type === 'file'))
    await page.evaluate(() => [...document.querySelectorAll('button.danger')].find((b) => b.textContent === 'Reset progress').click())
    await page.waitForSelector('#reset-h', { timeout: 4000 })
    await wait(700)
    check('Reset progress (signed in): the confirmation takes focus on its heading and is named by it', await page.evaluate(() => document.activeElement === document.getElementById('reset-h') && document.querySelector('.restore-confirm[role="dialog"]')?.getAttribute('aria-labelledby') === 'reset-h'))
    await page.evaluate(() => [...document.querySelectorAll('.restore-confirm button')].find((b) => b.textContent === 'Cancel').click())
    check('Reset: Cancel returns focus to Reset progress', await page.evaluate(() => document.activeElement?.textContent === 'Reset progress'))
    await page.close()
  }

  // ---- deep links ----------------------------------------------------------------------------------------------------
  {
    const { page } = await boot(ctx)
    const via = async (value) => {
      await page.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Study').click())
      await page.waitForSelector('.home[data-ready]', { timeout: 8000 })
      await page.evaluate((v) => sessionStorage.setItem('tct.settingsFocus', v), value)
      await page.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Settings').click())
      await nap(page, 300, 600)
      return page.evaluate(() => ({ h: document.querySelector('#settings-page-h')?.textContent ?? null, list: !!document.querySelector('.settings-home'), active: document.activeElement?.id || document.activeElement?.tagName, key: sessionStorage.getItem('tct.settingsFocus') }))
    }
    let r = await via('daily-goal')
    check("the 'daily-goal' hand-off opens Daily goal and reminders with the daily goal select focused, and clears the key", r.h === 'Daily goal and reminders' && r.active === 'settings-daily-goal' && r.key === null, JSON.stringify(r))
    r = await via('weekly-goal')
    check("'weekly-goal' opens Daily goal and reminders at the weekly goal", r.h === 'Daily goal and reminders' && r.active === 'settings-weekly-goal', JSON.stringify(r))
    r = await via('account')
    check("'account' opens the Account page", r.h === 'Account', JSON.stringify(r))
    r = await via('backup')
    check("'backup' opens Your data", r.h === 'Your data', JSON.stringify(r))
    r = await via('help')
    check("'help' opens Help and about", r.h === 'Help and about', JSON.stringify(r))
    r = await via('something-else')
    check('an unknown hand-off value opens the list', r.list && r.h === null, JSON.stringify(r))
    await page.close()
  }

  // ---- Help and about: Help and guides, Replay the intro, version ----------------------------------------------------------
  {
    const { page } = await boot(ctx)
    await openSettings(page, 'Help and about')
    const rows = await page.$$eval('.settings-page .settings-row-title', (t) => t.map((x) => x.textContent))
    check('Help and about: "Help and guides" is the first row, then "For teachers" (accounts on), then "Replay the intro"', JSON.stringify(rows) === JSON.stringify(['Help and guides', 'For teachers', 'Replay the intro']), JSON.stringify(rows))
    check('Help and about: shows the version', /Version \S+/.test(await pageText(page)))
    await page.evaluate(() => [...document.querySelectorAll('.settings-row')].find((r) => /Replay the intro/.test(r.textContent)).click())
    await page.waitForSelector('[role=dialog][data-screen="step-1"]', { timeout: 5000 })
    check('Replay the intro opens the same replay overlay as Help (dialog, step 1, no restore link)', !/Restore or sign in/.test(await page.$eval('[role=dialog]', (e) => e.innerText)))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 })
    await nap(page, 100, 200)
    check('Escape closes the replay, we stay on the page, and focus returns to the Replay row', await page.evaluate(() => document.querySelector('#settings-page-h')?.textContent === 'Help and about' && /Replay the intro/.test(document.activeElement?.textContent ?? '')))
    await page.evaluate(() => [...document.querySelectorAll('.settings-row')].find((r) => /Help and guides/.test(r.textContent)).click())
    await page.waitForSelector('section.help', { timeout: 6000 })
    check('Help and guides opens the Help page; the Settings tab stays highlighted', await page.evaluate(() => document.querySelector('nav.tabs button.active')?.textContent === 'Settings'))
    await page.evaluate(() => document.querySelector('.help-back').click())
    await page.waitForSelector('.settings-page-help', { timeout: 4000 })
    check('Back from Help returns to Help and about', true)
    await page.close()
  }

  // ---- App language: Display -> 繁體中文 restarts the app in Chinese (menus), and back to English ------------------------
  {
    const { page } = await boot(ctx)
    await openSettings(page, 'Language')
    const langs = await page.$$eval('input[name="ui-lang"]', (is) => is.map((i) => ({ id: i.dataset.uiLang, on: i.checked, label: i.closest('label')?.textContent?.trim() })))
    check('Language (its own Settings page, between Display and Your data) has the App language choice, English chosen at first', langs.length === 2 && langs[0].on && langs[0].label === 'English' && /繁體中文/.test(langs[1].label ?? ''), JSON.stringify(langs))
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('input[data-ui-lang="zh-TW"]')])
    await page.waitForSelector('nav.tabs', { timeout: 10000 })
    const zh = await page.evaluate(() => ({
      lang: document.documentElement.lang, tabs: [...document.querySelectorAll('nav.tabs button')].map((b) => b.textContent),
      study: [...document.querySelectorAll('.study-tab')].map((b) => b.textContent),
    }))
    check('choosing 繁體中文 restarts the app with Chinese tabs and <html lang="zh-Hant-TW">', zh.lang === 'zh-Hant-TW' && JSON.stringify(zh.tabs) === JSON.stringify(['學習', '進度', '工具', '設定']) && zh.study[0] === '今天', JSON.stringify(zh))
    await page.click('nav.tabs button:last-child')
    await page.waitForSelector('.settings-home', { timeout: 5000 })
    const zhRows = await rowsOf(page)
    check('the Settings list is in Chinese, with 語言 between 顯示 and 你的資料 naming the language', (await page.$eval('#settings-h', (e) => e.textContent)) === '設定' && zhRows.findIndex((r) => r.title === '語言') === zhRows.findIndex((r) => r.title === '顯示') + 1 && zhRows.some((r) => r.title === '語言' && /繁體中文/.test(r.sub ?? '')) && zhRows[zhRows.findIndex((r) => r.title === '語言') + 1]?.title === '你的資料', JSON.stringify(zhRows.map((r) => [r.title, r.sub])))
    await page.click('[data-settings-row="language"]')
    await page.waitForSelector('input[data-ui-lang="en"]', { timeout: 5000 })
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('input[data-ui-lang="en"]')])
    await page.waitForSelector('nav.tabs', { timeout: 10000 })
    const en = await page.evaluate(() => ({ lang: document.documentElement.lang, tabs: [...document.querySelectorAll('nav.tabs button')].map((b) => b.textContent) }))
    check('choosing English restarts the app in English again', en.lang === 'en' && en.tabs[0] === 'Study' && en.tabs.at(-1) === 'Settings', JSON.stringify(en))
    await page.close()
  }

  // ---- 繁體中文: Account, reminders, offline books, Your data and About have no English left; 320px fits --------------------
  for (const signedIn of [false, true]) {
    const { page } = await boot(ctx, { signedIn, width: 320, settings: { uiLang: 'zh-TW' } })
    const who = signedIn ? 'signed in' : 'signed out'
    for (const id of signedIn ? ['account', 'data'] : ['account', 'goals', 'lessons', 'data', 'help']) {
      await page.click('nav.tabs button:last-child')
      await page.waitForSelector('.settings-home', { timeout: 5000 })
      await page.click(`[data-settings-row="${id}"]`)
      await page.waitForSelector(`.settings-page-${id}`, { timeout: 5000 })
      let sel = '.settings'
      // Not interface text: project and licence names (Credits), the trademark note, the fake server's device names and address.
      const opts = { skip: ['.credit-link', '.acct-devices strong'], allow: ['DENSO WAVE INCORPORATED', 'iPhone, Safari', 'Windows, Chrome', 'example.com',
        // Proper names in Credits (the AnimCJK stroke data and its copyright line) and the English word the recogniser
        // wrote in the What's new example ("Zero ≈ jīròu") are quoted on purpose, not untranslated interface text.
        'Copyright 2016-2026 FM&SH', 'AnimCJK', 'Zero'] }
      if (id === 'account') {
        await page.waitForFunction((s) => (s ? /已登入/ : /電子郵件地址/).test(document.querySelector('section.account')?.innerText ?? ''), { timeout: 8000 }, signedIn).catch(() => {})
        if (signedIn) await page.waitForSelector('.acct-devices li', { timeout: 8000 }).catch(() => {})
      }
      if (id === 'goals') sel = '.settings fieldset.reminders'
      if (id === 'lessons') await page.waitForSelector('.offline-books li, .settings-page-lessons p.note', { timeout: 8000 }).catch(() => {})
      if (id === 'data' && signedIn) {
        await page.click('.settings-danger button.danger')
        await page.waitForSelector('#reset-h', { timeout: 5000 })
      }
      await page.evaluate(() => document.querySelectorAll('.settings details').forEach((d) => { d.open = true }))
      await nap(page, 100, 250)
      const left = await leftoverEnglish(page, sel, opts)
      const head = await page.$eval('#settings-page-h', (e) => e.textContent)
      check(`繁體中文 (${who}) ${id}: Chinese heading and no English left`, /[一-鿿]/.test(head ?? '') && left.length === 0, `${head} | ${left.join(' ')}`)
      await checkFits(check, `繁體中文 (${who}) 320px ${id}: no sideways scroll`, page)
      await page.screenshot({ path: resolve(ARTIFACTS, `settings-zh-${id}${signedIn ? '-signedin' : ''}-320.png`) })
      if (id === 'data' && signedIn) await page.evaluate(() => [...document.querySelectorAll('.restore-confirm button')].at(-1)?.click())
    }
    await page.close()
  }

  // ---- layout: 320 / 390, light / dark, 200% text; targets, overflow, headings ------------------------------------------------
  for (const [width, scheme, zoom] of [[320, 'light', false], [390, 'light', false], [320, 'dark', false], [390, 'dark', false], [390, 'light', true], [320, 'light', true]]) {
    const { page } = await boot(ctx, { width, scheme, signedIn: true })
    if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    const label = `${width}px ${scheme}${zoom ? ' 200% text' : ''}`
    for (const g of ['list', ...GROUPS]) {
      if (g === 'list') await openSettings(page); else await openSettings(page, g)
      await nap(page, 100, 250)
      if (g === 'Account') await page.waitForFunction(() => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''), { timeout: 8000 }).catch(() => {})
      await checkFits(check, `${label} ${g}: no sideways scroll`, page)
      const small = await page.evaluate(smallTargets, zoom ? 24 : 44, '.settings')
      check(`${label} ${g}: every control is a ${zoom ? 24 : 44}px target`, small.length === 0, small.slice(0, 5).join(' | '))
      if (g !== 'list') {
        const h = await page.evaluate(headingOutline)
        check(`${label} ${g}: heading outline in order`, h.h1 === 1 && h.jumps.length === 0, JSON.stringify(h))
      }
      if (!zoom && width === 390) await page.screenshot({ path: resolve(ARTIFACTS, `settings-${g === 'list' ? 'list' : g.split(' ')[0].toLowerCase()}-${scheme}-390.png`) })
    }
    await page.close()
  }

  // The fake server answers 401 for "not signed in"; the browser logs that as a console error, which is expected here.
  for (let i = errors.length - 1; i >= errors0; i--) if (/status of 401/.test(errors[i])) errors.splice(i, 1)
  check('no console or page errors during the Settings checks', errors.length === errors0, errors.slice(errors0).join(' | ').slice(0, 300))
  await ctx.close()
}
