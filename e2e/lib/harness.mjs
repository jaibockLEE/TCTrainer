// Shared state and helpers: reporting, browser/page setup, IndexedDB dump, lesson navigation, step driving.
import puppeteer from 'puppeteer'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const APP = resolve(ROOT, '../app')
export const DIST = process.env.E2E_DIST ? resolve(process.env.E2E_DIST) : resolve(APP, 'dist')
export const PUBLIC = resolve(APP, 'public')
export const ARTIFACTS = resolve(ROOT, 'artifacts')
mkdirSync(ARTIFACTS, { recursive: true })

export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- reporting -----------------------------------------------------------------
export const results = []
export const errors = []
export const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + String(detail).slice(0, 400) : ''}`)
}

// ---- data-driven expectations (public/lessons/index.json) ---------------------------
export function loadIndex() {
  const f = resolve(PUBLIC, 'lessons/index.json')
  if (!existsSync(f) || !existsSync(resolve(DIST, 'index.html'))) throw new Error('app/dist or public/lessons missing: run `cd app && npm ci && npm run build` first')
  return JSON.parse(readFileSync(f, 'utf8'))
}
/** The lesson the guided runs play: E2E_LESSON, else Book 4 Lesson 5 when it has audio, else the last lesson with audio. */
export function pickTarget(index) {
  const want = process.env.E2E_LESSON
  const e = (want && index.find((l) => l.id === want)) || index.find((l) => l.id === '4-5' && l.hasAudio) || [...index].reverse().find((l) => l.hasAudio)
  if (!e) throw new Error('no lesson with audio in lessons/index.json')
  return e
}
export function loadLessonJson(id) {
  return JSON.parse(readFileSync(resolve(PUBLIC, `lessons/${id}.json`), 'utf8'))
}

export const env = { browser: null, base: '', index: [], target: null }

export async function launchBrowser() {
  env.browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME || undefined,
    headless: true,
    dumpio: !!process.env.E2E_DUMPIO,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
  })
  return env.browser
}

// ---- page helpers --------------------------------------------------------------
export async function newPage(ctx, { width = 390, height = 844, scheme = 'light', tag = '' } = {}) {
  const page = await ctx.newPage()
  await page.setViewport({ width, height, isMobile: true })
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
  if (process.env.E2E_TRACE) { page.on('console', (m) => console.log('CONSOLE', m.type(), m.text().slice(0,200))); page.on('error', (e) => console.log('PAGE ERROR(crash)', e.message)); page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log('NAV', f.url()) }); env.browser.on('disconnected', () => console.log('BROWSER DISCONNECTED')) }
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag} console: ${m.text()}`) })
  page.on('requestfailed', (r) => { if (!/favicon|aborted/i.test(r.failure()?.errorText ?? '')) errors.push(`${tag} requestfailed: ${r.url()} ${r.failure()?.errorText}`) })
  // E2E_WIDEFONT=1: stress layouts with a much wider font + letter-spacing (CI's Linux fonts are wider than Windows ones).
  if (process.env.E2E_WIDEFONT) {
    await page.evaluateOnNewDocument(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const st = document.createElement('style')
        st.textContent = '*{font-family:"DejaVu Sans Mono",monospace !important;letter-spacing:0.06em !important}'
        document.head.appendChild(st)
      })
    })
  }
  await page.evaluateOnNewDocument(() => {
    window.addEventListener('unhandledrejection', (e) => console.error('UNHANDLED REJECTION: ' + (e.reason?.stack ?? e.reason)))
    window.__media = new Set()
    const play = HTMLMediaElement.prototype.play
    // __said counts word playbacks (per-word recordings and computer-voice utterances); lesson-track clips are not counted.
    window.__said = 0
    HTMLMediaElement.prototype.play = function (...a) {
      window.__media.add(this)
      if (!String(this.src).includes('lessons/audio')) window.__said++
      return play.apply(this, a)
    }
    if (window.speechSynthesis) {
      const speak = speechSynthesis.speak.bind(speechSynthesis)
      speechSynthesis.speak = (u) => { window.__said++; return speak(u) }
    }
  })
  return page
}

export const text = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\n+/g, ' | ')).catch(() => null)
export const exists = (page, sel) => page.$(sel).then((e) => !!e)
export async function clickText(page, t, sel = 'button') {
  for (const el of await page.$$(sel)) {
    if (!(await el.evaluate((e) => e.textContent)).includes(t)) continue
    // Centre it first: puppeteer only scrolls "if needed", which can leave the button right under the
    // sticky lesson top bar (.gl-top) or footer, so the click would land on that bar instead.
    await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await el.click()
    return
  }
  throw new Error('no element with text ' + t)
}
/** Leaves the Summary: closes the day-complete celebration if it is up, then taps Done. */
export async function leaveSummary(page) {
  await wait(600)
  if (await exists(page, '.celebration-continue')) { await page.click('.celebration-continue'); await wait(400) }
  await clickText(page, 'Done')
}
export const shot = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `lesson-${name}.png`) })
export const overflow = (page) => page.evaluate(() => {
  const d = document.documentElement
  const wide = [...document.querySelectorAll('.guided *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map((e) => e.className || e.tagName)
  return { sw: d.scrollWidth, iw: innerWidth, wide }
})

export async function dbDump(page) {
  return page.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const out = { version: db.version, stores: [...db.objectStoreNames] }
      const names = out.stores.filter((s) => ['lessons', 'days', 'cards', 'reviews'].includes(s))
      if (!names.length) { db.close(); res(out); return }
      const tx = db.transaction(names)
      let n = names.length
      for (const s of names) {
        const q = tx.objectStore(s).getAll()
        q.onsuccess = () => { out[s] = q.result; if (--n === 0) { db.close(); res(JSON.parse(JSON.stringify(out))) } }
      }
    }
  }))
}

// ---- opening the lesson ----------------------------------------------------------
export async function openLessonPage(page, book, lesson, base = env.base) {
  await page.goto(base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('details.book')
  await page.evaluate((book, lesson) => {
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === `Book ${book}`)
    d.open = true
    const b = [...d.querySelectorAll('.lesson-open')].find((x) => x.querySelector('.lesson-name').textContent.trim() === `Lesson ${lesson}`)
    b.click()
  }, book, lesson)
  await page.waitForSelector('.lesson-head')
  await wait(500)
}

// ---- reading the step from the React fiber (production build, no test hooks) ----
export const readStep = (page) => page.evaluate(() => {
  const el = document.querySelector('.gl-step .st')
  if (!el) return null
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
  for (let f = el[key]; f; f = f.return) {
    const p = f.memoizedProps
    if (p && p.step && p.step.type) return JSON.parse(JSON.stringify(p.step))
  }
  return null
})
const heartsLabel = (page) => page.$eval('.gl-hearts', (e) => e.getAttribute('aria-label')).catch(() => null)
export const heartsNow = async (page) => { const l = await heartsLabel(page); return l ? Number(l.split(' ')[0]) : null }

async function choose(page, idx) {
  const btns = await page.$$('.st-choices .choice')
  await btns[idx].evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await btns[idx].click()
}

/** Answer (or deliberately miss) one exercise step. */
async function act(page, step, how) {
  const t = step.type
  const wrongOf = (i, n) => (i + 1) % n
  if (t === 'vocab-choice' || t === 'cloze' || t === 'translate-choice' || t === 'comprehension' || t === 'listen-pick') {
    const n = step.options.length
    const ai = t === 'vocab-choice' || t === 'translate-choice' ? step.options.indexOf(step.answer)
      : t === 'cloze' ? step.options.indexOf(step.segs[step.blank].h) : step.answerIndex
    if (ai < 0) throw new Error(`answer not in options for ${step.id}`)
    await choose(page, how === 'wrong' ? wrongOf(ai, n) : ai)
    return
  }
  if (t === 'word-order') {
    const groups = await page.$$('.st-tiles')
    const bankEl = groups[1]
    const kids = await bankEl.$$(':scope > *')
    const used = new Set()
    const order = []
    for (const seg of step.answer) {
      const i = step.bank.findIndex((b, k) => !used.has(k) && b.h === seg.h)
      used.add(i); order.push(i)
    }
    // 'scramble': a bank distractor first, then the answer tiles reversed (gives misplaced + absent tiles).
    const stray = step.bank.findIndex((_, k) => !used.has(k))
    const clicks = how === 'wrong' ? [order[0]] : how === 'scramble' ? [...(stray >= 0 ? [stray] : []), ...[...order].reverse()] : order
    for (const i of clicks) { await kids[i].evaluate((e) => e.scrollIntoView({ block: 'center' })); await kids[i].click(); await wait(40) }
    if (how === 'wrong' && step.answer.length === 1) throw new Error('cannot miss a 1-tile word-order')
    await wait(80)
    await clickText(page, 'Check', '.gl-continue')
    return
  }
  if (t === 'match-pairs') {
    const keyed = async (col) => {
      const els = await col.$$('button')
      const keys = await Promise.all(els.map((e) => e.evaluate((b) => { const k = Object.keys(b).find((x) => x.startsWith('__reactFiber$')); return b[k].key })))
      return Object.fromEntries(keys.map((k, i) => [k, els[i]]))
    }
    const [l, r] = await page.$$('.st-pair-col')
    const L = await keyed(l); const R = await keyed(r)
    const ids = Object.keys(L)
    if (how === 'wrong') {
      for (let m = 0; m < 3; m++) { await L[ids[0]].click(); await R[ids[1 + (m % (ids.length - 1))]].click(); await wait(80) }
    }
    for (const id of ids) { await L[id].evaluate((e) => e.scrollIntoView({ block: 'center' })); await L[id].click(); await R[id].click(); await wait(60) }
    return
  }
  throw new Error('no handler for ' + t)
}

/**
 * Plays the lesson until the Summary (or the OutOfHearts handler decides otherwise).
 * opts.decide(step, i) -> 'correct' | 'wrong' | 'skip' | 'selfreport-yes' | 'selfreport-no'
 * opts.onSpeak(page, step, log) (optional) takes over speak-line steps entirely and must leave the step (or throw to end the run).
 */
export async function playRun(page, opts) {
  const seenTypes = new Set(); const seenTeach = new Set()
  const attempts = new Map()      // step id -> max data-attempt seen
  const log = { sheets: [], answered: 0, types: [], teach: [], retries: [], overflow: [], hearts: [], spoke: [] }
  let guard = 0; let i = 0; let dialogueDone = opts.dialogueDone
  const checkOverflow = async (label) => {
    if (!opts.overflow) return
    const o = await overflow(page)
    if (o.sw > o.iw || o.wide.length) log.overflow.push(`${label}: sw=${o.sw} iw=${o.iw} ${o.wide.join(',')}`)
  }
  while (guard++ < 600) {
    if (await exists(page, '.gl-summary')) break
    if (opts.stopAfter && log.answered >= opts.stopAfter) break
    if (await exists(page, '.gl-out')) { const r = await opts.onOutOfHearts?.(page, log); if (r === 'stop') break; continue }
    if (await exists(page, '.gl-teach-wrap')) {
      const kind = await page.evaluate(() => document.querySelector('.gl-dialogue') ? 'dialogue' : document.querySelector('.gl-vocab') ? 'vocab' : document.querySelector('.gl-pattern') ? 'grammar' : 'text')
      await wait(200)
      await checkOverflow('teach:' + kind)
      if (!seenTeach.has(kind)) {
        seenTeach.add(kind); log.teach.push(kind)
        await shot(page, `${opts.prefix}-teach-${kind}`)
      }
      if (kind === 'vocab') {
        const before = opts.netWords?.length ?? 0
        // Continue stays locked until each word was tapped; then it must unlock.
        log.vocabGate ??= []
        const lockedBefore = await page.$eval('.gl-teach-wrap .gl-continue', (b) => b.disabled)
        const hasLead = await exists(page, '.gl-lead')
        const cards = await page.$$('.gl-vocab-card .gl-hear')
        for (const b of cards) { await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b.click(); await wait(60) }
        await wait(250)
        const lockedAfter = await page.$eval('.gl-teach-wrap .gl-continue', (b) => b.disabled)
        log.vocabGate.push({ cards: cards.length, lockedBefore, lockedAfter, hasLead })
        if (opts.netWords) log.vocabAudio = opts.netWords.slice(before).map((r) => r.status)
      }
      if (kind === 'grammar') { { const b = await page.$('.gl-example .play, .gl-turn .play'); await b?.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b?.click() } await wait(300) }
      if (kind === 'dialogue') {
        if (opts.dialogue && !dialogueDone) { await opts.dialogue(page); dialogueDone = true }
        // Continue unlocks after one full play or 10 s.
        await page.waitForFunction(() => !document.querySelector('.gl-teach-wrap .gl-continue')?.disabled, { timeout: 15000 })
      }
      try { await clickText(page, 'Continue', '.gl-continue') } catch (e) { await shot(page, `${opts.prefix}-FAIL-teach-${kind}`); console.log('teach continue failed', kind, await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 300))); throw e }
      await wait(150)
      continue
    }
    if (await exists(page, '.gl-sheet')) {
      await wait(320)
      const info = await page.evaluate(() => {
        const s = document.querySelector('.gl-sheet'); const a = document.activeElement
        return { title: s.querySelector('.gl-sheet-title').innerText, focusInSheet: !!a && s.contains(a), focusedIsContinue: a?.classList.contains('gl-continue'), text: s.innerText.replace(/\n+/g, ' | ') }
      })
      log.sheets.push(info)
      await checkOverflow('sheet')
      const key = info.title.includes('Correct') ? 'right' : 'wrong'
      if (!seenTeach.has('sheet-' + key)) { seenTeach.add('sheet-' + key); await shot(page, `${opts.prefix}-sheet-${key}`) }
      await opts.onSheet?.(page, info, log)
      try { await clickText(page, 'Continue', '.gl-continue') } catch (e) { await shot(page, `${opts.prefix}-FAIL-sheet`); console.log('sheet continue failed', JSON.stringify(info), await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 300))); throw e }
      await wait(150)
      continue
    }
    const step = await readStep(page)
    if (!step) { await wait(120); continue }
    const wrap = await page.$eval('.gl-step', (e) => ({ id: e.dataset.stepId, attempt: Number(e.dataset.attempt) }))
    if (wrap.id !== step.id || wrap.attempt !== step.attempt) {
      log.attrMismatch = `${wrap.id}/${wrap.attempt} vs ${step.id}/${step.attempt}`
    }
    const prev = attempts.get(step.id)
    if (prev !== undefined && wrap.attempt > prev) log.retries.push({ id: step.id, attempt: wrap.attempt, after: i })
    attempts.set(step.id, Math.max(prev ?? 0, wrap.attempt))
    await wait(120)
    await checkOverflow('step:' + step.type)
    if (!seenTypes.has(step.type)) {
      seenTypes.add(step.type); log.types.push(step.type)
      await shot(page, `${opts.prefix}-step-${step.type}`)
    }
    if (step.type === 'write-word') {
      // Generic runs do not write (that needs stroke data and many pointer events): "I can't write right now" never traps.
      // opts.onWrite(page, step, log) takes over the step when a suite really writes.
      log.write ??= { seen: 0, skipped: 0 }
      log.write.seen++
      if (opts.onWrite) { await opts.onWrite(page, step, log); continue }
      await clickText(page, "I can't write right now", 'button')
      log.write.skipped++
      await wait(150)
      continue
    }
    log.lastStep = step
    const how = opts.decide(step, i++, wrap)
    if (process.env.E2E_TRACE) console.log('TRACE', new Date().toISOString().slice(11,23), step.type, step.id, how)
    if (step.type === 'speak-line') {
      if (opts.onSpeak) { await opts.onSpeak(page, step, log); continue } // custom driver (fake microphone checks)
      await speak(page, how, log, opts)
      continue
    }
    const hBefore = await heartsNow(page)
    const saidBefore = await page.evaluate(() => window.__said)
    try { await act(page, step, how) } catch (e) { await shot(page, `${opts.prefix}-FAIL-${step.type}`); console.log('act failed', step.id, JSON.stringify(step).slice(0, 400), await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 400))); throw e }
    log.answered++
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    await wait(700) // the answer is spoken ~350 ms after the sheet opens
    log.said ??= []
    log.said.push({ type: step.type, mode: step.mode, how, pairs: step.pairs?.length, delta: (await page.evaluate(() => window.__said)) - saidBefore })
    if (how === 'wrong') {
      await wait(100)
      log.hearts.push({ step: step.id, before: hBefore, after: await heartsNow(page), attempt: wrap.attempt })
    }
  }
  return log
}

async function speak(page, how, log, opts) {
  const info = { how, canRecordButton: await exists(page, '.sl-record'), self: false, micMsg: null }
  if (how === 'skip') {
    await clickText(page, 'Skip this one', 'button')
    await wait(200); log.spoke.push({ ...info, result: 'skipped' }); return
  }
  // Try the microphone (none in headless): must fall back to self-report, not hang or throw.
  if (info.canRecordButton) { await (await page.$('.sl-record')).click(); await wait(800) }
  info.micMsg = await text(page, '.sl-status')
  info.self = await exists(page, '.sl-self')
  await shot(page, `${opts.prefix}-step-speak-line-fallback`)
  if (!info.self) { log.spoke.push({ ...info, result: 'no self-report' }); await clickText(page, 'Skip this one'); return }
  await clickText(page, how === 'selfreport-no' ? 'Not yet' : 'Got it', '.sl-self button')
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  log.answered++
  log.spoke.push({ ...info, result: how })
}
