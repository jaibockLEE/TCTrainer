// Tools tab and the Dictionary tool: the tab and its list, search (hanzi, pinyin with/without tones, English), the "Search in"
// field, book chips and the lesson picker, the four sorts, Show more, playing a word, the phone's Back button, the search
// surviving a tab switch, 320px layout and light/dark screenshots.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, ROOT, check, env, newPage, wait } from './harness.mjs'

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
  await camera()
}

const FIX = (name) => resolve(ROOT, 'fixtures/ocr', name)
const words = (page) => page.$$eval('.cam-word', (bs) => bs.map((b) => ({ text: b.dataset.word, book: b.classList.contains('book'), py: b.querySelector('.cam-py')?.textContent ?? null, en: b.querySelector('.cam-en')?.textContent ?? null })))
const upload = async (page, file) => { const input = await page.$('input[data-camera="choose"]'); await input.uploadFile(FIX(file)) }
const doneReading = (page) => page.waitForFunction(() => !document.querySelector('.cam-progress') && (document.querySelector('.cam-word') || document.querySelector('[data-camera="none"]') || document.querySelector('.cam-error')), { timeout: 90000 }).then(() => true, () => false)

/** The Camera tool: a printed photo is read on the device, split into words, hanzi only until the switches are on. */
async function camera() {
  console.log('\n== Tools: Camera (read hanzi from a photo) ==')
  const ctx = await env.browser.createBrowserContext()
  try {
    const page = await newPage(ctx, { tag: 'CAM' })
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    // The reader and dictionary are not part of the app download.
    const sw = await page.evaluate(() => fetch('/sw.js').then((r) => r.text()))
    check('camera: the reader and dictionary are not precached with the app', !/ocr\/|cedict\//.test(sw))
    await page.evaluate(() => navigator.serviceWorker?.ready)

    await tab(page, 'Tools')
    await page.waitForSelector('[data-tool="camera"]', { timeout: 8000 })
    await tap(page, '[data-tool="camera"]')
    await page.waitForSelector('.camera-tool', { timeout: 8000 })
    check('camera: the heading has focus', await page.evaluate(() => document.activeElement?.tagName === 'H2' && document.activeElement.textContent === 'Camera'))
    check('camera: "Take a photo" opens the back camera, "Choose a photo" the gallery', await page.evaluate(() => document.querySelector('input[data-camera="take"]')?.getAttribute('capture') === 'environment' && !document.querySelector('input[data-camera="choose"]')?.hasAttribute('capture')))

    await upload(page, 'sign.png')
    const read = await doneReading(page)
    let w = await words(page)
    check('camera: the photo is read and split into words', read && ['今天', '天氣', '老師'].every((t) => w.some((x) => x.text === t)), JSON.stringify(w.map((x) => x.text)))
    check('camera: by default only the hanzi show (no pinyin, no English)', w.length > 0 && w.every((x) => x.py === null && x.en === null))
    check('camera: book words are marked', w.find((x) => x.text === '老師')?.book === true)
    await snap(page, 'camera-hanzi')

    // The switches reveal pinyin, then English, for every word.
    const sw2 = (label) => page.evaluate((l) => { [...document.querySelectorAll('.cam-switch')].find((s) => s.textContent.trim() === l)?.querySelector('input').click() }, label)
    await sw2('Pinyin'); await wait(150)
    w = await words(page)
    check('camera: the Pinyin switch shows pinyin under every word', w.every((x) => x.py !== null && x.en === null) && /lǎo\s?shī/.test(w.find((x) => x.text === '老師')?.py ?? ''), JSON.stringify(w.slice(0, 4)))
    await sw2('English'); await wait(150)
    w = await words(page)
    check('camera: the English switch adds English', w.every((x) => x.en !== null) && /teacher/.test(w.find((x) => x.text === '老師')?.en ?? ''), JSON.stringify(w.slice(0, 4)))
    await snap(page, 'camera-all')
    await sw2('Pinyin'); await sw2('English'); await wait(150)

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

    // Fixing the text re-splits it.
    await page.evaluate(() => { document.querySelector('.cam-fix').open = true })
    await page.$eval('.cam-fix textarea', (t) => { t.focus(); t.select() })
    await page.keyboard.press('Backspace')
    await page.type('.cam-fix textarea', '學生')
    await wait(150)
    w = await words(page)
    check('camera: correcting the text updates the words', w.length === 1 && w[0].text === '學生', JSON.stringify(w))

    // Drag a box: only that part is read.
    const box = await page.$eval('.cam-photo', (d) => { const r = d.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })
    await page.evaluate(() => document.querySelector('.cam-photo').scrollIntoView({ block: 'center' }))
    const b2 = await page.$eval('.cam-photo', (d) => { const r = d.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })
    await page.mouse.move(b2.x + 2, b2.y + b2.h * 0.36)
    await page.mouse.down()
    await page.mouse.move(b2.x + b2.w * 0.5, b2.y + b2.h * 0.6, { steps: 5 })
    await page.mouse.move(b2.x + b2.w * 0.75, b2.y + b2.h * 0.8, { steps: 5 })
    await page.mouse.up()
    const part = await page.waitForSelector('[data-camera="read-part"]', { timeout: 3000 }).then(() => true, () => false)
    check('camera: dragging on the photo offers "Read this part"', part, JSON.stringify(box))
    if (part) {
      await tap(page, '[data-camera="read-part"]')
      await doneReading(page)
      w = await words(page)
      check('camera: only the chosen part (the second line) is read', w.some((x) => x.text === '老師') && !w.some((x) => x.text === '天氣' || x.text === '今天'), JSON.stringify(w.map((x) => x.text)))
    }

    // Kept on the device for offline use.
    const cached = await page.evaluate(async () => (await (await caches.open('tools-media-v1')).keys()).map((r) => new URL(r.url).pathname))
    check('camera: the reader and dictionary are kept on the device after first use', cached.some((p) => /cedict\/cedict-/.test(p)) && cached.some((p) => /chi_tra/.test(p)) && cached.some((p) => /\.wasm$/.test(p)), JSON.stringify(cached))

    // A photo with no Chinese gets a plain message.
    await upload(page, 'latin.png')
    await doneReading(page)
    check('camera: a photo without Chinese says so calmly', !!(await page.$('[data-camera="none"]')))

    // 320px, dark.
    const small = await newPage(ctx, { tag: 'CAM320', width: 320, height: 640, scheme: 'dark' })
    await small.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await small.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await tab(small, 'Tools')
    await small.waitForSelector('[data-tool="camera"]')
    await tap(small, '[data-tool="camera"]')
    await small.waitForSelector('.camera-tool')
    await upload(small, 'sign.png')
    await doneReading(small)
    await small.evaluate(() => [...document.querySelectorAll('.cam-switch input')].forEach((i) => i.click()))
    await wait(200)
    check('camera 320px: no horizontal scroll with pinyin and English on', await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check('camera 320px: buttons and word cards are at least 44px', await small.$$eval('.cam-file, .cam-word, .cam-switch, .tools-back', (els) => els.every((x) => x.getBoundingClientRect().height >= 44)))
    await snap(small, 'camera-dark-320')
    await small.close()
    await page.close()
  } finally {
    await ctx.close()
  }
}
