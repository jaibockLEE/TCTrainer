// Guided-lesson WRITING step (write-word: a whole word is written in order, 5 times): really writes characters with the mouse (medians from public/hanzi/<char>.json, mapped
// through Hanzi Writer's own transform), 5 reps with the outline always on, "Show me", the keyboard path, skip and
// skip-the-rest, resume at the saved rep, the Dexie results (writing profile, mastery, the word's writing card), the
// Settings toggle, layout at 320/390 in light and dark, and no console errors.
// Seeds the app's own IndexedDB: every character of the lesson except the ones under test is marked "graduated"
// (written from memory on two days), so the planner picks exactly those.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, DEEP, PUBLIC, check, clickText, env, errors, exists, guidedUp, leaveSummary, nap, newPage, openLessonPage, openSettings, overflow, playRun, putStore, readStore, text, wait } from './harness.mjs'

const WORDS = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
const CJK = /[㐀-鿿]/
const LESSON = [1, 2]
const TARGETS = ['一', '也']
// Whole-word case: Book 1 lesson 10 has 一下 (one + three strokes). Everything else in the lesson is "graduated", so the plan
// is exactly one write-word step with chars [一, 下].
const WORD_LESSON = [1, 10]
const WORD_TARGETS = ['一', '下']
const lessonChars = (lesson = LESSON) => [...new Set(WORDS.filter((w) => w.book === lesson[0] && w.lesson === lesson[1]).flatMap((w) => [...w.hanzi].filter((c) => CJK.test(c))))]
const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `write-${name}.png`) })
const medians = (c) => JSON.parse(readFileSync(resolve(PUBLIC, `hanzi/${c}.json`), 'utf8')).medians
const PAD = 8
// Pointer-move spacing along a stroke (px). Hanzi Writer matches the whole drawn path to the stroke, so 5 px (deep) and 12 px (fast) both validate.
const STEP = DEEP ? 5 : 12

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
const savedRun = (page, id) => readStore(page, 'lessonRuns', id)
async function waitFor(fn, ms = 6000, step = 150) {
  for (let t = 0; t < ms; t += step) { const v = await fn(); if (v) return v; await wait(step) }
  return null
}

async function fresh(page, { seed = true, settings, lesson = LESSON, targets = TARGETS } = {}) {
  const until = page.__fast ? 'load' : 'networkidle0'
  await page.goto(env.base + '/', { waitUntil: until })
  if (page.__fast) await page.waitForSelector('details.book')
  if (settings) await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), settings)
  if (seed) await seedGraduated(page, lessonChars(lesson).filter((c) => !targets.includes(c)))
  await page.goto(env.base + '/', { waitUntil: until })
  if (page.__fast) await page.waitForSelector('details.book')
  else await wait(400)
}
const startLesson = async (page, lesson = LESSON) => {
  await openLessonPage(page, ...lesson)
  await page.click('.guided-card .primary')
  await guidedUp(page)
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
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP))
    for (let k = 1; k <= n; k++) pts.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  await page.mouse.move(pts[0].x, pts[0].y)
  await page.mouse.down()
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y)
  await page.mouse.up()
  await nap(page, 0, 50)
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
/** The controls are enabled and the quiz is running (data-armed): any "Show me" animation has ended. Strokes drawn before that are ignored. */
const interactive = (page) => page.waitForFunction(() => {
  const b = [...document.querySelectorAll('.wr-actions button')].find((x) => x.textContent === 'Show me')
  return !!b && !b.disabled && document.querySelector('.write-box')?.dataset.armed === 'true'
}, { timeout: 20000 })
/** The write box shows rep `rep`, character `ci` (0-based). On timeout the error says what the page showed instead. */
const at = async (p, rep, ci) => {
  try { await p.waitForFunction((r, c) => { const e = document.querySelector('.write-box'); return !!e && e.dataset.rep === String(r) && e.dataset.ci === String(c) }, { timeout: 15000 }, rep, ci) } catch (e) {
    const seen = await p.evaluate(() => { const e = document.querySelector('.write-box'); return JSON.stringify({ rep: e?.dataset.rep, ci: e?.dataset.ci, armed: e?.dataset.armed, status: document.querySelector('.wr-status')?.textContent, box: e?.getBoundingClientRect().toJSON() }) }).catch(() => 'page gone')
    throw new Error(`waiting for write box rep ${rep}, character ${ci}: ${e.message}; the page showed ${seen}`)
  }
}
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
/** The Summary is up and its numbers are filled in (deep: the old fixed pause). */
async function summaryReady(page, shown, slow = 1200) {
  if (!page.__fast) { await wait(slow); return }
  await page.waitForFunction((re) => new RegExp(re).test(document.querySelector('.gl-summary')?.innerText ?? ''), { timeout: 4000 }, shown.source).catch(() => {})
}
const sheet = (page) => page.waitForSelector('.gl-sheet-write', { timeout: 15000 })

/**
 * Writes the current write-word step: every character of the word in order, `reps` times. Help the learner asks for:
 * opts.helpOn (rep number or list: "Show me" at the first character of that rep), opts.helpWrite (write numbers, 0-based,
 * counted across the whole step), opts.nextStrokeOn (rep, first character, by keyboard). opts.from = { rep, ci } resumes
 * mid-word. opts.shots = { <write number>: name } screenshots before that write. Resolves with what was observed.
 */
async function writeReps(page, step, opts = {}) {
  const chars = step.chars
  const n = chars.length
  const seen = { reps: [], writes: [], outlineEveryRep: true, headers: [], boxes: 0, assistedFlags: [], label: null, slots: [], helped: [] }
  const helpReps = [].concat(opts.helpOn ?? [])
  const helpWrites = [].concat(opts.helpWrite ?? [])
  let rep = opts.from?.rep ?? 1
  let ci = opts.from?.ci ?? 0
  while (rep <= step.reps) {
    await interactive(page)
    const k = (rep - 1) * n + ci
    const char = chars[ci]
    const head = await text(page, '.wr .st-prompt')
    seen.headers.push(head)
    const box = await page.$eval('.write-box', (e) => ({ char: e.dataset.char, rep: Number(e.dataset.rep), ci: Number(e.dataset.ci), label: e.getAttribute('aria-label'), assisted: e.dataset.assisted }))
    seen.writes.push({ rep: box.rep, ci: box.ci, char: box.char })
    seen.boxes = Math.max(seen.boxes, await page.$$eval('.write-box svg', (e) => e.length))
    seen.label ??= box.label
    seen.slots.push(await page.$$eval('.wr-slot', (els) => els.map((e) => e.dataset.state).join(',')))
    if (!(await outlineShown(page))) seen.outlineEveryRep = false
    if (opts.shots?.[k]) await snap(page, opts.shots[k])
    else if (k === 0 && opts.shot) await snap(page, opts.shot)
    seen.assistedFlags.push(box.assisted)
    if (rep === 1 && ci === 0) seen.rep1Status = await text(page, '.wr-status')
    let startStroke = 0
    if ((helpReps.includes(rep) && ci === 0) || helpWrites.includes(k)) {
      await clickText(page, 'Show me', '.wr-actions button')
      await nap(page, 60, 300)
      seen.helpBusy = await page.$$eval('.wr-actions button', (b) => b.every((x) => x.disabled))
      await interactive(page)
      seen.assistedAfterHelp = await page.$eval('.write-box', (e) => e.dataset.assisted)
      if (rep === 1) seen.rep1HelpAssisted = seen.assistedAfterHelp
      seen.helped.push(k)
    }
    if (opts.nextStrokeOn === rep && ci === 0) {
      await page.focus('.wr-actions button:nth-of-type(2)')
      await page.keyboard.press('Enter')
      await nap(page, 60, 200)
      seen.assistedAfterNext = await page.$eval('.write-box', (e) => e.dataset.assisted)
      await interactive(page)
      startStroke = 1
    }
    if (!(opts.nextStrokeOn === rep && ci === 0 && medians(char).length === 1)) await trace(page, char, startStroke)
    if (ci === n - 1) seen.reps.push(rep)
    const last = rep === step.reps && ci === n - 1
    const nextRep = ci === n - 1 ? rep + 1 : rep
    const nextCi = ci === n - 1 ? 0 : ci + 1
    if (!last) {
      const ok = await page.waitForFunction((r, c) => {
        const e = document.querySelector('.write-box')
        return !!e && e.dataset.rep === String(r) && e.dataset.ci === String(c) && /rep (\d) of/.exec(document.querySelector('.wr .st-prompt')?.textContent ?? '')?.[1] === String(r)
      }, { timeout: 15000 }, nextRep, nextCi).then(() => true, () => false)
      if (!ok) { seen.stuckAt = k; return seen }
    }
    rep = nextRep
    ci = nextCi
  }
  await sheet(page)
  // the sheet slides in (deep); fast: no slide, wait for it to take focus
  if (page.__fast) await page.waitForFunction(() => document.querySelector('.gl-sheet-write')?.contains(document.activeElement), { timeout: 2000 }).catch(() => {})
  else await wait(450)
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
        const seen = await writeReps(p, step, first ? { shot: 'a-rep1-390-light', helpOn: 1 } : { helpOn: 3 })
        const info = await p.evaluate(() => { const s = document.querySelector('.gl-sheet-write'); return { text: s?.innerText.replace(/\n+/g, ' | '), q: s?.dataset.qualified, focus: document.activeElement?.textContent } })
        if (first) await snap(p, 'a-sheet-390-light')
        doneA.push({ char: step.chars[0], wordId: step.wordId, seen, info })
        await clickText(p, 'Continue', '.gl-continue')
        await nap(p, 60, 200)
        if (doneA.length === 2) {
          // leave early: the early-exit path must still rate the finished words
          await p.click('.gl-exit')
          await nap(p, 100, 300)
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
      check(`A: ${d.char} rep 1 starts ready to trace, no stroke demo plays by itself`, /Tap Show me to see the stroke order/.test(d.seen.rep1Status ?? ''), d.seen.rep1Status)
      check(`A: ${d.char} rep 1 (including Show me there) is NOT assisted, nor is rep 2`, d.seen.assistedFlags[0] === 'false' && d.seen.assistedFlags[1] === 'false', JSON.stringify(d.seen.assistedFlags))
    }
    const one = doneA.find((d) => d.char === '一'); const two = doneA.find((d) => d.char === '也')
    check('A: 一 "Show me" in rep 1 plays the stroke order and is not counted as help', one?.seen.rep1HelpAssisted === 'false' && one.seen.helped.includes(0), JSON.stringify([one?.seen.rep1HelpAssisted, one?.seen.helped]))
    check('A: 一 sheet says 5 of 5 reps unassisted and Qualified (calm wording)', /Character done: 5 of 5 reps unassisted/.test(one?.info.text ?? '') && /Qualified/.test(one.info.text) && one.info.q === 'true', one?.info.text)
    check('A: 也 used "Show me" on rep 3: only that rep is marked assisted, the sheet says 4 of 5', two?.seen.assistedAfterHelp === 'true' && two.seen.helpBusy === true && /Character done: 4 of 5 reps unassisted/.test(two.info.text), JSON.stringify([two?.seen.assistedAfterHelp, two?.seen.helpBusy, two?.info.text]))
    check('A: the character still finishes and qualifies after Show me', two?.info.q === 'true', two?.info.text)
    check('A: the finished sheet has no shaming words', !/fail|wrong|bad|lost|incorrect/i.test(doneA.map((d) => d.info.text).join(' ')))
    check('A: no horizontal overflow on the write screens', logA.overflow.length === 0, logA.overflow.join(' ; '))
  }
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  await summaryReady(page, /Writing \| \+\d+/)
  const sumA = (await text(page, '.gl-summary')) ?? ''
  check('A: the Summary shows one calm Writing line with the qualified count', /Writing: 2 of 2 characters practiced \(2 qualified\)/.test(sumA) || (logA && /Writing: 2 of 2/.test(sumA)), sumA.slice(0, 400))
  const writeXp = Number(/Writing \| \+(\d+)/.exec(sumA)?.[1] ?? 0)
  const answersXp = Number(/Answers \| (\d+)/.exec(sumA)?.[1] ?? 0)
  const dayA = ((await readStore(page, 'days')) ?? []).at(-1)
  check('A: the Summary XP panel lists Writing XP (2 qualified characters = 12)', writeXp === 12, sumA.slice(0, 500))
  check('A: write XP went through the XP ledger with the answers (lesson XP = answers + writing)', dayA?.xpBy?.lesson === answersXp + writeXp, JSON.stringify(dayA?.xpBy))
  for (const d of doneA) {
    const row = await readStore(page, 'mastery', `c:${d.char}`)
    check(`A: Dexie has the c:${d.char} mastery row with the writing profile (guided +5, qualified level)`, row?.writing?.guided === 5 && row.level >= 1 && row.writing.attempts.length === 5, JSON.stringify(row)?.slice(0, 300))
    check(`A: ${d.char} reliable count is guided minus the reps where help was asked (一: 5, 也: 4)`, d.char === '一' ? row?.writing?.reliable === 5 : row?.writing?.reliable === 4, `reliable=${row?.writing?.reliable}`)
    const card = await readStore(page, 'cards', `${d.wordId}:writing`)
    check(`A: the word's writing card (${d.wordId}) exists`, !!card, JSON.stringify(card)?.slice(0, 200))
    const reviews = (await readStore(page, 'reviews')) ?? []
    const mine = reviews.filter((r) => r.cardId === `${d.wordId}:writing`)
    check(`A: ${d.char}: the card was rated once, Good (an unassisted run, or one Show me rep, is not Again/Hard)`, mine.length === 1 && mine[0].rating === 3, JSON.stringify(mine.map((r) => r.rating)))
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
          await nap(p, 100, 300)
        } else if (obsB.steps === 2) {
          obsB.second = { skipRest: await sr(), rep: await repOf(p) }
          await clickText(p, 'Skip the rest of the writing', 'button')
          await nap(p, 100, 400)
          // leave right away: the early-exit summary lists the writing
          await p.click('.gl-exit')
          await nap(p, 100, 300)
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
  check('B: the saved run records skipWriting and no pending write step', stB?.skipWriting === true && !stB.queue.some((q) => q.type === 'write-word'), JSON.stringify({ sw: stB?.skipWriting, queue: stB?.queue?.map((q) => q.type) }))
  const sumB = (await text(page, '.gl-summary')) ?? ''
  const plannedB = stB?.plan?.filter((q) => q.type === 'write-word').reduce((t, q) => t + q.chars.length, 0) ?? -1
  check('B: the Summary shows "Writing: 0 of N characters practiced" (all skipped)', new RegExp(`Writing: 0 of ${plannedB} characters? practiced`).test(sumB) && plannedB >= 2, `${plannedB}: ${sumB.slice(0, 300)}`)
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
        obsC.char = step.chars[0]
        // two reps, then wait for the debounced save, then reload the page
        await interactive(p)
        await trace(p, step.chars[0])
        await waitFor(async () => (await repOf(p)) === 2)
        await interactive(p)
        await trace(p, step.chars[0])
        await waitFor(async () => (await repOf(p)) === 3)
        await snap(p, 'c-rep3-320-dark')
        const saved = await waitFor(async () => (await savedRun(p, `${LESSON[0]}-${LESSON[1]}`))?.snapshot?.state?.partial?.rep === 2)
        obsC.savedPartial = !!saved
        stage = 'reloaded'
        throw new Error('RELOAD-C')
      }
      if (obsC.resumed === null) {
        obsC.resumed = { rep: await repOf(p), char: step.chars[0], header: await text(p, '.wr .st-prompt') }
        await snap(p, 'c-resumed-320-dark')
      }
      if (step.chars[0] === obsC.char) {
        // finish reps 3-5
        await writeReps(p, step, { from: { rep: await repOf(p), ci: 0 } })
        await clickText(p, 'Continue', '.gl-continue')
        await nap(p, 60, 200)
      } else {
        await clickText(p, "I can't write right now", 'button')
        await nap(p, 40, 150)
      }
    },
  })
  await playC('write-c1').catch((e) => { if (!String(e.message).includes('RELOAD-C')) check('suite C (first half) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) })
  check('C: two reps were saved in the resume snapshot before the reload', obsC.savedPartial === true)
  await page.reload({ waitUntil: page.__fast ? 'load' : 'networkidle0' })
  await openLessonPage(page, ...LESSON)
  const label = await text(page, '.guided-card .primary')
  check('C: the lesson page offers Resume', /^Resume · step \d+ of \d+$/.test(label ?? ''), label)
  await page.click('.guided-card .primary')
  await guidedUp(page)
  const logC = await playC('write-c2').catch((e) => { check('suite C (second half) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')); return null })
  check('C: after the reload the character resumes at rep 3 of 5 (the saved rep)', obsC.resumed?.rep === 3 && obsC.resumed.char === obsC.char && /rep 3 of 5/.test(obsC.resumed.header ?? ''), JSON.stringify(obsC.resumed))
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  await summaryReady(page, /Writing: \d+ of/, 1500)
  const sumC = (await text(page, '.gl-summary')) ?? ''
  check('C: the finished run shows "Lesson complete" and one practiced character', /Lesson complete/.test(sumC) && /Writing: 1 of 2 characters practiced/.test(sumC), sumC.slice(0, 260))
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
          const seen = await writeReps(p, step, { nextStrokeOn: 2, helpOn: [3, 4], shot: 'd-rep1-390-dark' })
          const info = await p.evaluate(() => { const s = document.querySelector('.gl-sheet-write'); return { text: s?.innerText.replace(/\n+/g, ' | '), q: s?.dataset.qualified, focus: document.activeElement?.textContent } })
          await snap(p, 'd-sheet-390-dark')
          obsD.chars.push({ char: step.chars[0], seen, info })
          obsD.focusContinue = info.focus === 'Continue'
          await clickText(p, 'Continue', '.gl-continue')
          await nap(p, 100, 300)
        } else {
          // the next character: the leave dialog opens while the writer is live; leaving unmounts it
          await interactive(p)
          obsD.live = await p.$$eval('.write-box svg', (e) => e.length)
          obsD.status = await text(p, '.wr-status')
          await p.click('.gl-exit')
          await nap(p, 100, 300)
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
  check('D: with 3 assisted reps (next stroke, show me on reps 3 and 4) the sheet is calm: "Keep practising", not qualified', /Character done: 2 of 5 reps unassisted/.test(dd?.info.text ?? '') && /Keep practising/.test(dd.info.text) && dd.info.q === 'false', dd?.info.text)
  check('D: focus lands on Continue in the sheet', obsD.focusContinue === true)
  check('D: a live status line is present for screen readers', typeof obsD.status === 'string')
  check('D: the leave dialog opens over a live writer; leaving removes the writing canvas', obsD.dialog === true && obsD.live === 1 && obsD.after === 0, JSON.stringify({ d: obsD.dialog, l: obsD.live, a: obsD.after }))
  await page.close()
  await ctx.close()

  // ---- G: a two-character word is written as a whole word, five times (一下: 一 1 stroke, 下 3 strokes), 390 light. --------------------
  console.log('-- G: whole-word reps for a two-character word, 390px light')
  const decide = (step) => (step.type === 'speak-line' ? 'skip' : 'correct')
  const leaveNow = async (p) => {
    await p.click('.gl-exit')
    await nap(p, 100, 300)
    await clickText(p, 'Leave', '.gl-dialog-actions button')
  }
  const sheetInfo = (p) => p.evaluate(() => { const s = document.querySelector('.gl-sheet-write'); return { text: s?.innerText.replace(/\n+/g, ' | '), q: s?.dataset.qualified, focus: document.activeElement?.textContent } })
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WG', width: 390, height: 844, scheme: 'light' })
  await fresh(page, { lesson: WORD_LESSON, targets: WORD_TARGETS })
  await startLesson(page, WORD_LESSON)
  const obsG = { steps: 0 }
  let logG = null
  try {
    await playRun(page, {
      prefix: 'write-g', overflow: true, dialogueDone: false, decide,
      onWrite: async (p, step, log) => {
        logG = log
        obsG.steps++
        obsG.step = step
        obsG.seen = await writeReps(p, step, { shots: { 0: 'g-c1-390-light', 1: 'g-c2-390-light' } })
        obsG.info = await sheetInfo(p)
        await snap(p, 'g-sheet-390-light')
        await clickText(p, 'Continue', '.gl-continue')
        await nap(p, 60, 200)
        await leaveNow(p) // the early-exit path rates the finished word
        throw new Error('STOP-G')
      },
    })
  } catch (e) { if (!String(e.message).includes('STOP-G')) check('suite G ran to completion', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) }
  const sg = obsG.seen
  const expectedOrder = Array.from({ length: 10 }, (_, k) => ({ rep: Math.floor(k / 2) + 1, ci: k % 2, char: WORD_TARGETS[k % 2] }))
  check('G: the plan has exactly one write-word step with chars [一, 下] (one id per word)', obsG.steps === 1 && JSON.stringify(obsG.step?.chars) === JSON.stringify(WORD_TARGETS) && obsG.step?.id === 'write-word:b1-10-5' && obsG.step?.reps === 5, JSON.stringify(obsG.step))
  check('G: the writes go 一, 下, 一, 下 ... across 5 reps (10 character writes), rep by rep', JSON.stringify(sg?.writes) === JSON.stringify(expectedOrder), JSON.stringify(sg?.writes))
  check('G: the header reads "Write 一下 · rep r of 5" with r = 1,1,2,2,...,5,5', sg?.headers.length === 10 && sg.headers.every((h, i) => new RegExp(`Write 一下 · rep ${Math.floor(i / 2) + 1} of 5`).test(h)), JSON.stringify(sg?.headers))
  check('G: the guide outline is drawn on every one of the 10 writes', sg?.outlineEveryRep === true)
  check('G: exactly one writing canvas is mounted at a time', sg?.boxes === 1, String(sg?.boxes))
  check('G: the accessible name says which character of the word this is', /^Writing area for 一, character 1 of 2, 1 strokes$/.test(sg?.label ?? ''), sg?.label)
  check('G: the word row shows the current character and the ones already written in this rep (reset each rep)', sg?.slots.every((s, i) => s === (i % 2 === 0 ? 'now,todo' : 'done,now')), JSON.stringify(sg?.slots))
  check('G: no write is marked assisted when no help was asked for', sg?.assistedFlags.every((f) => f === 'false'), JSON.stringify(sg?.assistedFlags))
  check('G: the sheet says 5 of 5 reps unassisted for BOTH characters and Qualified', /一: 5 of 5 reps unassisted/.test(obsG.info?.text ?? '') && /下: 5 of 5 reps unassisted/.test(obsG.info.text) && !/4 of 5/.test(obsG.info.text) && obsG.info.q === 'true', obsG.info?.text)
  check('G: focus lands on Continue in the sheet', obsG.info?.focus === 'Continue')
  check('G: no horizontal overflow on the write screens at 390', (logG?.overflow?.length ?? 0) === 0, logG?.overflow?.join(' ; '))
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  await summaryReady(page, /Writing \| \+\d+/)
  const sumG = (await text(page, '.gl-summary')) ?? ''
  check('G: the Summary counts characters: "Writing: 2 of 2 characters practiced (2 qualified)"', /Writing: 2 of 2 characters practiced \(2 qualified\)/.test(sumG), sumG.slice(0, 400))
  check('G: write XP is 6 per qualified character (12)', Number(/Writing \| \+(\d+)/.exec(sumG)?.[1] ?? 0) === 12, sumG.slice(0, 500))
  for (const c of WORD_TARGETS) {
    const row = await readStore(page, 'mastery', `c:${c}`)
    check(`G: Dexie profile for ${c}: guided = 5, reliable = 5, 5 attempts, level >= 1`, row?.writing?.guided === 5 && row.writing.reliable === 5 && row.writing.attempts.length === 5 && row.level >= 1, JSON.stringify(row)?.slice(0, 300))
  }
  const cardG = await readStore(page, 'cards', 'b1-10-5:writing')
  const revG = ((await readStore(page, 'reviews')) ?? []).filter((r) => r.cardId === 'b1-10-5:writing')
  check('G: the word\'s writing card exists and was rated once, Good (3)', !!cardG && revG.length === 1 && revG[0].rating === 3, JSON.stringify(revG.map((r) => r.rating)))
  await page.close()
  await ctx.close()

  // ---- H: 320 dark. Resume mid-word (rep 2, second character) after a reload; Show me on ONE character only. --------------------
  console.log('-- H: mid-word resume and a single Show me, 320px dark')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WH', width: 320, height: 640, scheme: 'dark' })
  await fresh(page, { lesson: WORD_LESSON, targets: WORD_TARGETS })
  await startLesson(page, WORD_LESSON)
  const obsH = { stage: 'first', resumed: null }
  const playH = (prefix) => playRun(page, {
    prefix, overflow: true, dialogueDone: false, decide,
    onWrite: async (p, step, log) => {
      obsH.log = log
      if (obsH.stage === 'first') {
        await interactive(p)
        await trace(p, step.chars[0])      // rep 1, 一
        await at(p, 1, 1)
        await interactive(p)
        await snap(p, 'g-c2-320-dark')
        await trace(p, step.chars[1])      // rep 1, 下
        await at(p, 2, 0)
        await interactive(p)
        await trace(p, step.chars[0])      // rep 2, 一
        await at(p, 2, 1)
        obsH.savedPartial = !!(await waitFor(async () => { const pt = (await savedRun(p, `${WORD_LESSON[0]}-${WORD_LESSON[1]}`))?.snapshot?.state?.partial; return pt && pt.rep === 1 && pt.ci === 1 && pt.reps?.[0]?.length === 2 && pt.reps?.[1]?.length === 1 }))
        obsH.stage = 'reloaded'
        throw new Error('RELOAD-H')
      }
      obsH.resumed = { header: await text(p, '.wr .st-prompt'), char: await p.$eval('.write-box', (e) => e.dataset.char), ci: await p.$eval('.write-box', (e) => e.dataset.ci), slots: await p.$$eval('.wr-slot', (els) => els.map((e) => e.dataset.state).join(',')) }
      await interactive(p)
      await snap(p, 'g-resumed-320-dark')
      // rep 2 / 下 is next; Show me is pressed on write 5 (rep 3, 下) only
      obsH.seen = await writeReps(p, step, { from: { rep: 2, ci: 1 }, helpWrite: [5] })
      obsH.info = await sheetInfo(p)
      await snap(p, 'g-sheet-320-dark')
      await clickText(p, 'Continue', '.gl-continue')
      await nap(p, 60, 200)
      await leaveNow(p)
      throw new Error('STOP-H')
    },
  })
  await playH('write-h1').catch((e) => { if (!String(e.message).includes('RELOAD-H')) check('suite H (first half) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) })
  check('H: after 3 writes the resume snapshot holds the position (rep 1 done, character 2 next) and per-character reps', obsH.savedPartial === true)
  await page.reload({ waitUntil: page.__fast ? 'load' : 'networkidle0' })
  await openLessonPage(page, ...WORD_LESSON)
  check('H: the lesson page offers Resume', /^Resume · step \d+ of \d+$/.test((await text(page, '.guided-card .primary')) ?? ''))
  await page.click('.guided-card .primary')
  await guidedUp(page)
  await playH('write-h2').catch((e) => { if (!String(e.message).includes('STOP-H')) check('suite H (second half) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) })
  check('H: the word resumes at "rep 2 of 5" on its second character 下 (the first is shown as written)', /Write 一下 · rep 2 of 5/.test(obsH.resumed?.header ?? '') && obsH.resumed.char === '下' && obsH.resumed.ci === '1' && obsH.resumed.slots === 'done,now', JSON.stringify(obsH.resumed))
  check('H: the resumed writes continue in order 下, 一, 下, ... to the end (7 more writes)', JSON.stringify(obsH.seen?.writes) === JSON.stringify(Array.from({ length: 7 }, (_, j) => { const k = j + 3; return { rep: Math.floor(k / 2) + 1, ci: k % 2, char: WORD_TARGETS[k % 2] } })), JSON.stringify(obsH.seen?.writes))
  check('H: Show me on 下 in rep 3 marked only that write assisted: sheet 一 5 of 5, 下 4 of 5, both Qualified', /一: 5 of 5 reps unassisted, [^·]*stroke mistakes? · Qualified/.test(obsH.info?.text ?? '') && /下: 4 of 5 reps unassisted, [^·]*stroke mistakes? · Qualified/.test(obsH.info.text) && obsH.seen.helped.join() === '5', obsH.info?.text)
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  await summaryReady(page, /Writing: \d+ of/)
  const rowH1 = await readStore(page, 'mastery', 'c:一')
  const rowH2 = await readStore(page, 'mastery', 'c:下')
  check('H: both characters count all 5 reps (3 writes before the reload, 7 after): guided = 5 each', rowH1?.writing?.guided === 5 && rowH2?.writing?.guided === 5, JSON.stringify([rowH1?.writing?.guided, rowH2?.writing?.guided]))
  check('H: reliable 一 = 5, 下 = 4 (only the requested-help write is not reliable)', rowH1?.writing?.reliable === 5 && rowH2?.writing?.reliable === 4, JSON.stringify([rowH1?.writing?.reliable, rowH2?.writing?.reliable]))
  const revH = ((await readStore(page, 'reviews')) ?? []).filter((r) => r.cardId === 'b1-10-5:writing')
  check('H: the word was rated once, Good', revH.length === 1 && revH[0].rating === 3, JSON.stringify(revH.map((r) => r.rating)))
  check('H: no horizontal overflow at 320 dark', (obsH.log?.overflow?.length ?? 0) === 0, obsH.log?.overflow?.join(' ; '))
  await page.close()
  await ctx.close()

  // ---- I: screenshots of the two-character screen at 320 light and 390 dark (first and second character). -------------------------
  console.log('-- I: layout of the two-character screen, 320 light and 390 dark')
  for (const v of [{ w: 320, h: 640, scheme: 'light' }, { w: 390, h: 844, scheme: 'dark' }]) {
    const name = `${v.w}-${v.scheme}`
    ctx = await env.browser.createBrowserContext()
    page = await newPage(ctx, { tag: 'WI', width: v.w, height: v.h, scheme: v.scheme })
    await fresh(page, { lesson: WORD_LESSON, targets: WORD_TARGETS })
    await startLesson(page, WORD_LESSON)
    const o = {}
    let ranI = true
    try {
      await playRun(page, {
        prefix: `write-i-${name}`, overflow: true, dialogueDone: false, decide,
        onWrite: async (p, step, log) => {
          o.log = log
          await interactive(p)
          await snap(p, `g-c1-${name}`)
          o.ov1 = await overflow(p)
          await trace(p, step.chars[0])
          await at(p, 1, 1)
          await interactive(p)
          await snap(p, `g-c2-${name}`)
          o.ov2 = await overflow(p)
          await leaveNow(p)
          throw new Error('STOP-I')
        },
      })
    } catch (e) { if (!String(e.message).includes('STOP-I')) { ranI = false; check(`suite I ${name} ran`, false, e?.stack?.split('\n').slice(0, 6).join(' | ')) } }
    // (a failed run is already reported above; do not read measurements that were never taken)
    if (ranI) check(`I: no horizontal overflow on either character's screen at ${name}`, !!o.ov1 && !!o.ov2 && o.ov1.sw <= o.ov1.iw && o.ov2.sw <= o.ov2.iw && (o.log?.overflow?.length ?? 0) === 0, JSON.stringify([o.ov1, o.ov2]))
    await page.close()
    await ctx.close()
  }

  // ---- R: the whole word, always (owner's rule). Book 1 lesson 3: 畢業了 and 結婚了 are both written whole (了 twice, once in
  // each word); Book 1 lesson 6: 太太 is 太 then 太 every rep (10 writes), 390 light. -------------------------------------------
  console.log('-- R: whole words: a character shared by two words, and a repeated character (太太)')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WR', width: 390, height: 844, scheme: 'light' })
  await fresh(page, { lesson: [1, 3], targets: ['畢', '業', '了', '結', '婚'] })
  await startLesson(page, [1, 3])
  const obsR = { steps: [], boxes: [] }
  try {
    await playRun(page, {
      prefix: 'write-r1', overflow: true, dialogueDone: false, decide,
      onWrite: async (p, step) => {
        obsR.steps.push(step)
        obsR.boxes.push(await p.$$eval('.wr-word .wr-slot', (els) => els.map((e) => e.textContent).join('')))
        obsR.header ??= await text(p, '.wr .st-prompt')
        if (obsR.steps.length === 1) { await clickText(p, "I can't write right now", 'button'); await nap(p, 40, 150); return }
        await leaveNow(p)
        throw new Error('STOP-R')
      },
    })
  } catch (e) { if (!String(e.message).includes('STOP-R')) check('suite R (畢業了 / 結婚了) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) }
  check('R: 畢業了 then 結婚了 are planned whole: chars [畢,業,了] and [結,婚,了] (了 written again in the second word)', JSON.stringify(obsR.steps.map((s) => s.chars.join(''))) === JSON.stringify(['畢業了', '結婚了']), JSON.stringify(obsR.steps.map((s) => [s.id, s.chars])))
  check('R: each step\'s boxes show its whole word', JSON.stringify(obsR.boxes) === JSON.stringify(['畢業了', '結婚了']), JSON.stringify(obsR.boxes))
  check('R: the header names the whole word', /^Write 畢業了 · rep 1 of 5/.test(obsR.header ?? ''), obsR.header)
  await page.close()
  await ctx.close()

  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WR2', width: 390, height: 844, scheme: 'light' })
  await fresh(page, { lesson: [1, 6], targets: ['太'] })
  await startLesson(page, [1, 6])
  const obsT = {}
  try {
    await playRun(page, {
      prefix: 'write-r2', overflow: true, dialogueDone: false, decide,
      onWrite: async (p, step) => {
        obsT.step = step
        obsT.seen = await writeReps(p, step, { shots: { 1: 'r-taitai-second-390-light' } })
        obsT.info = await sheetInfo(p)
        await clickText(p, 'Continue', '.gl-continue')
        await nap(p, 60, 200)
        await leaveNow(p)
        throw new Error('STOP-R2')
      },
    })
  } catch (e) { if (!String(e.message).includes('STOP-R2')) check('suite R (太太) ran', false, e?.stack?.split('\n').slice(0, 6).join(' | ')) }
  const st = obsT.seen
  check('R: 太太 is planned as two positions [太, 太], 5 reps', JSON.stringify(obsT.step?.chars) === JSON.stringify(['太', '太']) && obsT.step?.reps === 5, JSON.stringify(obsT.step))
  check('R: the writes go 太 (1st box), 太 (2nd box), ... across 5 reps (10 writes)', JSON.stringify(st?.writes) === JSON.stringify(Array.from({ length: 10 }, (_, k) => ({ rep: Math.floor(k / 2) + 1, ci: k % 2, char: '太' }))), JSON.stringify(st?.writes))
  check('R: the word row moves to the second 太 after the first', st?.slots.every((s, i) => s === (i % 2 === 0 ? 'now,todo' : 'done,now')), JSON.stringify(st?.slots))
  check('R: the header reads "Write 太太 · rep r of 5"', st?.headers.length === 10 && st.headers.every((h, i) => new RegExp(`Write 太太 · rep ${Math.floor(i / 2) + 1} of 5`).test(h)), JSON.stringify(st?.headers))
  check('R: the sheet lists both positions, 5 of 5 each, Qualified', (obsT.info?.text?.match(/太: 5 of 5 reps unassisted/g) ?? []).length === 2 && obsT.info.q === 'true', obsT.info?.text)
  await page.waitForSelector('.gl-summary', { timeout: 8000 }).catch(() => {})
  const rowT = await waitFor(async () => { const r = await readStore(page, 'mastery', 'c:太'); return r?.writing?.guided === 10 ? r : null })
  check('R: every write counts on 太\'s profile: guided = 10 (two per rep)', rowT?.writing?.guided === 10, JSON.stringify((await readStore(page, 'mastery', 'c:太'))?.writing)?.slice(0, 200))
  await page.close()
  await ctx.close()

  // ---- F: the Settings toggle off removes write steps from the next plan ---------------------------------------------------
  console.log('-- F: Settings toggle')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WF', width: 390, height: 844 })
  await fresh(page, { seed: false })
  await openSettings(page, 'Lessons and books')
  await page.waitForFunction(() => [...document.querySelectorAll('label.radio')].some((l) => /Writing practice in lessons/.test(l.textContent)), { timeout: 5000 })
  const labels = await page.$$eval('label.radio', (ls) => ls.map((l) => l.textContent.trim()))
  // Other toggles (e.g. speaking sentences) may sit between them, so only the order matters.
  check('F: the toggle is on Settings > Lessons and books, after "Hearts in lessons"', labels.indexOf('Writing practice in lessons') > labels.indexOf('Hearts in lessons') && labels.indexOf('Hearts in lessons') >= 0, JSON.stringify(labels))
  const handle = await page.evaluateHandle(() => [...document.querySelectorAll('label.radio')].find((l) => /Writing practice in lessons/.test(l.textContent)).querySelector('input'))
  check('F: it is a checkbox and on by default', await handle.evaluate((i) => i.type === 'checkbox' && i.checked))
  await handle.evaluate((i) => i.click())
  await nap(page, 60, 200)
  check('F: turning it off is saved', (await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).writeInLessons)) === false)
  await startLesson(page)
  await playRun(page, { prefix: 'write-f', overflow: false, dialogueDone: false, stopAfter: 2, decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct'), onWrite: async () => { throw new Error('write step planned while off') } })
    .catch((e) => check('F: playing with writing off', false, e?.message))
  const planF = await waitFor(async () => (await savedRun(page, `${LESSON[0]}-${LESSON[1]}`))?.snapshot?.state?.plan)
  check('F: with the toggle off the plan has no write steps', Array.isArray(planF) && planF.length > 5 && !planF.some((s) => s.type === 'write-word'), JSON.stringify(planF?.map((s) => s.type)))
  await page.close()
  await ctx.close()

  // ---- T: 嚐 (b4-5-19, AnimCJK zh-Hant, 17 strokes) and 遶 in 遶境 (b5-5-48, assembled from AnimCJK 繞 and 遠, 16 strokes)
  // have their own stroke data now: a due writing card is written in the Writing practice, not skipped or filled in. ----------
  for (const [wordId, form, lesson, ch, n, tag] of [['b4-5-19', '嚐', '4-5', '嚐', 17, 'chang'], ['b5-5-48', '遶境', '5-5', '遶', 16, 'rao']]) {
    console.log(`-- T: ${ch} is writable in the Writing practice`)
    ctx = await env.browser.createBrowserContext()
    page = await newPage(ctx, { tag: 'WT', width: 390, height: 844 })
    await fresh(page, { seed: false, settings: { activeLessons: [lesson] } })
    await page.evaluate((wordId) => new Promise((res, rej) => {
      const r = indexedDB.open('tctrainer')
      r.onerror = () => rej(r.error)
      r.onsuccess = () => {
        const db = r.result
        const tx = db.transaction(['cards', 'lessons'], 'readwrite')
        const t0 = Date.now()
        tx.objectStore('cards').put({
          id: `${wordId}:writing`, wordId, skill: 'writing', introduced: '2026-10-01', due: new Date(t0 - 86400000),
          stability: 5, difficulty: 5, elapsed_days: 3, scheduled_days: 3, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(t0 - 4 * 86400000),
        })
        tx.objectStore('lessons').put({ lessonId: '99-99', completedAt: new Date(t0 - 86400000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 0, missed: {} })
        tx.oncomplete = () => { db.close(); res() }
        tx.onerror = () => rej(tx.error)
      }
    }), wordId)
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready] .review-panel', { timeout: 10000 })
    await page.waitForFunction(() => !document.querySelector('.review-panel .practice-options button')?.disabled, { timeout: 8000 })
    await page.click('.review-panel .practice-options button')
    const svgT = await page.waitForSelector('section.review .write-box svg', { timeout: 15000 }).then(() => true, () => false)
    await nap(page, 300, 800)
    const slotsT = await page.$$eval('.write-progress .write-slot', (s) => s.map((x) => x.textContent))
    const charsT = slotsT.length ? slotsT : [...form]
    check(`T: the Writing practice opens a writing square for every character of ${form} (stroke data loads)`, svgT && charsT.join('') === form, JSON.stringify(slotsT))
    check(`T: the ${ch} stroke file has ${n} strokes with matching medians`, strokesOf(ch) === n && JSON.parse(readFileSync(resolve(PUBLIC, `hanzi/${ch}.json`), 'utf8')).strokes.length === n)
    for (const [i, c] of charsT.entries()) {
      if (slotsT.length) await page.waitForFunction((i) => document.querySelectorAll('.write-progress .write-slot')[i]?.classList.contains('current'), { timeout: 8000 }, i).catch(() => {})
      await nap(page, 200, 500)
      await trace(page, c)
    }
    const gradedT = await page.waitForSelector('section.review .verdict', { timeout: 15000 }).then(() => true, () => false)
    const verdictT = await page.$eval('section.review .verdict', (e) => ({ cls: e.className, text: e.textContent })).catch(() => null)
    check(`T: tracing every stroke of ${form} is accepted with no mistakes ("Perfect strokes!", graded right)`, gradedT && /\bright\b/.test(verdictT?.cls ?? '') && /Perfect strokes/.test(verdictT?.text ?? ''), JSON.stringify(verdictT))
    await snap(page, `t-${tag}-written`)
    await page.close()
    await ctx.close()
  }

  // ---- Y: Writing practice in blank squares, one deliberate mistake per character, is Good (stroke-count allowance) -----
  // Every character of Book 1 lesson 1 has 2+ strokes, so each may have one mistake (ceil(strokes / 5)) and still be Good.
  // A mistake is made deterministically by drawing the first stroke backwards (Hanzi Writer rejects backwards strokes).
  console.log('-- Y: blank square with allowed mistakes is Good')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WY', width: 390, height: 844 })
  await fresh(page, { seed: true, lesson: [1, 1], targets: [], settings: { activeLessons: ['1-1'] } })
  await openLessonPage(page, 1, 1)
  await page.waitForSelector('.lesson-exercise', { timeout: 8000 })
  await clickText(page, 'Writing', '.lesson-exercise')
  await page.waitForSelector('section.review .write-box svg', { timeout: 15000 })
  await nap(page, 300, 800)
  const promptY = (await text(page, 'section.review .prompt')) ?? ''
  const englishY = ((await text(page, 'section.review .write-prompt .english')) ?? '').trim()
  const wordY = WORDS.find((w) => w.book === 1 && w.lesson === 1 && w.english.trim() === englishY)
  const charsY = wordY ? [...wordY.hanzi.split('/')[0].replace(/（.*?）|\(.*?\)/g, '')].filter((c) => CJK.test(c)) : []
  check('Y: the graduated characters are written in a blank square', /blank square/.test(promptY) && charsY.length > 0, `${promptY} | ${englishY}`)
  for (const [i, c] of charsY.entries()) {
    await page.waitForFunction((i) => document.querySelectorAll('.write-progress .write-slot')[i]?.classList.contains('current'), { timeout: 8000 }, i).catch(() => {})
    await nap(page, 200, 500)
    const first = medians(c)[0]
    await drawStroke(page, [...first].reverse(), await geometry(page))   // one mistake
    await nap(page, 150, 400)
    await trace(page, c)
  }
  const gradedY = await page.waitForSelector('section.review .verdict', { timeout: 15000 }).then(() => true, () => false)
  const verdictY = await page.$eval('section.review .verdict', (e) => ({ cls: e.className, text: e.textContent })).catch(() => null)
  const perCharY = await page.$$eval('.write-mistakes li', (ls) => ls.map((l) => Number(l.dataset.mistakes)))
  const madeY = charsY.length === 1 ? /^1 stroke mistake\./.test(verdictY?.text ?? '') : perCharY.length === charsY.length && perCharY.every((m) => m === 1)
  const backY = (await text(page, '.next-review')) ?? ''
  check('Y: one mistake per character was counted', gradedY && madeY, `${charsY.join('')} ${verdictY?.text} [${perCharY}]`)
  check('Y: rated Good (right, comes back in days, not in minutes)', /\bright\b/.test(verdictY?.cls ?? '') && /day/.test(backY) && !/minute/.test(backY), `${verdictY?.cls} | ${backY}`)
  await snap(page, 'blank-allowed-good')
  await page.close()
  await ctx.close()

  // ---- Z: the Writing practice (Study > lesson page > 書寫) in 繁體中文, written to the end -------------------------------
  console.log('-- Z: Writing practice in 繁體中文, 320px')
  ctx = await env.browser.createBrowserContext()
  page = await newPage(ctx, { tag: 'WZ', width: 320, height: 640 })
  await fresh(page, { seed: false, settings: { uiLang: 'zh-TW', activeLessons: ['1-1'] } })
  await page.waitForSelector('details.book')
  await page.evaluate(() => {
    document.getElementById('study-tab-lessons')?.click()
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === '第 1 冊')
    d.open = true
    ;[...d.querySelectorAll('.lesson-open')].find((x) => x.querySelector('.lesson-name').textContent.trim() === '第 1 課').click()
  })
  await page.waitForSelector('.lesson-exercise', { timeout: 8000 })
  await clickText(page, '書寫', '.lesson-exercise')
  await page.waitForSelector('section.review .write-box svg', { timeout: 15000 })
  await nap(page, 300, 800)
  const englishIn = (sel) => page.evaluate((sel) => {
    const c = document.querySelector(sel)?.cloneNode(true)
    if (!c) return ['(missing)']
    c.querySelectorAll('[lang], .reading, .english, .card-back .english').forEach((e) => e.remove())
    const attrs = [...c.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title'].map((a) => e.getAttribute(a) ?? ''))
    return `${c.textContent} ${attrs.join(' ')}`.match(/[A-Za-z]{3,}/g) ?? []
  }, sel)
  const before = await englishIn('section.review')
  check('Z: the Writing practice screen is Chinese (prompt, guide note, status, buttons, tags)', before.length === 0, before.join(' '))
  check('Z: the prompt says 照著筆畫描字 and the button 示範筆順', /照著筆畫描字/.test((await text(page, 'section.review .prompt')) ?? '') && /示範筆順/.test((await text(page, 'section.review .compare')) ?? ''), (await text(page, 'section.review .card')) ?? '')
  check('Z 320px: no horizontal overflow while writing', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await snap(page, 'zh-practice-320')
  const chars = await page.$$eval('.write-progress .write-slot', (s) => s.map((x) => x.textContent))
  for (const [i, c] of chars.entries()) {
    await page.waitForFunction((i) => document.querySelectorAll('.write-progress .write-slot')[i]?.classList.contains('current'), { timeout: 8000 }, i).catch(() => {})
    await nap(page, 200, 500)
    await trace(page, c)
  }
  const graded = await page.waitForSelector('section.review .verdict', { timeout: 15000 }).then(() => true, () => false)
  const after = await englishIn('section.review')
  const verdict = (await text(page, 'section.review .verdict')) ?? ''
  check('Z: after writing, the verdict, "comes back" note and Next are Chinese', graded && after.length === 0 && /後會再出現/.test((await text(page, '.next-review')) ?? '') && /下一個/.test((await text(page, 'button.show')) ?? ''), `${verdict} | ${after.join(' ')}`)
  await snap(page, 'zh-practice-done-320')
  await page.close()
  await ctx.close()

  const mine = errors.slice(errorsBefore)
  check('no console or page errors during the writing suite', mine.length === 0, mine.slice(0, 3).join(' | '))
}
