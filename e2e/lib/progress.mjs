// Progress screen and weekly goal: 8-week chart + table, level bar, goal presets, Home weekly card,
// "Turn off", the Show weekly goal setting, 320px/390px layout and light/dark screenshots.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, exists, newPage, openSettings, text, wait } from './harness.mjs'

const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `progress-${name}.png`), fullPage: true })
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/**
 * English words (3+ letters) left in a part of the screen, in its text and its labels (aria-label, title, aria-valuetext,
 * placeholder, alt). `drop` removes lesson content first (English titles and meanings, pinyin, anything marked with a lang).
 * "XP", "TC Trainer" and "TOCFL" are allowed (the CEFR codes A1 to C1 are too short to count).
 */
const leftoverEnglish = (page, sel, drop = '') => page.evaluate((sel, drop, titles) => {
  const roots = [...document.querySelectorAll(sel)]
  if (!roots.length) return [`(nothing matches ${sel})`]
  const out = []
  for (const root of roots) {
    const c = root.cloneNode(true)
    c.querySelectorAll(`[lang], .reading, .pinyin${drop ? `, ${drop}` : ''}`).forEach((e) => e.remove())
    const attrs = [...c.querySelectorAll('*'), c].flatMap((e) => ['aria-label', 'title', 'aria-valuetext', 'placeholder', 'alt'].map((a) => e.getAttribute(a) ?? ''))
    let all = `${c.textContent} ${attrs.join(' ')}`.replace(/\bXP\b|TC Trainer|TOCFL/g, ' ')
    for (const t of titles) all = all.split(t).join(' ')
    out.push(...(all.match(/[A-Za-z]{3,}/g) ?? []))
  }
  return [...new Set(out)]
}, sel, drop, env.index.map((e) => e.title?.en).filter(Boolean).sort((a, b) => b.length - a.length))
/** Lesson content shown on the Study strip: English lesson titles. */
const CONTENT = '.continue-title, .practice-text small, .lb-focus-name .note'

/** Writes day records into the app's own database: `rows` is [{ ago: days before today, xp }]. */
async function seedDays(page, rows) {
  await page.evaluate((rows) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction('days', 'readwrite')
      const store = tx.objectStore('days')
      store.clear()
      for (const { ago, xp } of rows) {
        const d = new Date(); d.setDate(d.getDate() - ago)
        const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        store.put({ date, answers: {}, finished: [], xp })
      }
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), rows)
}

/** Today plus a day or two in each of the 7 earlier weeks (so every bar differs). */
const HISTORY = [
  { ago: 0, xp: 300 },
  ...[7, 14, 21, 28, 35, 42, 49].flatMap((ago, i) => [{ ago: ago + 1, xp: 150 + i * 60 }, { ago: ago + 3, xp: 200 + i * 40 }]),
]

const load = async (page) => {
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await wait(500)
}
const reloadWith = async (page, rows, settings) => {
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), settings ?? {})
  await seedDays(page, rows)
  await load(page)
}
/** Taps a bottom tab by its label (a DOM click: the bar is fixed, so scrolling it into view is meaningless). */
const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const openProgress = async (page) => {
  await tab(page, 'Progress')
  await page.waitForSelector('.progress-view', { timeout: 5000 })
  await page.waitForSelector('[data-chart="weeks"]', { timeout: 5000 }).catch(() => {})
  await wait(1200)
}
const goHome = async (page) => {
  await tab(page, 'Study')
  await page.waitForSelector('.home[data-ready]', { timeout: 5000 })
  await wait(600)
}
const clickIn = (page, sel, t) => page.evaluate((sel, t) => {
  const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(t))
  b?.scrollIntoView({ block: 'center' }); b?.click(); return !!b
}, sel, t)

export async function progress() {
  console.log('\n== Progress: XP box, chart, table, goal presets, Home weekly part ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'PR' })
  await load(page)
  await reloadWith(page, HISTORY, {})

  // ---- Home: the one-time prompt, then the tab ------------------------------------------
  const tabs = await page.$$eval('.tabs button', (b) => b.map((x) => x.textContent))
  check('bottom tabs are Study | Progress | Tools | Settings', JSON.stringify(tabs) === JSON.stringify(['Study', 'Progress', 'Tools', 'Settings']), JSON.stringify(tabs))
  const box = await text(page, '.xp-card')
  check('Home XP box: no goal yet, so a calm "No goal set" line with a way to set one (no popup card, no pressure)', /This week 300 XP/.test(box ?? '') && /No goal set/.test(box ?? '') && /Set a goal/.test(box ?? '') && !/lose|lost|miss|streak|expire|hurry|ends in|last chance/i.test(box ?? '') && !(await exists(page, '.weekly-card, .weekly-prompt')), box ?? '')
  await snap(page, 'home-prompt-light-390')

  await openProgress(page)
  check('Progress tab is marked active', await page.$eval('.tabs button.active', (b) => b.textContent === 'Progress').catch(() => false))
  const lvl = await page.$eval('.progress-view .xp-ring', (e) => ({ max: Number(e.getAttribute('aria-valuemax')), now: Number(e.getAttribute('aria-valuenow')), t: e.getAttribute('aria-valuetext'), role: e.getAttribute('role'), num: e.querySelector('.xp-ring-num')?.textContent })).catch(() => null)
  check('level ring is a progressbar with a spoken label like "Level 13, 390 XP to level 14"', !!lvl && lvl.role === 'progressbar' && lvl.max > 0 && lvl.now >= 0 && /^Level \d+, \d+ XP to level \d+$/.test(lvl.t ?? '') && /^\d+$/.test(lvl.num ?? ''), JSON.stringify(lvl))
  check('Progress has no page title and the XP box (all bars) is the first thing on it', await page.evaluate(() => !document.querySelector('.progress-view h2:not(.pv-h)') && document.querySelector('.progress-view').firstElementChild?.classList.contains('xp-card') && document.querySelectorAll('.progress-view .xp-card').length === 1 && !!document.querySelector('.progress-view .xp-week [role="progressbar"]')))
  const view = (await text(page, '.progress-view')) ?? ''
  check('lifetime XP and personal bests are shown', /Lifetime XP/.test(view) && /Best day/.test(view) && /Best week/.test(view), view.slice(0, 300))
  const order = await page.$$eval('.pv-scroll > section', (s) => s.map((e) => e.getAttribute('aria-labelledby')))
  check('the TOCFL levels card sits between Personal bests and Mastery', order.indexOf('pv-tocfl') === order.indexOf('pv-bests') + 1 && order.indexOf('pv-mastery') === order.indexOf('pv-tocfl') + 1 && order.indexOf('pv-bests') >= 0, JSON.stringify(order))
  const tocfl = await page.$eval('[data-section="tocfl"]', (s) => ({ line: s.querySelector('[data-testid="tocfl-line"]').textContent, next: s.querySelector('[data-testid="tocfl-next"]').textContent, min: s.querySelector('[role="progressbar"]').getAttribute('aria-valuemin'), max: s.querySelector('[role="progressbar"]').getAttribute('aria-valuemax'), now: s.querySelector('[role="progressbar"]').getAttribute('aria-valuenow') })).catch(() => null)
  check('with no words learned, TOCFL reads "0 words known" and aims at Novice 1 (160 words) on a 0 to 160 bar', !!tocfl && tocfl.line === '0 words known' && tocfl.next === 'Next: Novice 1 at 160 words (160 to go)' && tocfl.min === '0' && tocfl.max === '160' && tocfl.now === '0', JSON.stringify(tocfl))
  const rects = await page.$$eval('[data-chart="weeks"] rect.pv-bar', (r) => r.length)
  check('8-week chart has 8 bars', rects === 8, String(rects))
  const rows = await page.$$eval('table[data-table="weeks"] tbody tr', (r) => r.length)
  check('data table fallback has 8 rows', rows === 8, String(rows))
  check('exactly one bar is the current week, labelled Now', (await page.$$eval('[data-chart="weeks"] rect.pv-bar.current', (r) => r.length)) === 1 && /Now/.test(await page.$eval('[data-chart="weeks"]', (e) => e.textContent)))
  const ticks = await page.$$eval('[data-chart="weeks"] text.pv-tick', (t) => t.map((x) => x.textContent))
  check('chart has axis tick labels starting at 0', ticks.includes('0'), ticks.join(','))
  check('chart has an accessible name and the table is visually hidden', !!(await page.$eval('[data-chart="weeks"]', (e) => e.getAttribute('aria-label'))) && (await page.$eval('table[data-table="weeks"]', (t) => t.parentElement.getBoundingClientRect().width <= 2)))
  check('no goal line before a goal exists', !(await exists(page, '[data-chart="weeks"] .pv-goal-rule')))
  // The suggestion is the median of the last 4 completed non-empty weeks (to the nearest 50). The seeded days fall into different weeks
  // depending on the weekday, so work out what the app should show today: a highlighted preset when that median equals one of them, else a "would suit you" line.
  const weekTotals = new Map()
  for (const h of HISTORY) {
    const d = new Date(); d.setDate(d.getDate() - h.ago)
    const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    const k = mon.getFullYear() * 10000 + (mon.getMonth() + 1) * 100 + mon.getDate()
    weekTotals.set(k, (weekTotals.get(k) ?? 0) + h.xp)
  }
  const now0 = new Date(); const thisMon = new Date(now0); thisMon.setDate(now0.getDate() - ((now0.getDay() + 6) % 7))
  const thisKey = thisMon.getFullYear() * 10000 + (thisMon.getMonth() + 1) * 100 + thisMon.getDate()
  const done = [...weekTotals].filter(([k, xp]) => k < thisKey && xp > 0).sort((a, b) => a[0] - b[0]).slice(-4).map(([, xp]) => xp).sort((a, b) => a - b)
  const med = done.length % 2 ? done[done.length >> 1] : (done[done.length / 2 - 1] + done[done.length / 2]) / 2
  const sugg = done.length ? Math.min(3000, Math.max(300, Math.round(med / 50) * 50)) : 500
  const wantsHighlight = [500, 900, 1400].includes(sugg)
  check('past-self chart is drawn with a usual-week line', (await exists(page, '[data-chart="compare"] .pv-line.usual')) && /by this day you usually have/.test(view), view.slice(0, 400))
  check('pace label is one of the neutral labels', /Warming up|On pace|Beating your usual/.test(view))
  // The seeded days sit 8+ days back, so on a Monday (browser-local, weeks start Monday) last week has no XP and no recap is right.
  const sinceMonday = (new Date().getDay() + 6) % 7
  const lastWeekHasXp = HISTORY.some((h) => h.ago >= sinceMonday + 1 && h.ago <= sinceMonday + 7)
  check(lastWeekHasXp ? 'recap of last week is shown' : 'no recap when last week had no XP (Monday)', /Last week: [\d,]+ XP/.test(view) === lastWeekHasXp, view.slice(0, 400))
  check('no red/negative or pressure wording on Progress', !/lose|lost|missed|behind|streak|expire|hurry|ends in|falling/i.test(view), view)
  await snap(page, 'screen-light-390')

  // ---- choose a preset: Progress and Home show it ----------------------------------------
  // ---- the weekly goal picker lives in Settings > Daily goal and reminders; Progress links to it ----------
  check('Progress has no preset picker, only a "Set a weekly goal" link', !(await exists(page, '.pv-presets')) && /Set a weekly goal/.test((await text(page, '.pv-goal-change')) ?? ''))
  await page.click('.pv-goal-change')
  await page.waitForSelector('#settings-weekly-goal', { timeout: 5000 })
  await wait(300)
  check('"Set a weekly goal" opens Settings > Daily goal and reminders with the weekly goal in view', await page.evaluate(() => document.querySelector('#settings-page-h')?.textContent === 'Daily goal and reminders' && document.activeElement?.id === 'settings-weekly-goal'))
  await page.waitForSelector('.pv-preset[data-preset]', { timeout: 5000 })
  const view2 = (await text(page, '.settings')) ?? ''
  const hasHighlight = await exists(page, '.pv-preset.suggested')
  const hasLine = /would suit you/.test(view2)
  check('with no goal, all three presets show and the suggestion is shown (highlighted preset or "would suit you" line)',
    (await page.$$eval('.pv-preset[data-preset]', (b) => b.length)) === 4 && (wantsHighlight ? hasHighlight : hasLine && !hasHighlight), `suggestion ${sugg}, highlight ${hasHighlight}, line ${hasLine}, presets ${await page.$$eval('.pv-preset[data-preset]', (b) => b.map((x) => x.dataset.preset).join(','))}`)
  await page.click('.pv-preset[data-preset="gentle"]')
  await wait(300)
  check('chosen preset is pressed', (await page.$eval('.pv-preset[data-preset="gentle"]', (b) => b.getAttribute('aria-pressed'))) === 'true')
  await openProgress(page)
  const goalLine = await text(page, '[data-testid="pv-goal-line"]')
  check('Gentle sets a 500 XP goal', /This week 300 \/ 500 XP/.test(goalLine ?? ''), goalLine ?? '')
  check('goal line now drawn on the chart', await exists(page, '[data-chart="weeks"] .pv-goal-rule'))
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).weeklyXpGoal)
  check('goal is saved in settings', stored === 500, String(stored))
  await snap(page, 'screen-goal-light-390')
  await goHome(page)
  const card = await text(page, '.xp-card')
  check('Home XP box shows "This week 300 / 500 XP"', /This week 300 \/ 500 XP/.test(card ?? ''), card ?? '')
  check('the XP box leads Home and holds both the ring and the weekly bar (one copy)', await page.evaluate(() => document.querySelector('#study-panel-today')?.firstElementChild?.classList.contains('xp-card') && document.querySelectorAll('.xp-card').length === 1 && !!document.querySelector('.xp-card .xp-ring') && !document.querySelector('.weekly-card')))
  check('weekly part has a progressbar with a spoken value', /300 of 500 XP this week/.test((await page.$eval('.xp-week [role="progressbar"]', (e) => e.getAttribute('aria-valuetext')).catch(() => '')) ?? ''))
  await snap(page, 'home-weekly-light-390')
  await openSettings(page, 'Daily goal and reminders')
  await page.waitForSelector('.pv-preset[data-preset]', { timeout: 5000 })

  // ---- custom goal, then Turn off -----------------------------------------------------------
  await page.click('.pv-preset[data-preset="custom"]')
  await page.$eval('.pv-custom input', (i) => { i.focus() })
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control')
  await page.keyboard.type('730')
  await clickIn(page, '.pv-custom button', 'Set goal')
  await wait(300)
  const custom = await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).weeklyXpGoal)
  check('a custom goal of 730 snaps to a step of 50 (750)', custom === 750, String(custom))
  await clickIn(page, '.pv-goal-actions button', 'Turn off')
  await wait(300)
  const off = await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).weeklyXpGoal)
  check('"Turn off" clears the goal', off === null || off === undefined, String(off))
  await goHome(page)
  check('Home no longer shows a goal figure', !/\/ \d/.test((await text(page, '.xp-card')) ?? ''))

  // ---- "Set a goal" on Home opens Progress ---------------------------------------------------
  await clickIn(page, '.xp-card button', 'Set a goal')
  await page.waitForSelector('.progress-view', { timeout: 3000 }).catch(() => {})
  check('"Set a goal" in the XP box opens the Progress tab', await exists(page, '.progress-view') && await exists(page, '.pv-goal-change'))
  await goHome(page)

  // ---- goal met: one calm line ---------------------------------------------------
  await reloadWith(page, [{ ago: 0, xp: 600 }, ...HISTORY.slice(1)], { weeklyXpGoal: 500 })
  const met = await text(page, '.xp-card')
  check('goal met: the XP box says "Weekly goal met" with a full bar', /Weekly goal met/.test(met ?? '') && (await page.$eval('.xp-week [role="progressbar"]', (e) => e.getAttribute('aria-valuenow') === e.getAttribute('aria-valuemax'))), met ?? '')
  await snap(page, 'home-goal-met-light-390')
  await openProgress(page)
  check('Progress also says "Weekly goal met"', /Weekly goal met/.test((await text(page, '[data-testid="pv-goal-line"]')) ?? ''))

  // ---- Show weekly goal setting --------------------------------------------------------------
  await openSettings(page, 'Display')
  await page.waitForFunction(() => [...document.querySelectorAll('label')].some((l) => /Show weekly goal/.test(l.textContent)), { timeout: 5000 })
  const wk = () => page.evaluateHandle(() => [...document.querySelectorAll('label')].find((l) => /Show weekly goal/.test(l.textContent)).querySelector('input'))
  check('"Show weekly goal" is on by default', await (await wk()).evaluate((i) => i.checked))
  await (await wk()).evaluate((i) => i.click())
  await goHome(page)
  check('with "Show weekly goal" off, the XP box keeps the level ring but has no weekly bar', !(await exists(page, '.xp-week')) && (await exists(page, '.xp-card .xp-ring')))
  await openProgress(page)
  check('with it off, Progress has no goal section but keeps the level and chart', !(await exists(page, '#pv-goal')) && (await exists(page, '[data-chart="weeks"]')) && !(await exists(page, '.pv-goal-rule')))

  // ---- Show XP off: short note ---------------------------------------------------------------
  await reloadWith(page, HISTORY, { showXp: false })
  await tab(page, 'Progress')
  await page.waitForSelector('.progress-view', { timeout: 3000 })
  const hidden = await text(page, '.progress-view')
  check('with XP hidden, Progress shows a short note and no chart', /hidden/.test(hidden ?? '') && !(await exists(page, '[data-chart="weeks"]')), hidden ?? '')
  check('with XP hidden, Home has no XP box', await (async () => { await goHome(page); return !(await exists(page, '.xp-week')) && !(await exists(page, '.xp-card')) })())

  // ---- layout, light and dark, 390 and 320 ------------------------------------------------------
  await ctx.close()
  for (const [w, h] of [[390, 844], [320, 640]]) {
    for (const scheme of ['light', 'dark']) {
      const c = await env.browser.createBrowserContext()
      const p = await newPage(c, { tag: `PR${w}${scheme}`, width: w, height: h, scheme })
      await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
      await reloadWith(p, HISTORY, { weeklyXpGoal: 900 })
      check(`no horizontal overflow on Home at ${w}px (${scheme}, goal set)`, await noOverflow(p))
      if (w === 320) await snap(p, `home-weekly-${scheme}-320`)
      check(`Home at ${w}px (${scheme}): ring and weekly bar share a row inside the box`, await p.evaluate(() => { const b = document.querySelector('.xp-card').getBoundingClientRect(); const r = document.querySelector('.xp-ring').getBoundingClientRect(); const t = document.querySelector('.xp-week .xp-track').getBoundingClientRect(); return r.left >= b.left && t.right <= b.right + 1 && t.left >= r.right - 1 && t.width > 60 }))
      await openProgress(p)
      check(`no horizontal overflow on Progress at ${w}px (${scheme})`, await noOverflow(p))
      const clear = await p.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        const last = document.querySelector('.progress-view').lastElementChild.getBoundingClientRect()
        return { bottom: Math.round(last.bottom), tabsTop: Math.round(document.querySelector('nav.tabs').getBoundingClientRect().top) }
      })
      check(`Progress end clears the tab bar at ${w}px (${scheme})`, clear.bottom <= clear.tabsTop, JSON.stringify(clear))
      await p.evaluate(() => window.scrollTo(0, 0))
      await snap(p, `screen-${scheme}-${w}`)
      await c.close()
    }
  }

  // ---- 繁體中文: the XP box, the Study strip, Progress (bests, mastery, goal, both charts and their tables) and the goal picker ----
  for (const [w, h] of [[390, 844], [320, 640]]) {
    const c = await env.browser.createBrowserContext()
    const p = await newPage(c, { tag: `PRzh${w}`, width: w, height: h })
    await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await reloadWith(p, HISTORY, { weeklyXpGoal: 900, uiLang: 'zh-TW' })
    const box = (await text(p, '.xp-card')) ?? ''
    check(`zh ${w}px: the XP box is in Chinese (本週 ... / 900 XP, the rank and "再 ... XP 升到第 ... 級")`, /本週 [\d,]+ \/ 900 XP/.test(box) && /再 [\d,]+ XP 升到第 \d+ 級/.test(box), box)
    const home = await leftoverEnglish(p, '#study-panel-today', CONTENT)
    check(`zh ${w}px: no English left on Study > Today`, home.length === 0, home.join(' '))
    check(`zh ${w}px: no horizontal overflow on Study > Today`, await noOverflow(p))
    if (w === 320) await snap(p, 'zh-home-320')
    await tab(p, '進度')
    await p.waitForSelector('.progress-view', { timeout: 5000 })
    await p.waitForSelector('[data-chart="weeks"]', { timeout: 5000 }).catch(() => {})
    await wait(1200)
    const heads = await p.$$eval('.progress-view .pv-h', (hs) => hs.map((x) => x.textContent))
    check(`zh ${w}px: Progress headings are Chinese (個人最佳紀錄, 熟練度, 每週目標 ...)`, ['個人最佳紀錄', '熟練度', '每週目標'].every((t) => heads.includes(t)), heads.join(' | '))
    const view = (await text(p, '.progress-view')) ?? ''
    check(`zh ${w}px: Progress shows 最佳單日 / 最佳單週, 第 N 冊 and Chinese dates`, /最佳單日/.test(view) && /最佳單週/.test(view) && /第 1 冊/.test(view) && /\d+月\d+日/.test(view), view.slice(0, 300))
    const prog = await leftoverEnglish(p, '.progress-view')
    check(`zh ${w}px: no English left on Progress (text, chart labels, hidden tables)`, prog.length === 0, prog.join(' '))
    check(`zh ${w}px: no horizontal overflow on Progress`, await noOverflow(p))
    await snap(p, `zh-progress-${w}`)
    await p.click('.pv-goal-change')
    await p.waitForSelector('#settings-weekly-goal .pv-preset', { timeout: 5000 })
    const picker = await leftoverEnglish(p, '#settings-weekly-goal')
    check(`zh ${w}px: the weekly goal picker in Settings is Chinese`, picker.length === 0, picker.join(' '))
    await c.close()
  }
}
