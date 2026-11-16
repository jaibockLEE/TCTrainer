// Tools tab: the Dictionary (search by hanzi, pinyin with/without tones, English; "Search in", book chips, the lesson picker,
// the four sorts, Show more, playing a word, Back, 320px and dark), the Camera (photo read on the device, brush or tap to
// choose, whole-text translation through a stand-in for /api/translate) and Handwriting (write, pick, read back, translate).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, ROOT, check, env, newPage, openSettings, wait } from './harness.mjs'
import { leftoverEnglish, ZH_SETTINGS } from './zhSystem.mjs'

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

/** The Filters panel (search in, books, lesson, sort): opened with the funnel button next to the search box. */
const filtersOpen = (page) => page.evaluate(() => !!document.querySelector('.dict-drawer'))
async function openFilters(page) {
  if (await filtersOpen(page)) return
  await tap(page, '.dict-filter-btn')
  await page.waitForSelector('.dict-drawer', { timeout: 3000 })
}
async function closeFilters(page) {
  if (!(await filtersOpen(page))) return
  await tap(page, '.dict-done')
  await page.waitForFunction(() => !document.querySelector('.dict-drawer'), { timeout: 3000 })
}
/** True when the page does not scroll and the tool ends above the tab bar (the whole tool on one screen). */
const fitsScreen = (page) => page.evaluate(() => {
  const tabs = document.querySelector('nav.tabs').getBoundingClientRect()
  const tool = document.querySelector('.tool-page').getBoundingClientRect()
  return document.documentElement.scrollHeight <= window.innerHeight + 1 && tool.bottom <= tabs.top + 1 && tool.top >= 0
})

async function type(page, text) {
  await closeFilters(page)
  await page.$eval('.dict-search', (e) => { e.focus(); e.select() })
  await page.keyboard.press('Backspace')
  if (text) await page.type('.dict-search', text)
  await wait(150)
}
const pick = async (page, label) => { await openFilters(page); await pickNow(page, label) }
const pickNow = (page, label) => page.evaluate((l) => { [...document.querySelectorAll('.dict-chip')].find((c) => c.textContent.trim() === l)?.click() }, label)
const selectBy = async (page, labelText, value) => { await openFilters(page); await selectNow(page, labelText, value) }
const selectNow = (page, labelText, value) => page.evaluate((labelText, value) => {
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

    // One screen: the page does not scroll; the results scroll inside their own area. Filters are hidden in a side panel.
    check('dictionary: fits one screen (the page does not scroll, the list scrolls inside)', await fitsScreen(page) && await page.$eval('.dict-scroll', (e) => e.scrollHeight > e.clientHeight))
    check('dictionary: the filters are tucked away until the Filters button is tapped', !(await page.$('.dict-chip')) && (await page.$eval('.dict-filter-btn', (b) => b.getAttribute('aria-label'))) === 'Filters')
    await openFilters(page)
    check('filters: the panel opens from the side, as a dialog with its heading focused', await page.evaluate(() => {
      const d = document.querySelector('.dict-drawer'); const r = d.getBoundingClientRect()
      return d.getAttribute('role') === 'dialog' && d.getAttribute('aria-modal') === 'true' && document.activeElement?.textContent === 'Filters' && Math.abs(r.right - window.innerWidth) < 1 && r.height >= window.innerHeight - 1
    }))
    await snap(page, 'filters')
    await page.keyboard.press('Escape')
    await wait(100)
    check('filters: Escape closes the panel and focus goes back to the Filters button', !(await filtersOpen(page)) && await page.evaluate(() => document.activeElement?.classList.contains('dict-filter-btn')))
    await openFilters(page)
    await page.$eval('.dict-backdrop', (b) => b.click())
    await wait(100)
    check('filters: tapping outside the panel closes it', !(await filtersOpen(page)))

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
    check('filters: the panel shows the word count as you choose', (await page.$eval('.dict-drawer-count', (e) => e.textContent)).startsWith(`${b2.toLocaleString('en')} words`))
    await closeFilters(page)
    check('filters: the Filters button shows how many filters are on', (await page.$eval('.dict-filter-btn', (b) => b.getAttribute('aria-label'))) === 'Filters, 1 on' && (await page.$eval('.dict-badge', (b) => b.textContent)) === '1')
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
    check('320px: the Dictionary fits one screen', await fitsScreen(small))
    await pick(small, 'Book 1')
    await wait(150)
    check('320px: no horizontal scroll on the Dictionary', await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const chipsOk = await small.$$eval('.dict-chip, .dict-search, .dict-select select, .tools-back, .dict-filter-btn, .dict-done', (els) => els.every((e) => { const b = e.getBoundingClientRect(); return b.height >= 44 && b.right <= window.innerWidth + 0.5 }))
    check('320px: every control (filters panel open) is at least 44px tall and on screen', chipsOk)
    await snap(small, 'dark-320-filters')
    await closeFilters(small)
    await snap(small, 'dark-320')
    await small.close()
    await page.close()
    // ---- 繁體中文: the Tools list and the Dictionary (results, filters) have no English left and fit at 320px ----------------
    {
      const zh = await newPage(ctx, { tag: 'TOOLS', width: 320 })
      await zh.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.settings', s) } catch { /* ignore */ } }, ZH_SETTINGS)
      await zh.goto(env.base + '/', { waitUntil: 'networkidle0' })
      await zh.waitForSelector('.home[data-ready]', { timeout: 15000 })
      await tab(zh, '工具')
      await zh.waitForSelector('.tools [data-tool="dictionary"]', { timeout: 8000 })
      const list = await leftoverEnglish(zh, '.tools')
      check('繁體中文: the Tools list has no English left', list.length === 0, list.join(' '))
      await tap(zh, '[data-tool="dictionary"]')
      await zh.waitForSelector('.dict-list', { timeout: 8000 })
      await type(zh, '學')
      // Word meanings (lesson content) and the hanzi are not interface text; the search hint's examples are a pinyin and an English search.
      const opts = { skip: ['.word-english', '.hanzi-sm'], allow: ['好、hao 或 good'] }
      const dict = await leftoverEnglish(zh, '.dictionary', opts)
      const places = await zh.$eval('.dict-places', (e) => e.textContent)
      check('繁體中文: Dictionary results (count, places, Play labels) have no English left', dict.length === 0 && /^第 \d+ 冊第 \d+ 課/.test(places) && /個字/.test(await count(zh)), `${dict.join(' ')} | ${places} | ${await count(zh)}`)
      await openFilters(zh)
      await pickNow(zh, '第 1 冊')
      await zh.waitForSelector('.dict-select select', { timeout: 3000 })
      const drawer = await leftoverEnglish(zh, '.dictionary', opts)
      const lessonOpt = await zh.$$eval('.dict-select option', (os) => os.map((o) => o.textContent))
      check('繁體中文: Dictionary filters (search in, books, lessons, sorts) have no English left', drawer.length === 0 && lessonOpt.includes('第 1 課'), `${drawer.join(' ')} | ${lessonOpt.slice(0, 4).join(',')}`)
      const wide = await zh.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
      check('繁體中文 320px: the Dictionary and its filters fit (no sideways scroll)', wide)
      await snap(zh, 'dictionary-zh-320')
      await zh.close()
    }
  } finally {
    await ctx.close()
  }
  await camera()
}

const FIX = (name) => resolve(ROOT, 'fixtures/ocr', name)
const words = (page) => page.$$eval('.cam-word', (bs) => bs.map((b) => ({ text: b.dataset.word, book: b.classList.contains('book'), py: b.querySelector('.cam-py')?.textContent ?? null })))
/** Chooses a photo and waits until reading has started (so the previous photo's result is never mistaken for this one's). */
const upload = async (page, file) => {
  const input = await page.$('input[data-camera="choose"]')
  await input.uploadFile(FIX(file))
  await page.waitForSelector('.cam-progress', { timeout: 5000 }).catch(() => {})
}
const doneReading = (page) => page.waitForFunction(() => !document.querySelector('.cam-progress') && (document.querySelector('.cam-word') || document.querySelector('[data-camera="none"]') || document.querySelector('.cam-error')), { timeout: 90000 }).then(() => true, () => false)
const sw2 = (page, label) => page.evaluate((l) => { [...document.querySelectorAll('.cam-switch')].find((s) => s.textContent.trim() === l)?.querySelector('input').click() }, label)

/**
 * A stand-in for /api/translate (the e2e server has no Worker): answers "EN:" + the text, records what was sent in
 * window.__translations, and answers 429 while window.__translateFail is set.
 */
const fakeTranslate = (page) => page.evaluateOnNewDocument(() => {
  window.__translations = []
  const real = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url
    if (!url.endsWith('/api/translate')) return real(input, init)
    if (init?.headers?.['X-TCT'] !== '1') return new Response('{"error":"forbidden"}', { status: 403 })
    const { text } = JSON.parse(init.body)
    window.__translations.push(text)
    if (window.__translateFail) return new Response('{"error":"rate_limited"}', { status: 429, headers: { 'Content-Type': 'application/json' } })
    return new Response(JSON.stringify({ english: `EN:${text}` }), { headers: { 'Content-Type': 'application/json' } })
  }
})
const translation = (page) => page.waitForFunction(() => {
  const t = document.querySelector('.cam-translation')
  return t && t.dataset.translation !== 'loading' && t.innerText
}, { timeout: 5000 }).then((h) => h.jsonValue(), () => null)

/** The centre of an element on screen. */
const centre = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })

/** The Camera tool: a printed photo is read on the device and each character marked; brush or tap to choose the text. */
async function camera() {
  console.log('\n== Tools: Camera (read hanzi from a photo, choose, translate) ==')
  const ctx = await env.browser.createBrowserContext()
  try {
    const page = await newPage(ctx, { tag: 'CAM' })
    await fakeTranslate(page)
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    // The reader, dictionary and handwriting shapes are not part of the app download.
    const sw = await page.evaluate(() => fetch('/sw.js').then((r) => r.text()))
    check('camera: the reader, dictionary and handwriting shapes are not precached with the app', !/ocr\/|cedict\/|handwriting\//.test(sw))
    await page.evaluate(() => navigator.serviceWorker?.ready)

    await tab(page, 'Tools')
    await page.waitForSelector('[data-tool="camera"]', { timeout: 8000 })
    check('tools: the list has Dictionary, Camera and Handwriting', JSON.stringify(await page.$$eval('[data-tool]', (bs) => bs.map((b) => b.dataset.tool))) === '["dictionary","camera","handwriting"]')
    await tap(page, '[data-tool="camera"]')
    await page.waitForSelector('.camera-tool', { timeout: 8000 })
    check('camera: the heading has focus', await page.evaluate(() => document.activeElement?.tagName === 'H2' && document.activeElement.textContent === 'Camera'))
    check('camera: "Take a photo" opens the back camera, "Choose a photo" the gallery', await page.evaluate(() => document.querySelector('input[data-camera="take"]')?.getAttribute('capture') === 'environment' && !document.querySelector('input[data-camera="choose"]')?.hasAttribute('capture')))

    await upload(page, 'sign.png')
    const read = await doneReading(page)
    let w = await words(page)
    check('camera: the photo is read and split into words', read && ['今天', '天氣', '老師'].every((t) => w.some((x) => x.text === t)), JSON.stringify(w.map((x) => x.text)))
    const marks = await page.$$eval('.cam-char', (cs) => ({ all: cs.length, on: cs.filter((c) => c.classList.contains('on')).length, lines: new Set(cs.map((c) => c.dataset.line)).size }))
    check('camera: every character read is marked on the photo, all chosen at first, on two lines', marks.all >= 12 && marks.on === marks.all && marks.lines === 2, JSON.stringify(marks))
    check('camera: by default only the hanzi show (no pinyin, no translation)', w.length > 0 && w.every((x) => x.py === null) && !(await page.$('.cam-translation')))
    check('camera: book words are marked', w.find((x) => x.text === '老師')?.book === true)
    check('camera: photo and words fit one screen (the words scroll inside)', await fitsScreen(page))
    await snap(page, 'camera-hanzi')

    // Pinyin under every word; English is one translation of the whole chosen text, not word by word.
    await sw2(page, 'Pinyin'); await wait(150)
    w = await words(page)
    check('camera: the Pinyin switch shows pinyin under every word', w.every((x) => x.py !== null) && /lǎo\s?shī/.test(w.find((x) => x.text === '老師')?.py ?? ''), JSON.stringify(w.slice(0, 4)))
    await sw2(page, 'English')
    let tr = await translation(page)
    const sent = await page.evaluate(() => window.__translations)
    check('camera: the English switch translates the whole chosen text in one piece', /EN:今天天氣很好.*老師/.test(tr ?? '') && sent.length === 1 && /今天天氣很好.*老師/.test(sent[0]), `${tr} | ${JSON.stringify(sent)}`)
    check('camera: the translation is labelled as machine translation', /Machine translation/.test(tr ?? ''))
    check('camera: no per-word English under the words', !(await page.$('.cam-word .cam-en')))
    await snap(page, 'camera-all')

    // Brush across the first line: only it is chosen, and only it is translated.
    await page.evaluate(() => document.querySelector('.cam-photo').scrollIntoView({ block: 'center' }))
    await wait(100)
    const line0 = await page.$$eval('.cam-char[data-line="0"]', (cs) => cs.map((c) => +c.dataset.i))
    const a = await centre(page, `.cam-char[data-i="${line0[0]}"]`)
    const b = await centre(page, `.cam-char[data-i="${line0[line0.length - 1]}"]`)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 })
    await page.mouse.move(b.x, b.y, { steps: 6 })
    await page.mouse.up()
    await wait(150)
    w = await words(page)
    const on0 = await page.$$eval('.cam-char.on', (cs) => cs.map((c) => c.dataset.line))
    check('camera: brushing over the first line chooses just that line', on0.length === line0.length && on0.every((l) => l === '0') && w.some((x) => x.text === '天氣') && !w.some((x) => x.text === '老師'), `${JSON.stringify(on0)} ${JSON.stringify(w.map((x) => x.text))}`)
    check('camera: the count says how many characters are chosen', (await page.$eval('[data-camera="count"]', (e) => e.textContent)) === `${line0.length} characters chosen`)
    tr = await translation(page)
    check('camera: the translation follows the choice', /EN:今天天氣很好/.test(tr ?? '') && !/老師/.test(tr ?? ''), tr)

    // Brushing part of a line: from the first character touched to the last.
    const c1 = await centre(page, `.cam-char[data-i="${line0[2]}"]`)
    const c2 = await centre(page, `.cam-char[data-i="${line0[3]}"]`)
    await page.mouse.move(c1.x, c1.y); await page.mouse.down(); await page.mouse.move(c2.x, c2.y, { steps: 5 }); await page.mouse.up()
    await wait(150)
    check('camera: brushing two characters chooses those two', (await page.$$eval('.cam-char.on', (cs) => cs.map((c) => +c.dataset.i))).join() === `${line0[2]},${line0[3]}`)

    // A tap on the second line chooses that whole line.
    const line1 = await page.$$eval('.cam-char[data-line="1"]', (cs) => cs.map((c) => +c.dataset.i))
    const t1 = await centre(page, `.cam-char[data-i="${line1[1]}"]`)
    await page.mouse.click(t1.x, t1.y)
    await wait(150)
    w = await words(page)
    check('camera: tapping a line chooses that line', w.some((x) => x.text === '老師') && !w.some((x) => x.text === '天氣'), JSON.stringify(w.map((x) => x.text)))
    await tap(page, '[data-camera="all"]')
    await wait(150)
    check('camera: "Choose all the text" chooses everything again', (await page.$$eval('.cam-char.on', (cs) => cs.length)) === marks.all && !(await page.$('[data-camera="all"]')))
    await sw2(page, 'Pinyin'); await sw2(page, 'English'); await wait(150)

    // Tap a word: its readings and meaning, and where the books teach it.
    await tap(page, '.cam-word[data-word="老師"]')
    await page.waitForSelector('.cam-detail', { timeout: 3000 })
    const detail = await page.$eval('.cam-detail', (d) => d.innerText)
    check('camera: tapping a word shows its pinyin, meaning and lesson', /teacher/.test(detail) && /In your books: Book 1, lesson \d+/.test(detail), detail)
    const said0 = await page.evaluate(() => window.__said)
    await tap(page, '.cam-detail .play')
    check('camera: the word can be played', await page.waitForFunction((n) => window.__said > n, { timeout: 5000 }, said0).then(() => true, () => false))
    await tap(page, '.cam-word[data-word="天氣"]')
    await wait(150)
    const cedict = await page.$eval('.cam-detail', (d) => d.innerText)
    check('camera: a word outside the books gets its meaning from the dictionary', /weather/i.test(cedict), cedict)

    // Fixing the text re-splits it; a refused translation says why.
    await page.evaluate(() => { document.querySelector('.cam-fix').open = true })
    await page.$eval('.cam-fix textarea', (t) => { t.focus(); t.select() })
    await page.keyboard.press('Backspace')
    await page.type('.cam-fix textarea', '學生')
    await wait(150)
    w = await words(page)
    check('camera: correcting the text updates the words', w.length === 1 && w[0].text === '學生', JSON.stringify(w))
    await page.evaluate(() => { window.__translateFail = true })
    await sw2(page, 'English')
    tr = await translation(page)
    check('camera: a refused translation says so plainly', /Too many translations/.test(tr ?? ''), tr)
    await page.evaluate(() => { window.__translateFail = false })
    await sw2(page, 'English')

    // Kept on the device for offline use.
    const cached = await page.evaluate(async () => (await (await caches.open('tools-media-v1')).keys()).map((r) => new URL(r.url).pathname))
    check('camera: the reader and dictionary are kept on the device after first use', cached.some((p) => /cedict\/cedict-/.test(p)) && cached.some((p) => /chi_tra/.test(p)) && cached.some((p) => /\.wasm$/.test(p)), JSON.stringify(cached))

    // A photo of a textbook page (shadow, tilt, blur; Chinese lines with pinyin and English under them): only the Chinese is
    // marked, not the pinyin, the English or the shadows (which the reader guesses at with low confidence).
    await upload(page, 'textbook.jpg')
    await doneReading(page)
    const tb = await page.evaluate(() => ({
      marks: document.querySelectorAll('.cam-char').length,
      text: document.querySelector('.cam-fix textarea')?.value ?? '',
      words: [...document.querySelectorAll('.cam-word')].map((b) => b.dataset.word),
    }))
    check('camera: on a textbook photo only Chinese is marked (no pinyin, English or shadow guesses)', tb.marks >= 35 && tb.marks <= 60 && !/[A-Za-z]/.test(tb.text), `${tb.marks} marks: ${JSON.stringify(tb.text)}`)
    check('camera: the textbook lines are read', ['臺灣', '生日', '今年'].every((x) => tb.words.includes(x)) && tb.words.some((x) => x.startsWith('星期')), JSON.stringify(tb.words))
    await snap(page, 'camera-textbook')
    // Zoom: the + button enlarges the photo inside its box, a drag from outside the text moves it, and "Read this part
    // again" reads only the part on screen and keeps the rest.
    const hanzi = (s) => (s.match(/\p{Script=Han}/gu) ?? []).length
    const zoomOf = () => page.$eval('[data-camera="view"]', (v) => ({ z: +v.dataset.zoom, wide: v.querySelector('.cam-photo').offsetWidth / v.clientWidth, sl: v.scrollLeft, st: v.scrollTop }))
    check('camera: no "Read this part again" before zooming in', !(await page.$('[data-camera="again"]')))
    await tap(page, '[data-camera="zoom-in"]')
    await tap(page, '[data-camera="zoom-in"]')
    const z1 = await zoomOf()
    check('camera: + zooms the photo inside its box (2.25x), centred', Math.abs(z1.z - 2.25) < 0.01 && Math.abs(z1.wide - 2.25) < 0.05 && z1.sl > 0 && z1.st > 0, JSON.stringify(z1))
    const zoomBtns = await page.$$eval('.cam-zoom-btn', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return r.width >= 43.5 && r.height >= 43.5 && !!b.getAttribute('aria-label') }))
    check('camera: the zoom buttons are 44px and named', zoomBtns.length === 2 && zoomBtns.every(Boolean))
    // A two-finger pinch (synthetic pointers): spreading the fingers from 40 to 80 px doubles the zoom.
    const pz = await page.evaluate(() => {
      const el = document.querySelector('.cam-photo'); const r = el.getBoundingClientRect()
      const v = document.querySelector('[data-camera="view"]').getBoundingClientRect()
      const cx = v.left + v.width / 2, cy = v.top + v.height / 2
      const ev = (type, id, x) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: cy, bubbles: true, isPrimary: id === 11, pointerType: 'touch' }))
      ev('pointerdown', 11, cx - 20); ev('pointerdown', 12, cx + 20); ev('pointermove', 12, cx + 60); ev('pointerup', 12, cx + 60); ev('pointerup', 11, cx - 20)
      return r.width
    })
    await page.waitForFunction(() => +document.querySelector('[data-camera="view"]').dataset.zoom > 4, { timeout: 3000 }).catch(() => {})
    const z2 = await zoomOf()
    check('camera: pinching out zooms in (2.25x to about 4.5x)', z2.z > 4.3 && z2.z < 4.7, JSON.stringify({ ...z2, pz }))
    await tap(page, '[data-camera="zoom-out"]')
    await tap(page, '[data-camera="zoom-out"]')
    const marksBefore = await page.$$eval('.cam-char', (cs) => cs.length)
    await tap(page, '[data-camera="again"]')
    await page.waitForSelector('[data-camera="again-note"]', { timeout: 60000 }).catch(() => {})
    const ag = await page.evaluate(() => ({
      marks: document.querySelectorAll('.cam-char').length, note: document.querySelector('[data-camera="again-note"]')?.textContent ?? '',
      text: document.querySelector('.cam-fix textarea')?.value ?? '', words: [...document.querySelectorAll('.cam-word')].map((b) => b.dataset.word),
    }))
    check('camera: "Read this part again" reads the part on screen and keeps the rest of the page', /Read again|Found \d+ more/.test(ag.note) && hanzi(ag.text) >= hanzi(tb.text) && !/[A-Za-z]/.test(ag.text) && ['臺灣', '生日', '今年'].filter((x) => ag.words.includes(x)).length >= 2, JSON.stringify({ marksBefore, ...ag }))
    await snap(page, 'camera-zoomed')
    while ((await zoomOf()).z > 1) await tap(page, '[data-camera="zoom-out"]')
    check('camera: zooming back out shows the whole photo again', (await zoomOf()).wide < 1.01 && !(await page.$('[data-camera="again"]')))
    check('camera: no credits or licence text on the tool page (they are in Settings)', !/CC-CEDICT|licen[cs]e|Tesseract/i.test(await page.$eval('.camera-tool', (e) => e.innerText)))

    // A photo with no Chinese gets a plain message.
    await upload(page, 'latin.png')
    await doneReading(page)
    check('camera: a photo without Chinese says so calmly', !!(await page.$('[data-camera="none"]')))

    // 320px, dark.
    const small = await newPage(ctx, { tag: 'CAM320', width: 320, height: 640, scheme: 'dark' })
    await fakeTranslate(small)
    await small.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await small.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await tab(small, 'Tools')
    await small.waitForSelector('[data-tool="camera"]')
    await tap(small, '[data-tool="camera"]')
    await small.waitForSelector('.camera-tool')
    await upload(small, 'sign.png')
    await doneReading(small)
    await small.evaluate(() => [...document.querySelectorAll('.cam-switch input')].forEach((i) => i.click()))
    await translation(small)
    check('camera 320px: no horizontal scroll with pinyin and the translation on', await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check('camera 320px: buttons and word cards are at least 44px', await small.$$eval('.cam-file, .cam-word, .cam-switch, .tools-back', (els) => els.every((x) => x.getBoundingClientRect().height >= 44)))
    check('camera 320px: the photo fits the screen', await small.$eval('.cam-photo', (p) => p.getBoundingClientRect().right <= window.innerWidth + 0.5 && p.getBoundingClientRect().height <= window.innerHeight * 0.31))
    check('camera 320px: everything fits one screen', await fitsScreen(small))
    await snap(small, 'camera-dark-320')
    await small.close()
    await page.close()
  } finally {
    await ctx.close()
  }
  await handwriting()
}

const MEDIANS = (ch) => JSON.parse(readFileSync(resolve(APP, 'node_modules/hanzi-writer-data', `${ch}.json`), 'utf8')).medians
/** Writes a character in the square with the mouse, stroke by stroke, along its real stroke centre lines. */
async function writeChar(page, ch) {
  await page.evaluate(() => document.querySelector('.hw-pad').scrollIntoView({ block: 'center' }))
  await wait(80)
  const r = await page.$eval('.hw-pad', (c) => { const b = c.getBoundingClientRect(); return { x: b.left, y: b.top, s: b.width } })
  const at = ([x, y]) => ({ x: r.x + 8 + (x / 1024) * (r.s - 16), y: r.y + 8 + ((900 - y) / 1024) * (r.s - 16) })
  for (const stroke of MEDIANS(ch)) {
    const [p0, ...rest] = stroke.map(at)
    await page.mouse.move(p0.x, p0.y)
    await page.mouse.down()
    for (const p of rest) await page.mouse.move(p.x, p.y, { steps: 3 })
    await page.mouse.up()
  }
  await wait(100)
}
const candidates = (page) => page.$$eval('.hw-candidate', (bs) => bs.map((b) => b.dataset.candidate))

/** The Handwriting tool: write characters in the square, pick them from the closest matches, read the text back. */
async function handwriting() {
  console.log('\n== Tools: Handwriting ==')
  const ctx = await env.browser.createBrowserContext()
  try {
    const page = await newPage(ctx, { tag: 'HW' })
    await fakeTranslate(page)
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await page.evaluate(() => navigator.serviceWorker?.ready)
    await tab(page, 'Tools')
    await page.waitForSelector('[data-tool="handwriting"]', { timeout: 8000 })
    await tap(page, '[data-tool="handwriting"]')
    await page.waitForSelector('.handwriting-tool', { timeout: 8000 })
    check('handwriting: the heading has focus', await page.evaluate(() => document.activeElement?.tagName === 'H2' && document.activeElement.textContent === 'Handwriting'))
    const ready = await page.waitForSelector('.hw-pad:not(.off)', { timeout: 20000 }).then(() => true, () => false)
    check('handwriting: the writing square gets ready', ready)
    check('handwriting: the text starts empty, without tutorial text or credits', !!(await page.$('[data-hw="empty"]')) && (await page.$eval('[data-hw="empty"]', (e) => e.innerText.trim())) === '' && !/CC-CEDICT|licen[cs]e|Hanzi/i.test(await page.$eval('.handwriting-tool', (e) => e.innerText)))
    const pad = await page.$eval('.hw-pad', (c) => { const b = c.getBoundingClientRect(); return { w: b.width, h: b.height, below: b.top > document.querySelector('.hw-text').getBoundingClientRect().bottom } })
    check('handwriting: the square is square and sits below the text', Math.abs(pad.w - pad.h) < 1 && pad.w >= 180 && pad.below, JSON.stringify(pad))
    check('handwriting: text, square and buttons fit one screen', await fitsScreen(page))

    // Write 你: the closest characters appear above the square.
    await writeChar(page, '你')
    let cand = await candidates(page)
    check('handwriting: writing 你 lists it among the closest characters', cand.slice(0, 3).includes('你'), JSON.stringify(cand))
    await snap(page, 'handwriting-candidates')
    await page.$eval('[data-candidate="你"]', (b) => b.click())
    await wait(100)
    check('handwriting: picking a character adds it and clears the square', (await page.$$eval('.cam-word', (bs) => bs.map((b) => b.dataset.word))).join() === '你' && (await candidates(page)).length === 0)

    // Undo a stroke and clear the square.
    await writeChar(page, '好')
    cand = await candidates(page)
    check('handwriting: writing 好 lists it among the closest characters', cand.slice(0, 3).includes('好'), JSON.stringify(cand))
    await tap(page, '[data-hw="undo"]')
    await wait(80)
    const afterUndo = await candidates(page)
    check('handwriting: Undo stroke takes back the last stroke', JSON.stringify(afterUndo) !== JSON.stringify(cand) && afterUndo.length > 0)
    await tap(page, '[data-hw="clear"]')
    await wait(80)
    check('handwriting: Clear square empties it', (await candidates(page)).length === 0 && (await page.$eval('[data-hw="undo"]', (x) => x.disabled)))
    await writeChar(page, '好')
    await page.$eval('[data-candidate="好"]', (x) => x.click())
    await wait(100)
    let w = await words(page)
    check('handwriting: two characters make a word (你好)', w.length === 1 && w[0].text === '你好', JSON.stringify(w))

    // Punctuation, pinyin and the translation of the whole text.
    await page.evaluate(() => [...document.querySelectorAll('.hw-mark')].find((x) => x.textContent === '。')?.click())
    await sw2(page, 'Pinyin'); await wait(100)
    w = await words(page)
    check('handwriting: the Pinyin switch shows the pinyin', /nǐ\s?hǎo/.test(w[0]?.py ?? ''), JSON.stringify(w))
    await sw2(page, 'English')
    const tr = await translation(page)
    check('handwriting: the English switch translates what was written', /EN:你好。/.test(tr ?? ''), tr)
    await snap(page, 'handwriting-text')

    // Delete the last character, then leave and come back: the text is kept.
    await tap(page, '[data-hw="delete"]')
    await wait(80)
    check('handwriting: Delete removes the last character', !(await page.$$eval('.cam-other', (s) => s.map((x) => x.textContent).join(''))).includes('。'))
    await tap(page, '.tools-back')
    await page.waitForSelector('[data-tool="handwriting"]', { timeout: 5000 })
    await tap(page, '[data-tool="handwriting"]')
    await page.waitForSelector('.hw-pad:not(.off)', { timeout: 10000 })
    w = await words(page)
    check('handwriting: the text is kept when you leave and come back', w.length === 1 && w[0].text === '你好', JSON.stringify(w))
    await tap(page, '[data-hw="clear-all"]')
    await wait(80)
    check('handwriting: Clear all empties the text', !!(await page.$('[data-hw="empty"]')))
    const cached = await page.evaluate(async () => (await (await caches.open('tools-media-v1')).keys()).map((r) => new URL(r.url).pathname))
    check('handwriting: the character shapes are kept on the device', cached.some((p) => /handwriting\/strokes-/.test(p)), JSON.stringify(cached))

    // The credits and licences moved to Settings -> Help and about -> About.
    await openSettings(page, 'Help and about')
    await page.waitForSelector('details.credits', { timeout: 5000 })
    await page.$eval('details.credits', (d) => { d.open = true })
    const credits = await page.$eval('details.credits', (d) => ({ text: d.innerText, links: [...d.querySelectorAll('a')].map((a) => a.getAttribute('href')) }))
    check('credits: Help and about lists the dictionary, text reader, stroke data and translation with their licences',
      ['CC-CEDICT', 'MDBG', 'Attribution-ShareAlike 4.0', 'Tesseract', 'Apache License 2.0', 'Make Me a Hanzi', 'Arphic Public License', 'Hanzi Writer', 'M2M100'].every((s) => credits.text.includes(s))
        && credits.links.includes('https://cc-cedict.org/wiki/') && credits.links.includes('https://creativecommons.org/licenses/by-sa/4.0/'), credits.text.slice(0, 300))
    check('credits: the Arphic licence text opens', await page.evaluate(() => fetch('/hanzi/LICENSE-ARPHIC.txt').then((r) => r.ok)))

    // 320px, dark: the square fits, controls are big enough.
    const small = await newPage(ctx, { tag: 'HW320', width: 320, height: 640, scheme: 'dark' })
    await small.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await small.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await tab(small, 'Tools')
    await small.waitForSelector('[data-tool="handwriting"]')
    await tap(small, '[data-tool="handwriting"]')
    await small.waitForSelector('.hw-pad:not(.off)', { timeout: 20000 })
    await writeChar(small, '人')
    check('handwriting 320px: writing 人 finds it', (await candidates(small)).slice(0, 3).includes('人'), JSON.stringify(await candidates(small)))
    check('handwriting 320px: no horizontal scroll', await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check('handwriting 320px: everything fits one screen, with a usable square', await fitsScreen(small) && (await small.$eval('.hw-pad', (c) => c.getBoundingClientRect().width)) >= 150)
    check('handwriting 320px: buttons are at least 44px', await small.$$eval('.handwriting-tool button', (els) => els.every((x) => x.getBoundingClientRect().height >= 44)))
    await snap(small, 'handwriting-dark-320')
    await small.close()
    await page.close()
  } finally {
    await ctx.close()
  }
}
