// Tools tab and the Dictionary tool: the tab and its list, search (hanzi, pinyin with/without tones, English), the "Search in"
// field, book chips and the lesson picker, the four sorts, Show more, playing a word, the phone's Back button, the search
// surviving a tab switch, 320px layout and light/dark screenshots.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, check, env, newPage, wait } from './harness.mjs'

const WORDS = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
const unique = (ws) => new Set(ws.map((w) => w.repeatOf ?? w.id)).size
const TOTAL = unique(WORDS)
const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `tools-${name}.png`), fullPage: true })
/** A DOM click: a real tap can land on the fixed tab bar when the target scrolls in under it (CI's viewport). */
const tap = (page, sel) => page.$eval(sel, (b) => b.click())
const tab = (page, label) => page.evaluate((l) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === l)?.click() }, label)
const tabLabels = (page) => page.$$eval('nav.tabs button', (bs) => bs.map((b) => b.textContent))
const rows = (page) => page.$$eval('.dict-list li', (ls) => ls.map((l) => ({
  id: l.dataset.word,
  hanzi: l.querySelector('.hanzi-sm')?.textContent,
  pinyin: l.querySelector('.pinyin')?.textContent ?? '',
  english: l.querySelector('.word-english')?.textContent,
  places: l.querySelector('.dict-places')?.textContent,
})))
const count = (page) => page.$eval('.dict-count', (e) => e.textContent)
const toneless = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '')

async function type(page, text) {
  await page.$eval('.dict-search', (e) => { e.focus(); e.select() })
  await page.keyboard.press('Backspace')
  if (text) await page.type('.dict-search', text)
  await wait(150)
}
const pick = (page, label) => page.evaluate((l) => { [...document.querySelectorAll('.dict-chip')].find((c) => c.textContent.trim() === l)?.click() }, label)
const selectBy = (page, labelText, value) => page.evaluate((labelText, value) => {
  const lab = [...document.querySelectorAll('.dict-select label')].find((l) => l.textContent === labelText)
  const sel = document.getElementById(lab.htmlFor)
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
  set.call(sel, String(value))
  sel.dispatchEvent(new Event('change', { bubbles: true }))
}, labelText, value)

async function openDictionary(page) {
  await tab(page, 'Tools')
  await page.waitForSelector('.tools [data-tool="dictionary"]', { timeout: 8000 })
  await tap(page, '[data-tool="dictionary"]')
  await page.waitForSelector('.dict-list', { timeout: 8000 })
  await wait(200)
}

export async function tools() {
  console.log('\n== Tools tab and Dictionary ==')
  const ctx = await env.browser.createBrowserContext()
  try {
    const page = await newPage(ctx, { tag: 'TOOLS' })
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })

    // The tab bar (signed out: no Friends) has Tools before Settings.
    check('tools: the tab bar is Study, Progress, Tools, Settings', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Tools","Settings"]', JSON.stringify(await tabLabels(page)))
    await tab(page, 'Tools')
    await page.waitForSelector('.tools', { timeout: 8000 })
    check('tools: the Tools tab is the current page', (await page.$eval('nav.tabs [aria-current="page"]', (b) => b.textContent)) === 'Tools')
    check('tools: the list has the Dictionary row', !!(await page.$('[data-tool="dictionary"]')))
    await snap(page, 'list')

    // The Dictionary: everything, 50 rows at a time.
    await tap(page, '[data-tool="dictionary"]')
    await page.waitForSelector('.dict-list', { timeout: 8000 })
    check('dictionary: the heading has focus', await page.evaluate(() => document.activeElement?.tagName === 'H2' && document.activeElement.textContent === 'Dictionary'))
    check('dictionary: the count is every word in the series', (await count(page)).startsWith(`${TOTAL.toLocaleString('en')} words`), `${await count(page)} vs ${TOTAL}`)
    const first = await rows(page)
    check('dictionary: 50 rows at first, in book order (Book 1, lesson 1 first)', first.length === 50 && first[0].id === 'b1-1-1' && first[0].places.startsWith('Book 1, lesson 1'), `${first.length} ${first[0]?.id}`)
    await tap(page, '.dict-more')
    await wait(150)
    check('dictionary: Show more adds 50 rows', (await rows(page)).length === 100)
    await snap(page, 'all')

    // Search: hanzi, pinyin (with and without tones, tone numbers), English.
    await type(page, '好')
    let r = await rows(page)
    check('search 好: 好 first, then words containing it', r[0]?.hanzi === '好' && r.length > 3 && r.every((x) => x.hanzi.includes('好')), JSON.stringify(r.slice(0, 4).map((x) => x.hanzi)))
    await type(page, 'hao')
    r = await rows(page)
    check('search hao (no tones): 好 first', r[0]?.hanzi === '好', r[0]?.hanzi)
    await type(page, 'lao3shi1')
    r = await rows(page)
    check('search lao3shi1 (tone numbers): 老師 first', r[0]?.hanzi === '老師', JSON.stringify(r.map((x) => x.hanzi)))
    await type(page, 'teacher')
    r = await rows(page)
    check('search teacher: 老師 first', r[0]?.hanzi === '老師', r[0]?.hanzi)
    check('search: the count says closest matches come first', /Closest matches first/.test(await count(page)) || r.length <= 1, await count(page))

    // Search in: English only finds nothing for "laoshi"; Pinyin only finds nothing for "teacher".
    await pick(page, 'English')
    await type(page, 'laoshi')
    check('search in English: "laoshi" finds no words, with a plain message', (await rows(page)).length === 0 && /No words match/.test(await page.$eval('.dictionary', (e) => e.textContent)))
    await pick(page, 'Pinyin')
    await type(page, 'teacher')
    check('search in Pinyin: "teacher" finds nothing', (await rows(page)).length === 0)
    await type(page, 'laoshi')
    check('search in Pinyin: "laoshi" finds 老師', (await rows(page)).some((x) => x.hanzi === '老師'))
    await pick(page, 'All')
    await type(page, '')

    // Books: one book; the lesson picker appears; a lesson narrows to that lesson's words.
    await pick(page, 'Book 2')
    await wait(150)
    const b2 = unique(WORDS.filter((w) => w.book === 2))
    check('book filter: Book 2 shows its words', (await count(page)).startsWith(`${b2.toLocaleString('en')} words`), `${await count(page)} vs ${b2}`)
    r = await rows(page)
    check('book filter: every row is in Book 2', r.every((x) => /ook 2,/.test(x.places)), JSON.stringify(r.slice(0, 3)))
    const hasLesson = await page.evaluate(() => [...document.querySelectorAll('.dict-select label')].some((l) => l.textContent === 'Lesson'))
    check('book filter: one book shows the lesson picker', hasLesson)
    await selectBy(page, 'Lesson', 3)
    await wait(150)
    const b2l3 = unique(WORDS.filter((w) => w.book === 2 && w.lesson === 3))
    check('lesson filter: Book 2 lesson 3 shows exactly its words', (await rows(page)).length === b2l3, `${(await rows(page)).length} vs ${b2l3}`)
    await pick(page, 'Book 3')
    await wait(150)
    const b23 = unique(WORDS.filter((w) => w.book === 2 || w.book === 3))
    check('book filter: two books together, and the lesson picker goes away', (await count(page)).startsWith(`${b23.toLocaleString('en')} words`) && !(await page.evaluate(() => [...document.querySelectorAll('.dict-select label')].some((l) => l.textContent === 'Lesson'))), await count(page))
    await snap(page, 'books')
    await pick(page, 'All books')
    await wait(150)
    check('All books: back to every word', (await count(page)).startsWith(`${TOTAL.toLocaleString('en')} words`))

    // Sorts.
    await selectBy(page, 'Sort by', 'pinyin')
    await wait(150)
    r = await rows(page)
    const py = r.map((x) => toneless(x.pinyin))
    check('sort pinyin: A to Z', py.every((p, i) => i === 0 || py[i - 1] <= p), JSON.stringify(py.slice(0, 8)))
    await selectBy(page, 'Sort by', 'english')
    await wait(150)
    r = await rows(page)
    check('sort English: starts with numbers, then a...', /^\d/.test(r[0]?.english ?? '') || /^(to |a |the )?a/i.test(r[0]?.english ?? ''), r[0]?.english)
    await selectBy(page, 'Sort by', 'hanzi')
    await wait(150)
    r = await rows(page)
    check('sort hanzi: 一 (one stroke) comes first', r[0]?.hanzi.replace(/^[^㐀-鿿]+/, '').startsWith('一'), r[0]?.hanzi)
    await selectBy(page, 'Sort by', 'book')

    // Playing a word plays its recording (or the computer voice).
    const said0 = await page.evaluate(() => window.__said)
    // A DOM click: a real tap could land on the fixed tab bar when the row scrolls in under it (CI's viewport).
    await page.$eval('.dict-list li .play', (b) => b.click())
    await page.waitForFunction((n) => window.__said > n, { timeout: 5000 }, said0).then(() => check('play: the ▶ button plays the word', true), () => check('play: the ▶ button plays the word', false))

    // The search survives a tab switch.
    await type(page, 'teacher')
    await tab(page, 'Study')
    await page.waitForSelector('.home[data-ready]', { timeout: 8000 })
    await openDictionary(page)
    check('the search is kept after visiting another tab', (await page.$eval('.dict-search', (e) => e.value)) === 'teacher' && (await rows(page))[0]?.hanzi === '老師')
    await tap(page, '.dict-clear')
    await wait(150)
    check('Clear empties the search', (await page.$eval('.dict-search', (e) => e.value)) === '' && (await count(page)).startsWith(`${TOTAL.toLocaleString('en')} words`))

    // The phone's Back button returns to the Tools list, not out of the app.
    await page.goBack()
    const back = await page.waitForSelector('.tools [data-tool="dictionary"]', { timeout: 5000 }).then(() => true, () => false)
    check('Back (history) returns from the Dictionary to the Tools list', back)
    await tap(page, '[data-tool="dictionary"]')
    await page.waitForSelector('.dict-list', { timeout: 8000 })
    await tap(page, '.tools-back')
    check('"Back to Tools" returns to the list', await page.waitForSelector('.tools [data-tool="dictionary"]', { timeout: 5000 }).then(() => true, () => false))

    // 320px, dark: no sideways scroll, controls wrap.
    const small = await newPage(ctx, { tag: 'TOOLS320', width: 320, height: 640, scheme: 'dark' })
    await small.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await small.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await openDictionary(small)
    await pick(small, 'Book 1')
    await wait(150)
    check('320px: no horizontal scroll on the Dictionary', await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const chipsOk = await small.$$eval('.dict-chip, .dict-search, .dict-select select, .tools-back', (els) => els.every((e) => { const b = e.getBoundingClientRect(); return b.height >= 44 && b.right <= window.innerWidth + 0.5 }))
    check('320px: every control is at least 44px tall and on screen', chipsOk)
    await snap(small, 'dark-320')
    await small.close()
    await page.close()
  } finally {
    await ctx.close()
  }
}
