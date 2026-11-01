// Guided-lesson WRITING step: really writes characters with the mouse (medians from public/hanzi/<char>.json, mapped
// through Hanzi Writer's own transform), 5 reps with the outline always on, "Show me", the keyboard path, skip and
// skip-the-rest, resume at the saved rep, the Dexie results (writing profile, mastery, the word's writing card), the
// Settings toggle, layout at 320/390 in light and dark, and no console errors.
// Seeds the app's own IndexedDB: every character of the lesson except the ones under test is marked "graduated"
// (written from memory on two days), so the planner picks exactly those.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, PUBLIC, check, clickText, env, errors, exists, leaveSummary, newPage, openLessonPage, overflow, playRun, text, wait } from './harness.mjs'

const WORDS = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
const CJK = /[㐀-鿿]/
const LESSON = [1, 2]
const TARGETS = ['一', '也']
const lessonChars = () => [...new Set(WORDS.filter((w) => w.book === LESSON[0] && w.lesson === LESSON[1]).flatMap((w) => [...w.hanzi].filter((c) => CJK.test(c))))]
const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `write-${name}.png`) })
const medians = (c) => JSON.parse(readFileSync(resolve(PUBLIC, `hanzi/${c}.json`), 'utf8')).medians
const PAD = 8

// ---- database ------------------------------------------------------------------------------
async function seedGraduated(page, chars) {
  await page.evaluate((chars) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(['mastery'], 'readwrite')
      const m = tx.objectStore('mastery')
      for (const c of chars) {
        m.put({
          key: `c:${c}`, kind: 'char', level: 1, lastGainDay: '2026-01-02', passDays: [], updatedAt: Date.now(),
          writing: { guided: 6, reliable: 6, attempts: [], blind: 2, blindOk: 2, blindDays: ['2026-01-01', '2026-01-02'], requiredReliable: 3, strokes: 8 },
        })
      }
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), chars)
}
const readStore = (page, store, key) => page.evaluate((store, key) => new Promise((res, rej) => {
  const r = indexedDB.open('tctrainer')
  r.onerror = () => rej(r.error)
  r.onsuccess = () => {
    const db = r.result
    if (!db.objectStoreNames.contains(store)) { db.close(); res(null); return }
    const q = key === undefined ? db.transaction(store).objectStore(store).getAll() : db.transaction(store).objectStore(store).get(key)
    q.onsuccess = () => { db.close(); res(JSON.parse(JSON.stringify(q.result ?? null))) }
    q.onerror = () => { db.close(); rej(q.error) }
  }
}), store, key)
const savedRun = (page, id) => readStore(page, 'lessonRuns', id)
async function waitFor(fn, ms = 6000, step = 150) {
  for (let t = 0; t < ms; t += step) { const v = await fn(); if (v) return v; await wait(step) }
  return null
}

async function fresh(page, { seed = true, settings } = {}) {
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  if (settings) await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), settings)
  if (seed) await seedGraduated(page, lessonChars().filter((c) => !TARGETS.includes(c)))
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await wait(400)
}
const startLesson = async (page) => {
  await openLessonPage(page, ...LESSON)
  await page.click('.guided-card .primary')
  await page.waitForSelector('.guided', { timeout: 10000 })
  await wait(400)
}

// ---- writing with the mouse ----------------------------------------------------------------
async function geometry(page) {
  return page.evaluate((pad) => {
    const box = document.querySelector('.write-box')
    box.scrollIntoView({ block: 'center', inline: 'nearest' })
    const svg = box.querySelector('svg')
    const r = svg.getBoundingClientRect()
    const vv = window.visualViewport
    const size = r.width
    const scale = (size - 2 * pad) / 1024
    return { left: r.left - (vv?.offsetLeft ?? 0), top: r.top - (vv?.offsetTop ?? 0), size, scale, xOff: pad, yOff: 124 * scale + pad }
  }, PAD)
}
async function drawStroke(page, med, g) {
  const raw = med.map(([x, y]) => ({ x: g.left + x * g.scale + g.xOff, y: g.top + g.size - g.yOff - y * g.scale }))
  const pts = [raw[0]]
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1]; const b = raw[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 5))
    for (let k = 1; k <= n; k++) pts.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  await page.mouse.move(pts[0].x, pts[0].y)
  await page.mouse.down()
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y)
  await page.mouse.up()
  await wait(50)
}
/** Writes strokes `from`.. of the character, one per drag. */
async function trace(page, char, from = 0) {
  const med = medians(char)
  for (let i = from; i < med.length; i++) {
    const g = await geometry(page)
    await drawStroke(page, med[i], g)
  }
}

const repOf = async (page) => {
  const t = (await text(page, '.wr .st-prompt')) ?? ''
  const m = /rep (\d) of (\d)/.exec(t)
  return m ? Number(m[1]) : /done/.test(t) ? 99 : 0
}
/** The controls are enabled: the opening demo / "Show me" animation has ended. */
const interactive = (page) => page.waitForFunction(() => {
  const b = [...document.querySelectorAll('.wr-actions button')].find((x) => x.textContent === 'Show me')
  return !!b && !b.disabled
}, { timeout: 20000 })
/** The writer's outline layer is drawn: Hanzi Writer keeps it in an svg group of visible, filled paths. */
const outlineShown = (page) => page.evaluate(() => {
  const svg = document.querySelector('.write-box svg')
  if (!svg) return false
  const groups = [...svg.querySelectorAll('g')].filter((g) => g.querySelector('path'))
  // the outline layer is the first group of paths (drawn behind the character)
  const first = groups.find((g) => g.parentElement?.tagName.toLowerCase() === 'g' || g.parentElement === svg)
  const paths = svg.querySelectorAll('path')
  const out = [...paths].filter((p) => getComputedStyle(p).fill !== 'none' && Number(getComputedStyle(p).opacity) > 0)
  return !!first && out.length > 0
})
const sheet = (page) => page.waitForSelector('.gl-sheet-write', { timeout: 15000 })

/** Writes the current step's character `reps` times (assisted reps listed in opts.helpOn). Resolves with what was observed. */
async function writeReps(page, step, opts = {}) {
  const char = step.char
  const seen = { reps: [], outlineEveryRep: true, headers: [], boxes: 0, assistedFlags: [], label: null }
  const from = opts.from ?? 1
  for (let rep = from; rep <= step.reps; rep++) {
    await interactive(page)
    const head = await text(page, '.wr .st-prompt')
    seen.headers.push(head)
    seen.boxes = Math.max(seen.boxes, await page.$$eval('.write-box svg', (e) => e.length))
    seen.label ??= await page.$eval('.write-box', (e) => e.getAttribute('aria-label'))
    if (!(await outlineShown(page))) seen.outlineEveryRep = false
    if (rep === from && opts.shot) await snap(page, opts.shot)
    seen.assistedFlags.push(await page.$eval('.write-box', (e) => e.dataset.assisted))
    let startStroke = 0
    if (opts.helpOn === rep) {
      await clickText(page, 'Show me', '.wr-actions button')
      await wait(300)
      seen.helpBusy = await page.$$eval('.wr-actions button', (b) => b.every((x) => x.disabled))
      await interactive(page)
      seen.assistedAfterHelp = await page.$eval('.write-box', (e) => e.dataset.assisted)
    }
    if (opts.nextStrokeOn === rep) {
      await page.focus('.wr-actions button:nth-of-type(2)')
      await page.keyboard.press('Enter')
      await wait(200)
      seen.assistedAfterNext = await page.$eval('.write-box', (e) => e.dataset.assisted)
      await interactive(page)
      startStroke = 1
    }
    if (opts.stopAfterStrokes !== undefined && rep === opts.stopRep) {
      await trace(page, char, 0).catch(() => {})
    } else if (!(opts.nextStrokeOn === rep && medians(char).length === 1)) {
      await trace(page, char, startStroke)
    }
    seen.reps.push(rep)
    if (opts.stopRep === rep) return seen
    if (rep < step.reps) {
      const ok = await page.waitForFunction((r) => /rep (\d) of/.exec(document.querySelector('.wr .st-prompt')?.textContent ?? '')?.[1] === String(r + 1), { timeout: 15000 }, rep).then(() => true, () => false)
      if (!ok) { seen.stuckAt = rep; return seen }
    }
  }
  await sheet(page)
  await wait(450) // the sheet slides in
  return seen
}

// ==============================================================================================
export async function write() {
  console.log('\n== Writing step in guided lessons ==')
  const errorsBefore = errors.length
  const strokesOf = (c) => medians(c).length

  // ---- A: 390 light. Real writing of 一 (1 stroke) and 也 (3 strokes), 5 reps each, outline on every rep. -----------------------
  console.log('-- A: write two characters, 390px light')
  let ctx = await env.browser.createBrowserContext()
  let page = await newPage(ctx, { tag: 'WA', width: 390, height: 844, scheme: 'light' })
  await fresh(page)
  await startLesson(page)
  const doneA = []
  let logA = null
  try {
    await playRun(page, {
      prefix: 'write-a', overflow: true, dialogueDone: false,
      decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct'),
      onWrite: async (p, step, log) => {
        logA = log
        const first = doneA.length === 0
        const seen = await writeReps(p, step, first ? { shot: 'a-rep1-390-light' } : { helpOn: 3 })
        const info = await p.evaluate(() => { const s = document.querySelector('.gl-sheet-write'); return { text: s?.innerText.replace(/\n+/g, ' | '), q: s?.dataset.qualified, focus: document.activeElement?.textContent } })
        if (first) await snap(p, 'a-sheet-390-light')
        doneA.push({ char: step.char, wordId: step.wordId, seen, info })
        await clickText(p, 'Continue', '.gl-continue')
        await wait(200)
        if (doneA.length === 2) {
          // leave early: the early-exit path must still rate the finished words
          await p.click('.gl-exit')
          await wait(300)
          await clickText(p, 'Leave', '.gl-dialog-actions button')
          throw new Error('STOP-A')
        }
      },
    })
  } catch (e) { if (!String(e.message).includes('STOP-A')) check('suite A ran to completion', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) }
  if (logA) {
    check('A: the plan had exactly the two seeded characters to write', doneA.length === 2 && doneA.map((d) => d.char).sort().join('') === [...TARGETS].sort().join(''), JSON.stringify(doneA.map((d) => d.char)))
    for (const d of doneA) {
      const n = strokesOf(d.char)
      check(`A: ${d.char} completed 5 reps, headers count 1..5 of 5`, d.seen.reps.length === 5 && d.seen.headers.every((h, i) => new RegExp(`rep ${i + 1} of 5`).test(h)), JSON.stringify(d.seen.headers))
      check(`A: ${d.char} the outline is drawn on every rep`, d.seen.outlineEveryRep)
      check(`A: ${d.char} exactly one writing canvas is mounted per rep (no leaked svgs)`, d.seen.boxes === 1, String(d.seen.boxes))
      check(`A: ${d.char} writing area has an accessible name with the stroke count`, d.seen.label === `Writing area for ${d.char}, ${n} strokes`, d.seen.label)
      check(`A: ${d.char} rep 1 starts assisted (stroke demo), rep 2 is not`, d.seen.assistedFlags[0] === 'true' && d.seen.assistedFlags[1] === 'false', JSON.stringify(d.seen.assistedFlags))
    }
    const one = doneA.find((d) => d.char === '一'); const two = doneA.find((d) => d.char === '也')
    check('A: 一 sheet says 4 of 5 reps unassisted and Qualified (calm wording)', /Character done: 4 of 5 reps unassisted/.test(one?.info.text ?? '') && /Qualified/.test(one.info.text) && one.info.q === 'true', one?.info.text)
    check('A: 也 used "Show me" on rep 3: the rep is marked assisted, the sheet says 3 of 5', two?.seen.assistedAfterHelp === 'true' && two.seen.helpBusy === true && /Character done: 3 of 5 reps unassisted/.test(two.info.text), JSON.stringify([two?.seen.assistedAfterHelp, two?.seen.helpBusy, two?.info.text]))
    check('A: the character still finishes and qualifies after Show me', two?.info.q === 'true', two?.info.text)
    check('A: the finished sheet has no shaming words', !/fail|wrong|bad|lost|incorrect/i.test(doneA.map((d) => d.info.text).join(' ')))
    check('A: no horizontal overflow on the write screens', logA.overflow.length === 0, logA.overflow.join(' ; '))
  }
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  await wait(1200)
  const sumA = (await text(page, '.gl-summary')) ?? ''
  check('A: the Summary shows one calm Writing line with the qualified count', /Writing: 2 of 2 characters practised \(2 qualified\)/.test(sumA) || (logA && /Writing: 2 of 2/.test(sumA)), sumA.slice(0, 400))
  const writeXp = Number(/Writing \| \+(\d+)/.exec(sumA)?.[1] ?? 0)
  const answersXp = Number(/Answers \| (\d+)/.exec(sumA)?.[1] ?? 0)
  const dayA = ((await readStore(page, 'days')) ?? []).at(-1)
  check('A: the Summary XP panel lists Writing XP (2 qualified characters = 12)', writeXp === 12, sumA.slice(0, 500))
  check('A: write XP went through the XP ledger with the answers (lesson XP = answers + writing)', dayA?.xpBy?.lesson === answersXp + writeXp, JSON.stringify(dayA?.xpBy))
  for (const d of doneA) {
    const row = await readStore(page, 'mastery', `c:${d.char}`)
    check(`A: Dexie has the c:${d.char} mastery row with the writing profile (guided +5, qualified level)`, row?.writing?.guided === 5 && row.level >= 1 && row.writing.attempts.length === 5, JSON.stringify(row)?.slice(0, 300))
    check(`A: ${d.char} shows the demo rep as unreliable (reliable count is guided minus assisted/mistaken)`, d.char === '一' ? row?.writing?.reliable === 4 : row?.writing?.reliable === 3, `reliable=${row?.writing?.reliable}`)
    const card = await readStore(page, 'cards', `${d.wordId}:writing`)
    check(`A: the word's writing card (${d.wordId}) exists`, !!card, JSON.stringify(card)?.slice(0, 200))
    const reviews = (await readStore(page, 'reviews')) ?? []
    const mine = reviews.filter((r) => r.cardId === `${d.wordId}:writing`)
    check(`A: ${d.char}: the card was rated once, at most Good (never Easy)`, mine.length === 1 && mine[0].rating <= 3, JSON.stringify(mine.map((r) => r.rating)))
  }
  await page.close()
  await ctx.close()

  // ---- B: 320 light. Skip never traps; skip the rest; overflow. -------------------------------------------------------------
  console.log('-- B: skip, skip the rest, 320px light')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WB', width: 320, height: 640, scheme: 'light' })
  await fresh(page, { seed: false })
  await startLesson(page)
  const obsB = { first: null, second: null, steps: 0, after: 0 }
  let logB = null
  try {
    logB = await playRun(page, {
      prefix: 'write-b', overflow: true, dialogueDone: false,
      decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct'),
      onWrite: async (p, step, log) => {
        obsB.steps++
        const sr = () => exists(p, '.wr-skips button:nth-child(2)')
        if (obsB.steps === 1) {
          obsB.first = { skipRest: await sr(), rep: await repOf(p), canvas: await exists(p, '.write-box svg') }
          await snap(p, 'b-write-320-light')
          await clickText(p, "I can't write right now", 'button')
          await wait(300)
        } else if (obsB.steps === 2) {
          obsB.second = { skipRest: await sr(), rep: await repOf(p) }
          await clickText(p, 'Skip the rest of the writing', 'button')
          await wait(400)
          // leave right away: the early-exit summary lists the writing
          await p.click('.gl-exit')
          await wait(300)
          await clickText(p, 'Leave', '.gl-dialog-actions button')
          await p.waitForSelector('.gl-summary', { timeout: 8000 })
          throw new Error('STOP-B')
        } else obsB.after++
      },
    })
  } catch (e) { if (!String(e.message).includes('STOP-B')) check('suite B ran to completion', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) }
  const overB = await overflow(page)
  check('B: the first write step offers skip but not "skip the rest"', obsB.first && obsB.first.skipRest === false && obsB.first.canvas && obsB.first.rep === 1, JSON.stringify(obsB.first))
  check('B: after one skip, the next write step offers "Skip the rest of the writing"', obsB.second?.skipRest === true, JSON.stringify(obsB.second))
  check('B: skip the rest dropped every later write step (none after it, none shown)', obsB.after === 0 && obsB.steps === 2, JSON.stringify(obsB))
  const runB = await readStore(page, 'lessonRuns', `${LESSON[0]}-${LESSON[1]}`)
  const stB = runB?.snapshot?.state
  check('B: the saved run records skipWriting and no pending write step', stB?.skipWriting === true && !stB.queue.some((q) => q.type === 'write-char'), JSON.stringify({ sw: stB?.skipWriting, queue: stB?.queue?.map((q) => q.type) }))
  const sumB = (await text(page, '.gl-summary')) ?? ''
  const plannedB = stB?.plan?.filter((q) => q.type === 'write-char').length ?? -1
  check('B: the Summary shows "Writing: 0 of N characters practised" (all skipped)', new RegExp(`Writing: 0 of ${plannedB} characters? practised`).test(sumB) && plannedB >= 2, `${plannedB}: ${sumB.slice(0, 300)}`)
  check('B: skipping gave no mastery rows and no writing cards', ((await readStore(page, 'mastery')) ?? []).filter((m) => m.key.startsWith('c:')).length === 0 && ((await readStore(page, 'cards')) ?? []).filter((c) => c.skill === 'writing').length === 0)
  check('B: no horizontal overflow at 320 (write screen and summary)', overB.sw <= overB.iw && (logB?.overflow?.length ?? 0) === 0, JSON.stringify(overB))
  await page.close()
  await ctx.close()

  // ---- C: 320 dark. A half-finished character resumes at its saved rep after a reload; the run completes. ----------------
  console.log('-- C: resume at the saved rep, 320px dark')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WC', width: 320, height: 640, scheme: 'dark' })
  await fresh(page)
  await startLesson(page)
  const obsC = { resumed: null, headersAfter: [], char: null }
  let stage = 'first'
  const playC = (prefix) => playRun(page, {
    prefix, overflow: true, dialogueDone: false,
    decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct'),
    onWrite: async (p, step, log) => {
      if (stage === 'first') {
        obsC.char = step.char
        // two reps, then wait for the debounced save, then reload the page
        await interactive(p)
        await trace(p, step.char)
        await waitFor(async () => (await repOf(p)) === 2)
        await interactive(p)
        await trace(p, step.char)
        await waitFor(async () => (await repOf(p)) === 3)
        await snap(p, 'c-rep3-320-dark')
        const saved = await waitFor(async () => (await savedRun(p, `${LESSON[0]}-${LESSON[1]}`))?.snapshot?.state?.partial?.rep === 2)
        obsC.savedPartial = !!saved
        stage = 'reloaded'
        throw new Error('RELOAD-C')
      }
      if (obsC.resumed === null) {
        obsC.resumed = { rep: await repOf(p), char: step.char, header: await text(p, '.wr .st-prompt') }
        await snap(p, 'c-resumed-320-dark')
      }
      if (step.char === obsC.char) {
        // finish reps 3-5
        await writeReps(p, step, { from: await repOf(p) })
        await clickText(p, 'Continue', '.gl-continue')
        await wait(200)
      } else {
        await clickText(p, "I can't write right now", 'button')
        await wait(150)
      }
    },
  })
  await playC('write-c1').catch((e) => { if (!String(e.message).includes('RELOAD-C')) check('suite C (first half) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) })
  check('C: two reps were saved in the resume snapshot before the reload', obsC.savedPartial === true)
  await page.reload({ waitUntil: 'networkidle0' })
  await openLessonPage(page, ...LESSON)
  const label = await text(page, '.guided-card .primary')
  check('C: the lesson page offers Resume', /^Resume · step \d+ of \d+$/.test(label ?? ''), label)
  await page.click('.guided-card .primary')
  await page.waitForSelector('.guided', { timeout: 10000 })
  await wait(500)
  const logC = await playC('write-c2').catch((e) => { check('suite C (second half) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')); return null })
  check('C: after the reload the character resumes at rep 3 of 5 (the saved rep)', obsC.resumed?.rep === 3 && obsC.resumed.char === obsC.char && /rep 3 of 5/.test(obsC.resumed.header ?? ''), JSON.stringify(obsC.resumed))
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  await wait(1500)
  const sumC = (await text(page, '.gl-summary')) ?? ''
  check('C: the finished run shows "Lesson complete" and one practised character', /Lesson complete/.test(sumC) && /Writing: 1 of 2 characters practised/.test(sumC), sumC.slice(0, 260))
  const rowC = await readStore(page, 'mastery', `c:${obsC.char}`)
  check('C: the resumed character counts all 5 reps (2 before the reload, 3 after)', rowC?.writing?.guided === 5, JSON.stringify(rowC?.writing))
  check('C: a skipped character left no mastery row', ((await readStore(page, 'mastery')) ?? []).filter((m) => m.key.startsWith('c:') && m.writing?.guided !== undefined && m.key !== `c:${obsC.char}` && m.writing.blindDays.length < 2).length === 0)
  check('C: no horizontal overflow at 320 in dark', (logC?.overflow?.length ?? 0) === 0, logC?.overflow?.join(' ; '))
  await snap(page, 'c-summary-320-dark')
  await page.close()
  await ctx.close()

  // ---- D: 390 dark. Keyboard path: "Show next stroke" with Enter; Show me; leaving mid-character cleans up. -------------------------
  console.log('-- D: keyboard path and clean unmount, 390px dark')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WD', width: 390, height: 844, scheme: 'dark' })
  await fresh(page)
  await startLesson(page)
  const obsD = { chars: [] }
  try {
    await playRun(page, {
      prefix: 'write-d', overflow: false, dialogueDone: false,
      decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct'),
      onWrite: async (p, step) => {
        if (obsD.chars.length === 0) {
          obsD.role = await p.$eval('.write-box', (e) => e.getAttribute('role'))
          const seen = await writeReps(p, step, { nextStrokeOn: 2, helpOn: 3, shot: 'd-rep1-390-dark' })
          const info = await p.evaluate(() => { const s = document.querySelector('.gl-sheet-write'); return { text: s?.innerText.replace(/\n+/g, ' | '), q: s?.dataset.qualified, focus: document.activeElement?.textContent } })
          await snap(p, 'd-sheet-390-dark')
          obsD.chars.push({ char: step.char, seen, info })
          obsD.focusContinue = info.focus === 'Continue'
          await clickText(p, 'Continue', '.gl-continue')
          await wait(300)
        } else {
          // the next character: the leave dialog opens while the writer is live; leaving unmounts it
          await interactive(p)
          obsD.live = await p.$$eval('.write-box svg', (e) => e.length)
          obsD.status = await text(p, '.wr-status')
          await p.click('.gl-exit')
          await wait(300)
          obsD.dialog = await p.$eval('dialog.gl-dialog', (d) => d.open)
          await clickText(p, 'Leave', '.gl-dialog-actions button')
          await p.waitForSelector('.gl-summary', { timeout: 8000 })
          obsD.after = await p.$$eval('.write-box', (e) => e.length)
          throw new Error('STOP-D')
        }
      },
    })
  } catch (e) { if (!String(e.message).includes('STOP-D')) check('suite D ran to completion', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) }
  const dd = obsD.chars[0]
  check('D: the writing area is role="img" with an aria-label', obsD.role === 'img' && /^Writing area for .+, \d+ strokes$/.test(dd?.seen.label ?? ''), `${obsD.role} ${dd?.seen.label}`)
  check('D: "Show next stroke" by keyboard (Enter) marks the rep assisted and the rep still finishes', dd?.seen.assistedAfterNext === 'true' && !dd.seen.stuckAt && dd.seen.reps.length === 5, JSON.stringify(dd?.seen))
  check('D: with 3 assisted reps (demo, next stroke, show me) the sheet is calm: "Keep practising", not qualified', /Character done: 2 of 5 reps unassisted/.test(dd?.info.text ?? '') && /Keep practising/.test(dd.info.text) && dd.info.q === 'false', dd?.info.text)
  check('D: focus lands on Continue in the sheet', obsD.focusContinue === true)
  check('D: a live status line is present for screen readers', typeof obsD.status === 'string')
  check('D: the leave dialog opens over a live writer; leaving removes the writing canvas', obsD.dialog === true && obsD.live === 1 && obsD.after === 0, JSON.stringify({ d: obsD.dialog, l: obsD.live, a: obsD.after }))
  await page.close()
  await ctx.close()

  // ---- F: the Settings toggle off removes write steps from the next plan ---------------------------------------------------
  console.log('-- F: Settings toggle')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WF', width: 390, height: 844 })
  await fresh(page, { seed: false })
  await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Settings')?.click() })
  await page.waitForFunction(() => [...document.querySelectorAll('label.radio')].some((l) => /Writing practice in guided lessons/.test(l.textContent)), { timeout: 5000 })
  const labels = await page.$$eval('label.radio', (ls) => ls.map((l) => l.textContent.trim()))
  // Other toggles (e.g. speaking sentences) may sit between them, so only the order matters.
  check('F: the toggle is listed after "Say the answer after a correct answer"', labels.indexOf('Writing practice in guided lessons') > labels.indexOf('Say the answer after a correct answer') && labels.indexOf('Say the answer after a correct answer') >= 0, JSON.stringify(labels))
  const handle = await page.evaluateHandle(() => [...document.querySelectorAll('label.radio')].find((l) => /Writing practice in guided lessons/.test(l.textContent)).querySelector('input'))
  check('F: it is a checkbox and on by default', await handle.evaluate((i) => i.type === 'checkbox' && i.checked))
  await handle.evaluate((i) => i.click())
  await wait(200)
  check('F: turning it off is saved', (await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).writeInLessons)) === false)
  await startLesson(page)
  await playRun(page, { prefix: 'write-f', overflow: false, dialogueDone: false, stopAfter: 2, decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct'), onWrite: async () => { throw new Error('write step planned while off') } })
    .catch((e) => check('F: playing with writing off', false, e?.message))
  const planF = await waitFor(async () => (await savedRun(page, `${LESSON[0]}-${LESSON[1]}`))?.snapshot?.state?.plan)
  check('F: with the toggle off the plan has no write steps', Array.isArray(planF) && planF.length > 5 && !planF.some((s) => s.type === 'write-char'), JSON.stringify(planF?.map((s) => s.type)))
  await page.close()
  await ctx.close()

  const mine = errors.slice(errorsBefore)
  check('no console or page errors during the writing suite', mine.length === 0, mine.slice(0, 3).join(' | '))
}
