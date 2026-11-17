// Mastery display: lesson page (badge, level pips, refresh chip), Home (mini percent, suggestion line, Continue still
// reachable), Progress (per-book bars, histogram, tables), the "Show mastery" setting, 320/390 layout in light and dark.
// Seeds the app's own IndexedDB (`mastery` and `cards`), then reloads.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, check, env, exists, newPage, openLessonPage, openSettings, text, wait, studyTab } from './harness.mjs'
import { leftoverEnglish } from './zhSystem.mjs'

const WORDS = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
const study = (book, lesson) => WORDS.filter((w) => w.book === book && w.lesson === lesson && !w.repeatOf)
const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `mastery-${name}.png`), fullPage: true })
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/** Lesson 4-3: six words at each of levels 5..1 and the rest New (50%). Lesson 4-4: all Mastered. Lesson 1-1: two words started. */
function buildRows() {
  const rows = []
  const l43 = study(4, 3)
  l43.forEach((w, i) => { const level = 5 - Math.floor(i / 6); if (level >= 1) rows.push([w.id, level]) })
  for (const w of study(4, 4)) rows.push([w.id, 5])
  const l11 = study(1, 1)
  rows.push([l11[0].id, 1], [l11[1].id, 2])
  return { rows, l43, l11 }
}
const EXPECT = (() => {
  const { rows } = buildRows()
  const counts = [0, 0, 0, 0, 0, 0]
  for (const [, l] of rows) counts[l]++
  const seeded = new Set(rows.map(([id]) => id))
  counts[0] = WORDS.filter((w) => !w.repeatOf).length - seeded.size
  return counts
})()

async function seed(page, rows, refreshWordId) {
  await page.evaluate((rows, refreshWordId) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(['mastery', 'cards'], 'readwrite')
      const m = tx.objectStore('mastery')
      m.clear()
      for (const [id, level] of rows) m.put({ key: `w:${id}`, kind: 'word', level, lastGainDay: '2026-01-01', passDays: [], updatedAt: Date.now() })
      if (refreshWordId) {
        // A Review card last seen 90 days ago with a short memory: well under 80% retrievable.
        const ago = (d) => new Date(Date.now() - d * 86400000)
        tx.objectStore('cards').put({
          id: `${refreshWordId}:recognition`, wordId: refreshWordId, skill: 'recognition', introduced: '2026-01-01',
          due: ago(80), stability: 4, difficulty: 5, elapsed_days: 90, scheduled_days: 10, reps: 3, lapses: 0, learning_steps: 0, state: 2, last_review: ago(90),
        })
      }
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), rows, refreshWordId)
}

const setSettings = (page, s) => page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), s)
const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)

async function fresh(page, settings) {
  const { rows, l43 } = buildRows()
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await setSettings(page, settings)
  await seed(page, rows, l43[12].id)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await page.waitForSelector('.carousel-continue', { timeout: 8000 }).catch(() => {})
  await wait(600)
}

const rowFor = (page, book, lesson) => page.evaluate((book, lesson) => {
  const cb = document.querySelector(`input[aria-label="Study Book ${book} lesson ${lesson}"]`)
  const li = cb?.closest('li')
  const mini = li?.querySelector('[data-mastery-mini]')
  return li ? { mini: mini?.getAttribute('aria-label') ?? null, text: mini?.textContent ?? null, width: Math.round(li.getBoundingClientRect().width) } : null
}, book, lesson)

async function openProgress(page) {
  await tab(page, 'Progress')
  await page.waitForSelector('.progress-view', { timeout: 5000 })
  await wait(800)
}

export async function mastery() {
  console.log('\n== Mastery: lesson page, Home, Progress, setting, layout ==')
  const { l43 } = buildRows()
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'MA' })
  await fresh(page, { dailyGoal: 40 })

  // ---- Home ---------------------------------------------------------------------------------
  const r43 = await rowFor(page, 4, 3)
  const r44 = await rowFor(page, 4, 4)
  const r11 = await rowFor(page, 1, 1)
  check('Home lesson row 4-3 shows a mini mastery percent of 50%', r43?.text === '50%' && r43.mini === 'Mastery 50 percent', JSON.stringify(r43))
  check('Home lesson row 4-4 shows 100% with the Mastered state', /100%/.test(r44?.text ?? '') && /Mastered/.test(r44?.mini ?? ''), JSON.stringify(r44))
  check('Home lesson row 1-1 shows a small percent for two started words', /^\d+%$/.test(r11?.text ?? '') && Number.parseInt(r11.text) < 10, JSON.stringify(r11))
  // The bar in a lesson row is the same size for every row, with or without a mastery percent or badge and with either Guided label.
  await studyTab(page, 'lessons')
  const bars = await page.evaluate(() => {
    document.querySelectorAll('details.book').forEach((d) => { d.open = true })
    return [...document.querySelectorAll('.lesson-list li')].map((li) => {
      const r = li.querySelector('.progress').getBoundingClientRect()
      return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, mini: !!li.querySelector('[data-mastery-mini]'), guided: li.querySelector('.lesson-guided')?.textContent ?? '' }
    })
  })
  const widths = new Set(bars.map((b) => b.w)), heights = new Set(bars.map((b) => b.h))
  check('lesson-row bars have the same width and height in every row, whatever badge the row shows', bars.length > 20 && widths.size === 1 && heights.size === 1 && [...widths][0] > 40 && bars.some((b) => b.mini) && bars.some((b) => !b.mini), JSON.stringify([...widths]) + JSON.stringify([...heights]) + ` rows=${bars.length}`)
  await studyTab(page, 'today')
  check('lesson-row bars are the same size with the "Do again" label too', new Set(bars.filter((b) => /Do again/.test(b.guided)).map((b) => b.w)).size <= 1)
  const where = (await text(page, '.continue-slide .continue-where')) ?? ''
  const suggest = (await text(page, '[data-testid="mastery-suggestion"]')) ?? ''
  const target = /Book (\d+) · Lesson (\d+)/.exec(where)
  check('Home shows one calm suggestion line for a started lesson that is not the Continue target',
    /^Strengthen Lesson \d+ in Book \d+ \(\d+% mastered\)$/.test(suggest.trim()) && !suggest.includes(`Lesson ${target?.[2]} in Book ${target?.[1]} (`), `${where} => ${suggest}`)
  check('the suggestion names the lowest-mastery candidate (not the Mastered lesson)', /Lesson 3 in Book 4 \(50% mastered\)/.test(suggest) || (target?.[1] === '4' && target?.[2] === '3' && /Lesson 1 in Book 1/.test(suggest)), suggest)
  check('no pressure or loss wording in the suggestion', !/overdue|lose|lost|behind|streak|hurry|expire|falling/i.test(suggest))
  const cover = await page.evaluate(() => {
    const b = document.querySelector('.carousel-continue')
    if (!b) return null
    window.scrollTo(0, 0)
    const r = b.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const tabs = document.querySelector('nav.tabs').getBoundingClientRect()
    return { bottom: Math.round(r.bottom), tabsTop: Math.round(tabs.top), hit: at === b || b.contains(at) }
  })
  check('with the suggestion shown, Continue is above the tab bar and hit-testable at 390x844', !!cover && cover.hit && cover.bottom <= cover.tabsTop, JSON.stringify(cover))
  check('no horizontal overflow on Home at 390px', await noOverflow(page))
  check('the suggestion lives in the continue slide of the strip (the Guided lessons panel is gone)', await page.evaluate(() => !!document.querySelector('.continue-slide [data-testid="mastery-suggestion"]') && !document.querySelector('.guided-panel')))
  await snap(page, 'home-light-390')
  // On a phone the suggestion can sit under the fixed tab bar until scrolled; a student scrolls it clear first.
  await page.$eval('[data-testid="mastery-suggestion"] button', (b) => b.scrollIntoView({ block: 'center' }))
  await page.click('[data-testid="mastery-suggestion"] button')
  await page.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('tapping the suggestion opens that lesson\'s guided run', await exists(page, '.guided-app'))

  // ---- Lesson page --------------------------------------------------------------------------
  await openLessonPage(page, 4, 3)
  const badge = await page.$eval('[data-mastery-badge]', (e) => ({ label: e.getAttribute('aria-label'), role: e.getAttribute('role'), text: e.textContent })).catch(() => null)
  check('lesson page shows "Mastery 50%" with an accessible name', badge?.text.includes('Mastery 50%') && badge.role === 'img' && badge.label === 'Mastery 50 percent', JSON.stringify(badge))
  const pips = await page.$$eval('.word-list li', (lis) => lis.map((li) => li.querySelector('.level-pips')?.getAttribute('aria-label') ?? null))
  check('every word has a level indicator', pips.length === l43.length && pips.every(Boolean), `${pips.length}/${l43.length}`)
  check('pips carry the right labels (levels 5, 3 and 0)', pips[0] === 'Level 5 of 5: Mastered' && pips[12] === 'Level 3 of 5: Recalled' && pips[35] === 'Level 0 of 5: New', JSON.stringify([pips[0], pips[12], pips[35]]))
  check('pips also cover Seen, Recognised and Written', pips[29] === 'Level 1 of 5: Seen' && pips[23] === 'Level 2 of 5: Recognised' && pips[6] === 'Level 4 of 5: Written', JSON.stringify([pips[29], pips[23], pips[6]]))
  const filled = await page.$$eval('.word-list li:first-child .lp-dot.on', (e) => e.length)
  const hollow = await page.$$eval('.word-list li:nth-child(36) .lp-dot', (e) => ({ n: e.length, on: e.filter((x) => x.classList.contains('on')).length }))
  check('level 5 fills five pips, shown as filled vs hollow shapes (not colour alone)', filled === 5 && hollow.n === 5 && hollow.on === 0, JSON.stringify({ filled, hollow }))
  const chips = await page.$$eval('.word-list li', (lis) => lis.map((li, i) => (li.querySelector('[data-refresh]') ? i : -1)).filter((i) => i >= 0))
  check('exactly the seeded word with a lapsed memory shows "Ready for a refresh"', chips.length === 1 && chips[0] === 12, JSON.stringify(chips))
  check('the chip text is neutral', /^Ready for a refresh$/.test((await text(page, '[data-refresh]')) ?? ''))
  check('no horizontal overflow on the lesson page at 390px', await noOverflow(page))
  await snap(page, 'lesson-light-390')
  await openLessonPage(page, 4, 4)
  const b44 = await page.$eval('[data-mastery-badge]', (e) => ({ label: e.getAttribute('aria-label'), text: e.textContent })).catch(() => null)
  check('a fully Mastered lesson shows the Mastered badge (text and icon)', /Mastery 100%/.test(b44?.text ?? '') && /Mastered/.test(b44?.text ?? '') && /Mastered/.test(b44?.label ?? '') && (await exists(page, '[data-mastery-badge] svg.mb-icon')), JSON.stringify(b44))

  // ---- Progress -----------------------------------------------------------------------------
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await openProgress(page)
  check('Progress has a Mastery section with plain copy about the levels', /Mastery/.test((await text(page, '#pv-mastery')) ?? '') && /never go down/.test((await text(page, '[data-section="mastery"]')) ?? ''))
  const books = await page.$$eval('.mastery-book', (l) => l.map((e) => ({ book: e.dataset.book, text: e.innerText.replace(/\n+/g, ' '), label: e.querySelector('[role="img"]')?.getAttribute('aria-label') })))
  check('one mastery bar per book (1-5) with a percent', books.length === 5 && books.every((b) => /\d+% · \d+ words/.test(b.text)), JSON.stringify(books))
  const b4 = books.find((b) => b.book === '4')
  check('the Book 4 bar has a spoken summary with level counts', /Book 4: mastery \d+ percent of \d+ words\. \d+ New, \d+ Seen, \d+ Recognised, \d+ Recalled, \d+ Written, \d+ Mastered/.test(b4?.label ?? ''), b4?.label ?? '')
  check('histogram has six bars on a zero-based axis', (await page.$$eval('[data-chart="mastery"] rect.pv-hbar', (r) => r.length)) === 6 && (await page.$$eval('[data-chart="mastery"] text.pv-tick', (t) => t.some((x) => x.textContent === '0'))))
  const table = await page.$$eval('table[data-table="mastery-levels"] tbody tr', (rows) => rows.map((r) => [...r.children].map((c) => c.textContent)))
  check('the level data table has six rows matching the seeded counts', table.length === 6 && table.every((r, i) => Number(r[2]) === EXPECT[i]), `${JSON.stringify(table)} vs ${JSON.stringify(EXPECT)}`)
  check('the per-book table has five rows', (await page.$$eval('table[data-table="mastery-books"] tbody tr', (r) => r.length)) === 5)
  check('chart and tables have accessible names, tables are visually hidden', !!(await page.$eval('[data-chart="mastery"]', (e) => e.getAttribute('aria-label'))) && (await page.$eval('table[data-table="mastery-levels"]', (t) => t.parentElement.getBoundingClientRect().width <= 2)))
  const view = (await text(page, '[data-section="mastery"]')) ?? ''
  check('no shaming, loss or urgency wording on the mastery section', !/overdue|lose|lost|missed|behind|streak|hurry|expire|failing/i.test(view), view)
  check('no horizontal overflow on Progress at 390px', await noOverflow(page))
  await page.$eval('[data-section="mastery"]', (e) => e.scrollIntoView({ block: 'start' }))
  await snap(page, 'progress-light-390')

  // ---- TOCFL levels (word count only) --------------------------------------------------------
  await tocflChecks(page, EXPECT[3], EXPECT[4] + EXPECT[5], 'the seeded lessons')
  await page.$eval('[data-section="tocfl"]', (e) => e.scrollIntoView({ block: 'start' }))
  await snap(page, 'tocfl-light-390')
  // A bigger seed: 150 Recalled + 150 Written words = 300, past Novice 1 (160), on the way to Novice 2 (394).
  const many = WORDS.filter((w) => !w.repeatOf).slice(0, 300).map((w, i) => [w.id, i < 150 ? 3 : 4])
  await seed(page, many)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await openProgress(page)
  await tocflChecks(page, 150, 150, '300 words')
  const t300 = await tocflState(page)
  check('TOCFL at 300 words: "300 words known · Novice 1 reached", next Novice 2 at 394 (94 to go)',
    t300.line === '300 words known · Novice 1 reached' && t300.next === 'Next: Novice 2 at 394 words (94 to go)', JSON.stringify([t300.line, t300.next]))
  check('TOCFL at 300 words: Novice 1 is ticked and Novice 2 is the highlighted target', t300.reached.join() === 'novice1' && t300.current === 'novice2', JSON.stringify(t300))
  await page.$eval('[data-section="tocfl"]', (e) => e.scrollIntoView({ block: 'start' }))
  await snap(page, 'tocfl-300-light-390')
  await seed(page, buildRows().rows, l43[12].id)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })

  // ---- mastery does not depend on "Show XP and levels" -----------------------------------------
  await setSettings(page, { dailyGoal: 40, showXp: false })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await wait(500)
  check('with XP hidden, Home still shows mastery percents', (await rowFor(page, 4, 3))?.text === '50%')
  await openProgress(page)
  check('with XP hidden, Progress still shows the Mastery section', await exists(page, '[data-section="mastery"]'))

  // ---- the Show mastery setting --------------------------------------------------------------------
  await openSettings(page, 'Display')
  await page.waitForFunction(() => [...document.querySelectorAll('label')].some((l) => /Show mastery/.test(l.textContent)), { timeout: 5000 })
  const box = () => page.evaluateHandle(() => [...document.querySelectorAll('label')].find((l) => /Show mastery/.test(l.textContent)).querySelector('input'))
  check('"Show mastery" is a checkbox and is on by default', await (await box()).evaluate((i) => i.type === 'checkbox' && i.checked))
  check('"Show mastery" sits right after "Show weekly goal"', await page.evaluate(() => {
    const labels = [...document.querySelectorAll('label.radio')].map((l) => l.textContent.trim())
    return labels.indexOf('Show mastery') === labels.indexOf('Show weekly goal') + 1
  }))
  await (await box()).evaluate((i) => i.click())
  await wait(200)
  check('turning it off is saved in settings', (await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).showMastery)) === false)
  await tab(page, 'Progress')
  await page.waitForSelector('.progress-view', { timeout: 5000 })
  check('off: Progress has no Mastery section', !(await exists(page, '[data-section="mastery"]')) && !(await exists(page, '[data-chart="mastery"]')))
  check('off: Progress has no TOCFL section either', !(await exists(page, '[data-section="tocfl"]')))
  await tab(page, 'Study')
  await page.waitForSelector('.home[data-ready]', { timeout: 5000 })
  await wait(500)
  check('off: Home has no mini percents and no suggestion', !(await exists(page, '[data-mastery-mini]')) && !(await exists(page, '[data-testid="mastery-suggestion"]')))
  check('off: Home still shows the Continue button', await exists(page, '.carousel-continue'))
  await openLessonPage(page, 4, 3)
  check('off: the lesson page has no badge, no pips and no refresh chip', !(await exists(page, '[data-mastery-badge]')) && !(await exists(page, '.level-pips')) && !(await exists(page, '[data-refresh]')))
  await ctx.close()
  await practiceSlide()
  await masteryChinese()

  // ---- layout: 390 and 320, light and dark -----------------------------------------------------
  for (const [w, h] of [[390, 844], [320, 640]]) {
    for (const scheme of ['light', 'dark']) {
      const c = await env.browser.createBrowserContext()
      const p = await newPage(c, { tag: `MA${w}${scheme}`, width: w, height: h, scheme })
      await fresh(p, { dailyGoal: 40 })
      check(`no horizontal overflow on Home at ${w}px (${scheme})`, await noOverflow(p))
      const mini = await rowFor(p, 4, 3)
      check(`the Home row keeps room for its percent at ${w}px (${scheme})`, !!mini && mini.text === '50%')
      if (w !== 390 || scheme !== 'light') await snap(p, `home-${scheme}-${w}`)
      await openLessonPage(p, 4, 3)
      check(`no horizontal overflow on the lesson page at ${w}px (${scheme})`, await noOverflow(p))
      if (w !== 390 || scheme !== 'light') await snap(p, `lesson-${scheme}-${w}`)
      await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
      await p.waitForSelector('.home[data-ready]', { timeout: 10000 })
      await openProgress(p)
      check(`no horizontal overflow on Progress at ${w}px (${scheme})`, await noOverflow(p))
      check(`TOCFL at ${w}px (${scheme}): the bar, key, ladder rows and note fit inside the card`, await p.evaluate(() => {
        const s = document.querySelector('[data-section="tocfl"]')
        const c = s.getBoundingClientRect()
        return [...s.querySelectorAll('.tocfl-bar, .tocfl-key li, .tocfl-row, .tocfl-row > span:not(.pv-sr), .tocfl-note, .tocfl-line, .tocfl-next')]
          .every((e) => { const r = e.getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1 }) && s.scrollWidth <= s.clientWidth
      }))
      await p.$eval('[data-section="tocfl"]', (e) => e.scrollIntoView({ block: 'start' }))
      await snap(p, `tocfl-${scheme}-${w}`)
      await p.$eval('[data-section="mastery"]', (e) => e.scrollIntoView({ block: 'start' }))
      if (w !== 390 || scheme !== 'light') await snap(p, `progress-${scheme}-${w}`)
      await c.close()
    }
  }
}

/** What the TOCFL section on Progress shows. */
const tocflState = (page) => page.evaluate(() => {
  const s = document.querySelector('[data-section="tocfl"]')
  if (!s) return null
  const bar = s.querySelector('.tocfl-bar')
  const w = (sel) => s.querySelector(sel)?.getBoundingClientRect().width ?? 0
  const order = [...document.querySelectorAll('.pv-scroll > section, .progress-view > section')].map((e) => e.getAttribute('aria-labelledby') ?? e.dataset.section ?? '')
  return {
    heading: s.querySelector('#pv-tocfl')?.textContent,
    line: s.querySelector('[data-testid="tocfl-line"]')?.textContent,
    next: s.querySelector('[data-testid="tocfl-next"]')?.textContent,
    role: bar?.getAttribute('role'), label: bar?.getAttribute('aria-label') ?? '',
    min: Number(bar?.getAttribute('aria-valuemin')), max: Number(bar?.getAttribute('aria-valuemax')), now: Number(bar?.getAttribute('aria-valuenow')),
    barW: bar?.getBoundingClientRect().width ?? 0, strongW: w('[data-seg="strong"]'), recalledW: w('[data-seg="recalled"]'),
    key: [...s.querySelectorAll('.tocfl-key li')].map((l) => l.textContent).join('|'),
    names: [...s.querySelectorAll('.tocfl-name')].map((e) => e.textContent),
    rows: [...s.querySelectorAll('.tocfl-row')].map((r) => [...r.querySelectorAll('.tocfl-name, .tocfl-cefr, .tocfl-words')].map((e) => e.textContent).filter(Boolean).join(' ')),
    reached: [...s.querySelectorAll('.tocfl-row[data-reached]')].map((r) => r.dataset.level),
    current: s.querySelector('.tocfl-row[data-current]')?.dataset.level ?? null,
    note: s.querySelector('.tocfl-note')?.textContent,
    order,
  }
})

const TOCFL = [['novice1', 160], ['novice2', 394], ['level1', 741], ['level2', 1226], ['level3', 2399], ['level4', 4741], ['level5', 7517]]
/** The English TOCFL checks for `recalled` Recalled words and `strong` Written-or-Mastered words. */
async function tocflChecks(page, recalled, strong, what) {
  const t = await tocflState(page)
  const total = recalled + strong
  const ri = TOCFL.findLastIndex(([, n]) => total >= n)
  const ni = ri + 1 < TOCFL.length ? ri + 1 : -1
  const min = ni === 0 ? 0 : TOCFL[ni === -1 ? TOCFL.length - 2 : ni - 1][1], max = TOCFL[ni === -1 ? TOCFL.length - 1 : ni][1]
  const bests = t?.order.indexOf('pv-bests') ?? -1
  check(`TOCFL (${what}): the section sits right before Mastery (and right after Personal bests when they are shown)`, !!t && t.order.indexOf('pv-tocfl') >= 0 && t.order.indexOf('pv-mastery') === t.order.indexOf('pv-tocfl') + 1 && (bests === -1 || t.order.indexOf('pv-tocfl') === bests + 1), JSON.stringify(t?.order))
  if (!t) return
  check(`TOCFL (${what}): heading "TOCFL levels" and a main line with ${total} words known`, t.heading === 'TOCFL levels' && t.line.startsWith(`${total} words known`), JSON.stringify([t.heading, t.line]))
  check(`TOCFL (${what}): the key says ${strong} written or mastered and ${recalled} recalled`, t.key === `Written or mastered: ${strong}|Recalled: ${recalled}`, t.key)
  check(`TOCFL (${what}): a progressbar from ${min} to ${max} with value ${total} and a spoken label`, t.role === 'progressbar' && t.min === min && t.max === max && t.now === Math.min(total, max)
    && t.label.startsWith(`${total} words known, ${strong} of them written or mastered.`) && /Counts words at Recalled or higher\.$/.test(t.label) && (ni === -1 || t.label.includes(`Next level: ${TOCFL[ni][0].replace(/novice(\d)/, 'Novice $1').replace(/level(\d)/, 'Level $1')} at`)), JSON.stringify(t))
  const fill = (Math.min(total, max) - min) / (max - min)
  const close = (a, b) => Math.abs(a - b) <= 1.5
  check(`TOCFL (${what}): the two segments are proportional (dark = written/mastered share, light = recalled share of the filled part)`,
    close(t.strongW, t.barW * fill * (total ? strong / total : 0)) && close(t.recalledW, t.barW * fill * (total ? recalled / total : 0)), JSON.stringify({ barW: t.barW, strongW: t.strongW, recalledW: t.recalledW, fill }))
  check(`TOCFL (${what}): seven levels listed with their word totals and CEFR codes`, t.rows.length === 7 && t.rows.join('|') === 'Novice 1 160 words|Novice 2 394 words|Level 1 A1 741 words|Level 2 A2 1,226 words|Level 3 B1 2,399 words|Level 4 B2 4,741 words|Level 5 C1 7,517 words', t.rows.join('|'))
  check(`TOCFL (${what}): reached levels are ticked and the next one is highlighted`, t.reached.length === ri + 1 && t.current === (ni === -1 ? null : TOCFL[ni][0]), JSON.stringify([t.reached, t.current]))
  check(`TOCFL (${what}): a plain note says it is a count, not the official list`, t.note === 'Based on how many words you know, not the official TOCFL word list.', t.note)
  check(`TOCFL (${what}): no pressure or loss wording`, !/overdue|lose|lost|missed|behind|streak|hurry|expire|failing/i.test(`${t.line} ${t.next} ${t.label}`))
}

/** Writes finished guided lessons into the app's database: ids like "4-3". */
async function seedLessons(page, ids) {
  await page.evaluate((ids) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction('lessons', 'readwrite')
      const st = tx.objectStore('lessons')
      st.clear()
      ids.forEach((lessonId, i) => st.put({ lessonId, completedAt: new Date(Date.now() - (i + 1) * 60000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 10, missed: {} }))
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), ids)
}

/** 繁體中文: the suggestion line, the mini percents, a lesson page with level names and the refresh chip, the Progress section. */
async function masteryChinese() {
  console.log('\n== Mastery: in 繁體中文 ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'MZ', width: 320, height: 640 })
  await fresh(page, { dailyGoal: 40, uiLang: 'zh-TW' })
  const suggest = ((await text(page, '[data-testid="mastery-suggestion"]')) ?? '').trim()
  check('zh: the suggestion reads 加強第 N 冊第 M 課（熟練度 N%）', /^加強第 \d+ 冊第 \d+ 課（熟練度 \d+%）$/.test(suggest), suggest)
  const r43 = await page.evaluate(() => document.querySelector('input[aria-label="學習第 4 冊第 3 課"]')?.closest('li')?.querySelector('[data-mastery-mini]')?.getAttribute('aria-label'))
  check('zh: the mini percent is spoken as 熟練度 50%', r43 === '熟練度 50%', String(r43))
  // The lesson page: the badge, each word's level name and the refresh chip.
  await studyTab(page, 'lessons')
  await page.evaluate(() => {
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === '第 4 冊')
    d.open = true
    ;[...d.querySelectorAll('.lesson-open')].find((x) => x.querySelector('.lesson-name').textContent.trim() === '第 3 課').click()
  })
  await page.waitForSelector('.lesson-head')
  await wait(600)
  const names = await page.$$eval('.lp-name', (e) => [...new Set(e.map((x) => x.textContent))])
  check('zh: words show their level in Chinese (新字 ... 熟練)', names.length >= 5 && names.every((n) => ['新字', '看過', '認得', '記得', '會寫', '熟練'].includes(n)), names.join(' '))
  const pip = await page.$eval('.level-pips', (e) => e.getAttribute('aria-label')).catch(() => '')
  check('zh: a word\'s level is spoken as 第 N 級（共 5 級）：name', /^第 \d 級（共 5 級）：\S+$/.test(pip ?? ''), pip ?? '')
  check('zh: the refresh chip says 可以複習一下了', (await text(page, '[data-refresh]')) === '可以複習一下了', (await text(page, '[data-refresh]')) ?? '')
  check('zh: the lesson badge says 熟練度 50%', /熟練度 50%/.test((await text(page, '[data-mastery-badge]')) ?? ''), (await text(page, '[data-mastery-badge]')) ?? '')
  check('zh 320px: no horizontal overflow on the lesson page with mastery', await noOverflow(page))
  await snap(page, 'zh-lesson-320')
  // Progress: the mastery section with its key and both hidden tables.
  await tab(page, '進度')
  await page.waitForSelector('[data-section="mastery"]', { timeout: 5000 })
  await wait(600)
  const sect = await page.evaluate(() => {
    const s = document.querySelector('[data-section="mastery"]')
    const all = `${s.textContent} ${[...s.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).join(' ')}`
    return { book: s.querySelector('.mastery-book-head strong')?.textContent, key: [...s.querySelectorAll('.mastery-key li')].map((l) => l.textContent).join('|'), english: all.match(/[A-Za-z]{3,}/g) ?? [] }
  })
  check('zh: the Progress mastery section is Chinese (第 1 冊, the level key, charts and tables)', sect.book === '第 1 冊' && sect.key === '0 新字|1 看過|2 認得|3 記得|4 會寫|5 熟練' && sect.english.length === 0, JSON.stringify(sect))
  const t = await tocflState(page)
  const n = EXPECT[3] + EXPECT[4] + EXPECT[5]
  check('zh: the TOCFL section is Chinese (heading, main line, next level, level names, key and note)',
    t.heading === 'TOCFL 等級' && t.line === `已掌握 ${n} 個單字` && t.next === `下一級：準備級一級，160 個單字（還差 ${160 - n} 個）`
    && t.names.join() === '準備級一級,準備級二級,入門級,基礎級,進階級,高階級,流利級' && /^會寫或熟練：\d+\|記得：\d+$/.test(t.key)
    && t.note === '依你會的單字數計算，不是對照 TOCFL 官方詞表。' && /^已掌握 \d+ 個單字，其中 \d+ 個會寫或已熟練。下一級：準備級一級/.test(t.label), JSON.stringify(t))
  const zhLeft = await leftoverEnglish(page, '[data-section="tocfl"]', { allow: ['TOCFL'] })
  check('zh: no English left in the TOCFL section (only TOCFL and the CEFR codes A1 to C1)', zhLeft.length === 0, zhLeft.join(' '))
  check('zh 320px: no horizontal overflow on Progress with the TOCFL section', await noOverflow(page))
  await page.$eval('[data-section="tocfl"]', (e) => e.scrollIntoView({ block: 'start' }))
  await snap(page, 'zh-tocfl-320')
  await snap(page, 'zh-progress-320')
  await ctx.close()
}

/** The "Practice a previous lesson" slide: finished lessons only, lowest mastery first, with the same launcher as the list. */
async function practiceSlide() {
  console.log('\n== Mastery: Practice a previous lesson slide ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'MP' })
  await fresh(page, { dailyGoal: 40 })
  const slides = () => page.evaluate(() => ({ n: document.querySelector('.carousel')?.getAttribute('data-slides'), kinds: [...document.querySelectorAll('.car-slide')].map((e) => e.getAttribute('data-slide')) }))
  const reload = async () => { await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('.home[data-ready]', { timeout: 10000 }); await wait(600) }
  const s0 = await slides()
  check('no finished lesson: the strip has no practice slide (continue and goal only)', s0.n === '2' && !s0.kinds.includes('practice'), JSON.stringify(s0))
  await seedLessons(page, ['4-4', '1-1', '4-3'])
  await reload()
  const s1 = await slides()
  check('with finished lessons the strip has a practice slide after the continue and goal slides', s1.kinds.join() === 'continue,goal,practice' && s1.n === '3', JSON.stringify(s1))
  const rows = () => page.$$eval('.practice-list li', (lis) => lis.map((li) => ({ id: li.getAttribute('data-lesson'), text: li.innerText.replace(/\s+/g, ' ').trim(), pct: li.querySelector('.practice-pct')?.textContent ?? null, btn: li.querySelector('button')?.textContent.replace(/\s+/g, ' ').trim() })))
  const r1 = await rows()
  check('rows are ordered lowest mastery first (1-1 about 5%, then 4-3 at 50%, then 4-4 at 100%)', r1.map((r) => r.id).join() === '1-1,4-3,4-4' && r1[1].pct === '50%' && r1[2].pct === '100%' && Number.parseInt(r1[0].pct) < 10, JSON.stringify(r1))
  check('each row reads "Book N · Lesson M", with a title and a Practice button; no See all for three rows', r1.every((r) => /^Book \d+ · Lesson \d+ \S/.test(r.text) && /^Practice/.test(r.btn)) && !(await exists(page, '.practice-all')), JSON.stringify(r1))
  await snap(page, 'practice-slide-light-390').catch(() => {})
  await page.$eval('.practice-list li[data-lesson="4-3"] .practice-go', (b) => b.scrollIntoView({ block: 'center' }))
  await page.$eval('.car-track', (t) => { t.style.scrollBehavior = 'auto'; t.scrollLeft = 2 * t.clientWidth })
  await wait(300)
  await page.click('.practice-list li[data-lesson="4-3"] .practice-go')
  await page.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('Practice replays a finished lesson (same launcher as the Guided buttons)', await exists(page, '.guided-app'))
  // mastery off: ordering stays, percents are hidden
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await setSettings(page, { dailyGoal: 40, showMastery: false })
  await reload()
  const r2 = await rows()
  check('with Show mastery off the rows still list the lessons but show no percent, and the suggestion is gone', r2.length === 3 && r2.every((r) => r.pct === null) && !(await exists(page, '[data-testid="mastery-suggestion"]')), JSON.stringify(r2))
  await ctx.close()
  for (const [w, h] of [[390, 844], [320, 640]]) {
    for (const scheme of ['light', 'dark']) {
      const c = await env.browser.createBrowserContext()
      const p = await newPage(c, { tag: `MP${w}${scheme}`, width: w, height: h, scheme })
      await fresh(p, { dailyGoal: 40 })
      await seedLessons(p, ['4-4', '1-1', '4-3'])
      await p.reload({ waitUntil: 'networkidle0' })
      await p.waitForSelector('.carousel[data-slides="3"]', { timeout: 10000 })
      await p.$eval('.car-track', (t) => { t.style.scrollBehavior = 'auto'; t.scrollLeft = 2 * t.clientWidth })
      await wait(400)
      check(`practice slide at ${w}px (${scheme}): no overflow, rows inside the card, buttons 44px`, await p.evaluate(() => {
        const c = document.querySelector('.practice-slide').getBoundingClientRect()
        return document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll('.practice-list li, .practice-go')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1 }) && [...document.querySelectorAll('.practice-go')].every((b) => b.getBoundingClientRect().height >= 43.5)
      }))
      await snap(p, `practice-${scheme}-${w}`)
      await c.close()
    }
  }
}
