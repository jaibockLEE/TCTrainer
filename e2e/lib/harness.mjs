// Shared state and helpers: reporting, browser/page setup, IndexedDB dump, lesson navigation, step driving.
import puppeteer from 'puppeteer'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { attachCoverage } from './coverage.mjs'
import { attachFitAudit } from './fitAudit.mjs'
import { streakProbe } from './streak.mjs'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const APP = resolve(ROOT, '../app')
export const DIST = process.env.E2E_DIST ? resolve(process.env.E2E_DIST) : resolve(APP, 'dist')
export const PUBLIC = resolve(APP, 'public')
export const ARTIFACTS = resolve(ROOT, 'artifacts')
mkdirSync(ARTIFACTS, { recursive: true })

export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- reporting -----------------------------------------------------------------
/**
 * E2E_DEEP=1 keeps the original slow, exhaustive behaviour (real animations, real timers, human-pace waits, every
 * playthrough); the default is a fast mode that checks the same things (see e2e/README.md "Fast mode vs DEEP").
 */
export const DEEP = !!process.env.E2E_DEEP
const TIMING = !!process.env.E2E_TIMING // E2E_TIMING=1 prefixes every check with the seconds since the run began (for profiling)
const T0 = Date.now()
export const results = []
export const errors = []
export const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${TIMING ? `[${((Date.now() - T0) / 1000).toFixed(0)}s] ` : ''}${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + String(detail).slice(0, 400) : ''}`)
}

// ---- data-driven expectations (public/lessons/index.json) ---------------------------
let WORDS_BY_ID_E2E = null
/** A word's written form as a write step shows it: its CJK characters, in order, repeats included (app lib/vocab.ts writtenForm). */
export function writtenFormOf(wordId) {
  WORDS_BY_ID_E2E ??= new Map(JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8')).map((w) => [w.id, w]))
  const w = WORDS_BY_ID_E2E.get(wordId)
  if (!w) return ''
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => /[㐀-鿿]/.test(x)) ?? variants[0]
  return [...v.replace(/（.*?）|\(.*?\)/g, '')].filter((c) => /[㐀-鿿]/.test(c)).join('')
}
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
  attachCoverage(env.browser, { dist: DIST, base: env.base }) // suite map recording, only with E2E_COVERAGE (lib/coverage.mjs)
  return env.browser
}

// ---- page helpers --------------------------------------------------------------
/**
 * fast (default: on unless E2E_DEEP): condition waits and short pauses in playRun/openLessonPage/leaveSummary.
 * reduceMotion (default: same as fast): emulate prefers-reduced-motion (no sheet slide, confetti or count-up animations).
 * intro (default: false): true leaves the first-launch intro (tctrainer.intro) unseeded so a brand-new visitor sees it (landing.mjs, intro.mjs). Every other suite gets it seeded as seen, or a blank browser would open on the intro.
 * activePrompt (default: false): true lets the Friday "most active learners" feedback prompt (components/ActivePrompt.tsx) open; every other page sets window.__TCT_ACTIVE_PROMPT__ = false so suites that sign in for other reasons are not interrupted (feedback.mjs tests the prompt).
 * fastTimers (default: same as fast): shorten two of the app's fixed timers (the 10 s "dialogue Continue unlocks anyway" and the 650 ms pause after a written rep). Pass reduceMotion:false / fastTimers:false for a page whose job is to see the real thing.
 * speakMix (default: false): true keeps Practice -> Speaking's mix of question kinds (lib/speech/speakMix.ts); otherwise window.__TCT_SPEAK_MODE__ fixes them (new words as a round, sentences classic).
 */
export async function newPage(ctx, { width = 390, height = 844, scheme = 'light', tag = '', fast = !DEEP, reduceMotion = fast, fastTimers = fast, intro = false, activePrompt = false, speakMix = false } = {}) {
  const page = await ctx.newPage()
  if (!activePrompt) await page.evaluateOnNewDocument(() => { window.__TCT_ACTIVE_PROMPT__ = false })
  // The speaking mix (app/src/lib/speech/speakMix.ts) picks each practice card's kind of question by a hash; every suite
  // but the one that tests it (speakMix: true, or its own window.__TCT_SPEAK_MODE__) gets the fixed kinds it was written
  // for: new words as a round (else "Say this word out loud"), sentences classic.
  if (!speakMix) await page.evaluateOnNewDocument(() => { if (!window.__TCT_SPEAK_MODE__) window.__TCT_SPEAK_MODE__ = { word: 'round', sentence: 'classic' } })
  page.__fast = fast
  page.__reduced = reduceMotion
  page.__scheme = scheme
  await page.setViewport({ width, height, isMobile: true })
  await setScheme(page, scheme)
  // A blank browser would open on the first-launch intro; every suite but landing/intro starts as someone who has seen it.
  if (!intro) await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('tctrainer.intro')) localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
  if (process.env.E2E_TRACE) { page.on('console', (m) => console.log('CONSOLE', m.type(), m.text().slice(0,200))); page.on('error', (e) => console.log('PAGE ERROR(crash)', e.message)); page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log('NAV', f.url()) }); env.browser.on('disconnected', () => console.log('BROWSER DISCONNECTED')) }
  await attachFitAudit(page, ARTIFACTS)
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`))
  // Tesseract (the Camera tool's text reader) prints harmless "Parameter not found" notes about its model as console errors.
  page.on('console', (m) => { if (m.type() === 'error' && !/^Warning: Parameter not found: /.test(m.text())) errors.push(`${tag} console: ${m.text()}`) })
  page.on('requestfailed', (r) => { if (!/favicon|aborted/i.test(r.failure()?.errorText ?? '')) errors.push(`${tag} requestfailed: ${r.url()} ${r.failure()?.errorText}`) })
  // E2E_CPU=4 (any factor >= 1): throttle the page's CPU like a slow CI runner, to flush out races between the test and the app.
  if (Number(process.env.E2E_CPU) > 1) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.E2E_CPU) })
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
  if (fast) {
    // (window.__fastTimers = false keeps the real timer; newPage sets it from the fastTimers option)
    // The first dialogue pass unlocks Continue after one full play or 10 s (DIALOGUE_WAIT_MS): do not sit through the 10 s.
    await page.evaluateOnNewDocument((timers) => {
      // The app's own fixed waits: the dialogue Continue fallback (10 s, DIALOGUE_WAIT_MS) and the pause after a written rep (650 ms, REP_PAUSE_MS).
      const FAST_DELAYS = { 10000: 400, 650: 150 }
      const st = window.setTimeout.bind(window)
      window.__fastTimers = timers
      window.setTimeout = (fn, ms, ...a) => st(fn, window.__fastTimers && FAST_DELAYS[ms] !== undefined ? FAST_DELAYS[ms] : ms, ...a)
    }, fastTimers)
  }
  await page.evaluateOnNewDocument(() => {
    window.addEventListener('unhandledrejection', (e) => console.error('UNHANDLED REJECTION: ' + (e.reason?.stack ?? e.reason)))
    // Sound effects (lib/sfx.ts) are synthesized: record the first frequency of every tone they schedule, so a test can tell which one played.
    window.__sfx = []
    const AC = window.AudioContext || window.webkitAudioContext
    if (AC) {
      const make = AC.prototype.createOscillator
      AC.prototype.createOscillator = function () {
        const o = make.call(this)
        const set = o.frequency.setValueAtTime.bind(o.frequency)
        o.frequency.setValueAtTime = (f, t) => { window.__sfx.push(Math.round(f * 100) / 100); return set(f, t) }
        return o
      }
    }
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

/** Skips every card of a "Say it in Chinese" round with its "↻ Skip" button until the summary is up (each card twice: it comes back once). */
export async function skipRound(page) {
  for (let k = 0; k < 30; k++) {
    await page.waitForFunction(() => !document.querySelector('.sw') || document.querySelector('.sw-summary')
      || (document.querySelector('.sw')?.dataset.phase === 'asking' && document.querySelector('.sw-skip')), { timeout: 6000 }).catch(() => {})
    const clicked = await page.evaluate(() => {
      if (!document.querySelector('.sw') || document.querySelector('.sw-summary')) return null
      if (document.querySelector('.sw')?.dataset.phase !== 'asking') return false
      document.querySelector('.sw-skip')?.click()
      return true
    })
    if (clicked === null) return
    await new Promise((r) => setTimeout(r, 40))
  }
}

/** Colour scheme (and, on fast pages, reduced motion) for a page; emulateMediaFeatures replaces the whole set, so always go through here. */
export const setScheme = (page, scheme) => {
  page.__scheme = scheme
  return page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, ...(page.__reduced ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [])])
}
/** A fixed pause that fast pages shorten (the slow value is what the suite always used). */
export const nap = (page, fastMs, slowMs) => wait(page.__fast ? fastMs : slowMs)

export const text = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\n+/g, ' | ')).catch(() => null)
export const exists = (page, sel) => page.$(sel).then((e) => !!e)
/**
 * Study is split into sub-tabs (Today, Practice, Lessons; components/Home.tsx): opens the named one ('today', 'practice',
 * 'lessons'), as a person would by tapping it. No-op when Study is not on screen or that part is already open.
 */
export async function studyTab(page, name) {
  await page.evaluate((n) => {
    const tab = document.getElementById(`study-tab-${n}`)
    if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click()
  }, name)
  await page.waitForFunction((n) => { const p = document.getElementById(`study-panel-${n}`); return !p || !p.hidden }, { timeout: 3000 }, name).catch(() => {})
}

/** When an element is on a Study sub-tab that is not open, opens that tab first. */
async function revealOnStudy(page, el) {
  const panel = await el.evaluate((e) => { const p = e.closest('.study-panel'); return p && p.hidden ? p.id.replace('study-panel-', '') : null })
  if (panel) await studyTab(page, panel)
}

/** Clicks the first `sel` whose text contains `t` (a string, or an array of alternatives such as the English and Chinese label). */
export async function clickText(page, t, sel = 'button') {
  const ts = Array.isArray(t) ? t : [t]
  for (const el of await page.$$(sel)) {
    const txt = await el.evaluate((e) => e.textContent)
    if (!ts.some((x) => txt.includes(x))) continue
    await revealOnStudy(page, el)
    // Centre it first: puppeteer only scrolls "if needed", which can leave the button right under the
    // sticky lesson top bar (.gl-top) or footer, so the click would land on that bar instead.
    await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await el.click()
    return
  }
  throw new Error('no element with text ' + t)
}
/**
 * Opens Settings from the tab bar and, with a group, that group's page ('Account', 'Daily goal and reminders', 'Lessons and books',
 * 'Sound and speech', 'Display', 'Language', 'Your data', 'Help and about'). Without a group it ends on the list. Safe from anywhere, including from
 * inside a Settings page (the tab returns to the list first).
 */
export async function openSettings(page, group) {
  await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Settings')?.click() })
  await page.waitForSelector('.settings-home', { timeout: 8000 })
  if (!group) return
  await page.waitForFunction((g) => [...document.querySelectorAll('.settings-row-title')].some((t) => t.textContent === g), { timeout: 8000 }, group)
  await page.evaluate((g) => { [...document.querySelectorAll('.settings-row')].find((r) => r.querySelector('.settings-row-title')?.textContent === g)?.click() }, group)
  await page.waitForFunction((g) => document.querySelector('#settings-page-h')?.textContent === g, { timeout: 8000 }, group)
}
/** The Back to Settings button on a Settings page; waits for the list. */
export async function settingsBack(page) {
  await page.evaluate(() => { document.querySelector('.settings-back')?.click() })
  await page.waitForSelector('.settings-home', { timeout: 8000 })
}

/** Leaves the Summary: closes the day-complete celebration if it is up, then taps Done. */
export async function leaveSummary(page) {
  if (page.__fast) {
    // The day-complete card appears a moment after the Summary: wait for it as long as before, but go on the moment it is there.
    await page.waitForSelector('.celebration-continue', { timeout: 600 }).catch(() => {})
    if (await exists(page, '.celebration-continue')) { await page.click('.celebration-continue'); await page.waitForSelector('.celebration-continue', { hidden: true, timeout: 2000 }).catch(() => {}) }
  } else {
    await wait(600)
    if (await exists(page, '.celebration-continue')) { await page.click('.celebration-continue'); await wait(400) }
  }
  await clickText(page, 'Done')
}
export const shot = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `lesson-${name}.png`) })
export const overflow = (page) => page.evaluate(() => {
  const d = document.documentElement
  const wide = [...document.querySelectorAll('.guided *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map((e) => e.className || e.tagName)
  return { sw: d.scrollWidth, iw: innerWidth, wide }
})

/** One IndexedDB record (or, without a key, every record) of the app's own database, as plain JSON; null when the store is missing. */
export const readStore = (page, store, key) => page.evaluate((store, key) => new Promise((res, rej) => {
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
/** Puts one record into a store of the app's own database (the app must have opened it already, so the schema exists). */
export const putStore = (page, store, row) => page.evaluate((store, row) => new Promise((res, rej) => {
  const r = indexedDB.open('tctrainer')
  r.onerror = () => rej(r.error)
  r.onsuccess = () => {
    const db = r.result
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).put(row)
    tx.oncomplete = () => { db.close(); res() }
    tx.onerror = () => rej(tx.error)
  }
}), store, row)

/**
 * Makes the learner "returning" for the Study screen (a first-time user sees only Start lesson and the lesson list): stores one
 * finished-lesson record for a lesson that is not in the book list, so the strip and the lesson rows are unchanged, then reloads Home.
 * The page must already have loaded the app once (so the database exists).
 */
export async function seedReturning(page) {
  await putStore(page, 'lessons', { lessonId: '99-99', completedAt: new Date(Date.now() - 86400000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 0, missed: {} })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
}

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
  await page.goto(base + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
  await page.waitForSelector('details.book')
  await studyTab(page, 'lessons')
  await page.evaluate((book, lesson) => {
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === `Book ${book}`)
    d.open = true
    const b = [...d.querySelectorAll('.lesson-open')].find((x) => x.querySelector('.lesson-name').textContent.trim() === `Lesson ${lesson}`)
    b.click()
  }, book, lesson)
  await page.waitForSelector('.lesson-head')
  // the guided card appears once the lesson index is read
  if (page.__fast) await page.waitForSelector('.guided-card', { timeout: 3000 }).catch(() => {})
  else await wait(500)
}

/** The guided lesson is on screen (its first card or step is up). */
export async function guidedUp(page, timeout = 10000) {
  await page.waitForSelector('.guided', { timeout })
  if (page.__fast) await page.waitForSelector('.gl-teach-wrap, .gl-step, .gl-sheet, .gl-summary, .gl-out', { timeout: 5000 }).catch(() => {})
  else await wait(500)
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
// Every heart has two states (cracked, then broken): the lesson counts TRIES (10 with 5 hearts), data-tries on the hearts.
export const heartsNow = (page) => page.$eval('.gl-hearts', (e) => Number(e.dataset.tries)).catch(() => null)
/** The hearts' accessible label, e.g. "5 of 5 hearts, 1 cracked, 9 tries left". */
export const heartsLabel = (page) => page.$eval('.gl-hearts', (e) => e.getAttribute('aria-label')).catch(() => null)

async function choose(page, idx) {
  const btns = await page.$$('.st-choices .choice')
  await btns[idx].evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await btns[idx].click()
}

// ---- pinyin answers: build the line from syllable tiles and tones (components/PinyinBuild) --------
/** Toneless text of a pinyin string, spaces and apostrophes removed ("yèshì" -> "yeshi"). */
export const tonelessOf = (p) => p.split('/')[0].trim().normalize('NFD').replace(/[̀́̄̌]/g, '').normalize('NFC').toLowerCase().replace(/[^a-zü]+/g, '')
/** The tone (1-5) of each of n syllables of a toned pinyin string. */
export function tonesOf(p, n) {
  const first = p.split('/')[0].trim()
  const toneIn = (t) => { const d = t.normalize('NFD'); return d.includes('̄') ? 1 : d.includes('́') ? 2 : d.includes('̌') ? 3 : d.includes('̀') ? 4 : 5 }
  const parts = first.split(/[\s']+/)
  if (parts.length === n) return parts.map(toneIn)
  const marks = [...first.normalize('NFD')].map((c) => ({ '̄': 1, '́': 2, '̌': 3, '̀': 4 })[c]).filter(Boolean)
  return Array.from({ length: n }, (_, i) => marks[i] ?? 5)
}
/** The answer's syllables, found by cutting its toneless text into tiles of the bank (a repeated tile may be used as often as it occurs). */
export function answerSyllables(step) {
  const target = tonelessOf(step.answer)
  const walk = (rest, left) => {
    if (!rest) return []
    for (const t of new Set(left)) {
      if (!rest.startsWith(t)) continue
      const next = [...left]; next.splice(next.indexOf(t), 1)
      const tail = walk(rest.slice(t.length), next)
      if (tail) return [t, ...tail]
    }
    return null
  }
  return walk(target, step.options) ?? []
}
/** Builds the line: for each [syllable, tone] tap the tile, then the tone; then press Check answer (unless `check` is false). */
export async function buildPick(page, parts, { check = true } = {}) {
  for (const [syl, tone] of parts) {
    const tiles = await page.$$(`.pb-tile:not(:disabled)`)
    let tile = null
    for (const t of tiles) { const label = await t.evaluate((e) => e.getAttribute('aria-label')); if (label === `syllable ${syl}` || label === `音節 ${syl}`) { tile = t; break } }
    if (!tile) throw new Error(`no free tile "${syl}"`)
    await tile.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await tile.click()
    const b = await page.$(`.pb-tone[data-tone="${tone}"]`)
    await b.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await b.click()
  }
  if (check) {
    const c = await page.$('[data-pb-check]')
    await c.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await c.click()
  }
}
/** how: 'correct', 'wrong' (a different sound in the first slot) or 'wrong-tone' (right sounds, the first tone changed). */
async function actPinyin(page, step, how) {
  const syls = answerSyllables(step)
  if (!syls.length) throw new Error(`cannot split the answer into tiles for ${step.id}`)
  const tones = tonesOf(step.answer, syls.length)
  const parts = syls.map((s, i) => [s, tones[i]])
  if (how === 'wrong') {
    const spare = [...step.options]
    for (const s of syls) spare.splice(spare.indexOf(s), 1)
    parts[0] = [spare[0], 1]
  } else if (how === 'wrong-tone') parts[0] = [parts[0][0], (parts[0][1] % 5) + 1]
  return buildPick(page, parts)
}

/**
 * "So close!" (components/lesson/StepFrame.tsx AlmostSheet): a nearly right first try earns one more. Presses Try again
 * (after the sheet's 250 ms guard) and waits for the same step to come back fresh (data-again on .gl-step).
 */
export async function tryAgain(page, { key = false } = {}) {
  await page.waitForSelector('.gl-sheet-almost .gl-try-again', { timeout: 5000 })
  await wait(300)
  if (key) await page.keyboard.press('Enter')
  else await page.click('.gl-sheet-almost .gl-try-again')
  await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost') && document.querySelector('.gl-step[data-again] .st'), { timeout: 5000 })
}

/** Taps every word in a word-order answer line back to the bank (after "So close!" -> Try again the line keeps the last try). */
async function clearLine(page) {
  for (let n = 0; n < 40; n++) {
    const t = await page.$('.st-answer-row .st-tiles > button.st-tile:not([disabled])')
    if (!t) return
    await t.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await t.click()
    await nap(page, 5, 30)
  }
}

/**
 * The second try of a word-order step after "So close!": the line still holds the first try (WordOrder `tried`), and the very
 * same line is not taken again ("You already tried this answer."). Changes it into another wrong line (the last word back to
 * the bank, or the first if that would be right; a one-word line gets a word added) and presses Check, so a deliberate miss
 * still ends as a counted wrong answer.
 */
export async function missAgain(page, step) {
  const line = await page.$$eval('.st-answer-row .st-tiles > .st-tile', (els) => els.map((e) => e.querySelector('.st-hanzi')?.textContent ?? ''))
  const right = step.answer.map((a) => a.h).join('')
  const tapLine = async (i) => {
    const t = (await page.$$('.st-answer-row .st-tiles > button.st-tile'))[i]
    await t.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await t.click()
  }
  if (line.length >= 2) {
    await tapLine(line.slice(0, -1).join('') !== right ? line.length - 1 : 0)
  } else {
    const free = await page.$$eval('.st-wo-bank .st-tiles > .st-tile', (els) => els.map((e) => (e.disabled ? null : e.querySelector('.st-hanzi')?.textContent ?? '')))
    const i = free.findIndex((h) => h !== null && line.join('') + h !== right)
    if (i < 0) throw new Error(`missAgain: no other wrong line for ${step.id}`)
    const t = (await page.$$('.st-wo-bank .st-tiles > .st-tile'))[i]
    await t.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await t.click()
  }
  await nap(page, 20, 80)
  await clickText(page, ['Check', '檢查'], '.gl-continue')
}

/** Answer (or deliberately miss) one exercise step. */
async function act(page, step, how) {
  const t = step.type
  const wrongOf = (i, n) => (i + 1) % n
  if (t === 'vocab-choice' && step.pick === 'tiles') return actPinyin(page, step, how)
  if (t === 'vocab-choice' || t === 'cloze' || t === 'translate-choice' || t === 'comprehension' || t === 'listen-pick') {
    const n = step.options.length
    const ai = t === 'vocab-choice' || t === 'translate-choice' ? step.options.indexOf(step.answer)
      : t === 'cloze' ? step.options.indexOf(step.segs[step.blank].h) : step.answerIndex
    if (ai < 0) throw new Error(`answer not in options for ${step.id}`)
    await choose(page, how === 'wrong' ? wrongOf(ai, n) : ai)
    return
  }
  if (t === 'word-order') {
    await clearLine(page) // a line kept from the try before "So close!" (an answer is built from an empty line)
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
    const stray = step.bank.findIndex((b, k) => !used.has(k) && b.p !== '')
    const clicks = how === 'wrong' ? [order[0]] : how === 'scramble' ? [...(stray >= 0 ? [stray] : []), ...[...order].reverse()] : order
    for (const i of clicks) { await kids[i].evaluate((e) => e.scrollIntoView({ block: 'center' })); await kids[i].click(); await nap(page, 5, 40) }
    if (how === 'wrong' && step.answer.length === 1) throw new Error('cannot miss a 1-tile word-order')
    await nap(page, 20, 80)
    await clickText(page, ['Check', '檢查'], '.gl-continue')
    // The line already tried before "So close!" is not taken twice: change it into another (wrong) line.
    await page.waitForFunction(() => document.querySelector('.gl-sheet') || document.querySelector('[data-testid=wo-repeat]')?.textContent, { timeout: 3000 }).catch(() => {})
    if (!(await page.$('.gl-sheet')) && (await page.$eval('[data-testid=wo-repeat]', (e) => e.textContent).catch(() => ''))) await missAgain(page, step)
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
      for (let m = 0; m < 3; m++) { await L[ids[0]].click(); await R[ids[1 + (m % (ids.length - 1))]].click(); await nap(page, 20, 80) }
    }
    for (const id of ids) { await L[id].evaluate((e) => e.scrollIntoView({ block: 'center' })); await L[id].click(); await R[id].click(); await nap(page, 10, 60) }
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
  const log = { seq: [], sheets: [], answered: 0, types: [], teach: [], retries: [], overflow: [], hearts: [], spoke: [] }
  let guard = 0; let i = 0; let dialogueDone = opts.dialogueDone
  // Review screenshots (artifacts/): ~0.5 s each, so fast mode only takes them on runs that ask (opts.shots) -- the primary light and dark runs.
  const snapshot = async (name) => { if (opts.shots ?? !page.__fast) await shot(page, `${opts.prefix}-${name}`) }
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
      const kind = await page.evaluate(() => document.querySelector('.gl-fix-intro') ? 'fix' : document.querySelector('.gl-dialogue') ? 'dialogue' : document.querySelector('.gl-vocab') ? 'vocab' : document.querySelector('.gl-pattern') ? 'grammar' : 'text')
      if (kind === 'fix') {
        // The card that opens the "Fix your mistakes" section (ungraded): what it says and how it is built.
        if (page.__fast) await page.waitForFunction(() => document.activeElement?.id === 'gl-fix-title', { timeout: 1500 }).catch(() => {})
        log.fixCards ??= []
        log.fixCards.push(await page.evaluate(() => {
          const sec = document.querySelector('.gl-fix-intro'); const h = sec?.querySelector('h2')
          const btns = [...document.querySelectorAll('.gl-teach-wrap button')]
          return {
            title: h?.textContent ?? null, lead: sec?.querySelector('.gl-lead')?.textContent ?? null, count: Number(sec?.dataset.count),
            labelledBy: sec?.getAttribute('aria-labelledby') === h?.id, headingFocused: document.activeElement === h,
            buttons: btns.map((b) => b.textContent), bar: document.querySelector('.gl-bar')?.getAttribute('aria-valuenow') ?? null,
            tries: Number(document.querySelector('.gl-hearts')?.dataset.tries ?? NaN), chip: !!document.querySelector('.gl-fix-chip'),
            sheet: !!document.querySelector('.gl-sheet'),
          }
        }))
        log.fixCards.at(-1).at = log.seq.length
        await opts.onFixCard?.(page, log)
      }
      if (process.env.E2E_TRACE) console.log('TRACE', new Date().toISOString().slice(11,23), 'teach', kind)
      if (!page.__fast || opts.overflow || !seenTeach.has(kind)) await nap(page, 80, 200)
      await checkOverflow('teach:' + kind)
      if (!seenTeach.has(kind)) {
        seenTeach.add(kind); log.teach.push(kind)
        await snapshot(`teach-${kind}`)
      }
      if (kind === 'vocab') {
        const before = opts.netWords?.length ?? 0
        // Continue stays locked until each word was tapped; then it must unlock.
        log.vocabGate ??= []
        const lockedBefore = await page.$eval('.gl-teach-wrap .gl-continue', (b) => b.disabled)
        const hasLead = await exists(page, '.gl-lead')
        const cards = await page.$$('.gl-vocab-card .gl-hear')
        for (const b of cards) { await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b.click(); await nap(page, 0, 60) }
        if (page.__fast) await page.waitForFunction(() => !document.querySelector('.gl-teach-wrap .gl-continue')?.disabled, { timeout: 1500 }).catch(() => {})
        else await wait(250)
        const lockedAfter = await page.$eval('.gl-teach-wrap .gl-continue', (b) => b.disabled)
        log.vocabGate.push({ cards: cards.length, lockedBefore, lockedAfter, hasLead })
        log.seq.push({ teach: 'vocab', words: cards.length })
        if (opts.netWords) log.vocabAudio = opts.netWords.slice(before).map((r) => r.status)
      }
      if (kind === 'grammar') { { const b = await page.$('.gl-example .play, .gl-turn .play'); await b?.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b?.click() } await nap(page, 60, 300) }
      if (kind === 'dialogue') {
        if (opts.dialogue && !dialogueDone) { await opts.dialogue(page); dialogueDone = true }
        // Continue unlocks after one full play or 10 s.
        await page.waitForFunction(() => !document.querySelector('.gl-teach-wrap .gl-continue')?.disabled, { timeout: 15000 })
      }
      const teachSig = await page.$eval('.gl-teach-wrap', (w) => w.innerText.slice(0, 300)).catch(() => '')
      try { await clickText(page, ['Continue', '繼續'], '.gl-continue') } catch (e) { await shot(page, `${opts.prefix}-FAIL-teach-${kind}`); console.log('teach continue failed', kind, await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 300))); throw e }
      if (page.__fast) await page.waitForFunction((was) => { const w = document.querySelector('.gl-teach-wrap'); return !w || w.innerText.slice(0, 300) !== was }, { timeout: 4000 }, teachSig).catch(() => {})
      else await wait(150)
      continue
    }
    if (await exists(page, '.gl-sheet-almost')) { await tryAgain(page); continue } // left by a custom driver: ask again
    if (await exists(page, '.gl-sheet')) {
      const sheetSeen = Date.now() // the sheet ignores Continue taps for its first 250 ms (FeedbackSheet.go), so do not click before then
      // fast: the sheet takes focus when it is up (no slide to sit through); deep: the 0.2 s slide plus margin
      if (page.__fast) await page.waitForFunction(() => { const s = document.querySelector('.gl-sheet'); return !s || s.contains(document.activeElement) }, { timeout: 1500 }).catch(() => {})
      if (!page.__reduced) await wait(page.__fast ? 220 : 320)
      const info = await page.evaluate(() => {
        const s = document.querySelector('.gl-sheet'); const a = document.activeElement
        return { title: s.querySelector('.gl-sheet-title').innerText, focusInSheet: !!a && s.contains(a), focusedIsContinue: a?.classList.contains('gl-continue'), text: s.innerText.replace(/\n+/g, ' | ') }
      })
      // The streak fire on the progress bar and the streak moment (every 5th right answer in a row): see streak.mjs.
      { const p = await page.evaluate(streakProbe); info.bar = p.bar; info.combo = p.badge }
      log.sheets.push(info)
      await checkOverflow('sheet')
      if (process.env.E2E_TRACE) console.log('TRACE', new Date().toISOString().slice(11,23), 'sheet', info.title)
      const key = info.title.includes('Correct') ? 'right' : 'wrong'
      if (!seenTeach.has('sheet-' + key)) { seenTeach.add('sheet-' + key); await snapshot(`sheet-${key}`) }
      await opts.onSheet?.(page, info, log)
      const sheetEl = await page.$('.gl-sheet')
      if (page.__fast) await wait(Math.max(0, 280 - (Date.now() - sheetSeen)))
      try { await clickText(page, ['Continue', '繼續'], '.gl-continue') } catch (e) { await shot(page, `${opts.prefix}-FAIL-sheet`); console.log('sheet continue failed', JSON.stringify(info), await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 300))); throw e }
      if (page.__fast) await page.waitForFunction((el) => !el.isConnected, { timeout: 4000 }, sheetEl).catch(() => {})
      else await wait(150)
      continue
    }
    const step = await readStep(page)
    if (!step) { await nap(page, 40, 120); continue }
    const wrap = await page.$eval('.gl-step', (e) => ({ id: e.dataset.stepId, attempt: Number(e.dataset.attempt), fix: e.dataset.fix ? Number(e.dataset.fix) : 0, chip: e.querySelector('.gl-fix-chip')?.textContent ?? null }))
    if (wrap.id !== step.id || wrap.attempt !== step.attempt) {
      log.attrMismatch = `${wrap.id}/${wrap.attempt} vs ${step.id}/${step.attempt}`
    }
    log.seq.push({ id: step.id, attempt: wrap.attempt, type: step.type, drill: !!step.drill, pick: step.pick, mode: step.mode, fix: wrap.fix, chip: wrap.chip })
    if (wrap.fix && opts.onFixStep && !log.fixStepSeen) { log.fixStepSeen = true; await opts.onFixStep(page, step, log) }
    const prev = attempts.get(step.id)
    if (prev !== undefined && wrap.attempt > prev) log.retries.push({ id: step.id, attempt: wrap.attempt, after: i })
    attempts.set(step.id, Math.max(prev ?? 0, wrap.attempt))
    await nap(page, 0, 120)
    await checkOverflow('step:' + step.type)
    if (!seenTypes.has(step.type)) {
      seenTypes.add(step.type); log.types.push(step.type)
      await snapshot(`step-${step.type}`)
    }
    if (step.type === 'write-word') {
      // Generic runs do not write (that needs stroke data and many pointer events): "I can't write right now" never traps.
      // opts.onWrite(page, step, log) takes over the step when a suite really writes.
      log.write ??= { seen: 0, skipped: 0 }
      log.write.seen++
      // Owner's rule: a write step shows the WHOLE written form (every character, repeats too), never part of it.
      const shown = await page.evaluate(() => {
        const slots = [...document.querySelectorAll('.wr .wr-word .wr-slot')].map((e) => e.textContent)
        return slots.length ? slots.join('') : (document.querySelector('.wr .wr-char')?.textContent ?? '')
      })
      const expected = writtenFormOf(step.wordId)
      check(`write step ${step.wordId}: its boxes are the whole written form ${expected}`, !!expected && shown === expected, JSON.stringify({ shown, expected, chars: step.chars }))
      if (opts.onWrite) { await opts.onWrite(page, step, log); continue }
      await clickText(page, ["I can't write right now", '現在不方便寫字'], 'button')
      log.write.skipped++
      await nap(page, 40, 150)
      continue
    }
    log.lastStep = step
    const how = opts.decide(step, i++, wrap)
    if (process.env.E2E_TRACE) console.log('TRACE', new Date().toISOString().slice(11,23), step.type, step.id, how)
    if (step.type === 'speak-words') {
      // The "Say it in Chinese" round (speaking, no hearts): generic runs skip it; suites that speak take it over (speakmore.mjs).
      log.spokeWords = (log.spokeWords ?? 0) + 1
      if (opts.onSpeakWords) { await opts.onSpeakWords(page, step, log); continue }
      // There is no whole-round skip (owner, 2026-12: one "↻ Skip" per card): skip every card. A skipped card goes to the
      // back of the stack once, then its second skip counts as missed, so the round ends in its summary.
      await skipRound(page)
      continue
    }
    if (step.type === 'speak-line') {
      await opts.beforeSpeak?.(page, step)
      if (opts.onSpeak) { await opts.onSpeak(page, step, log); continue } // custom driver (fake microphone checks)
      await speak(page, how, log, opts)
      // A word's "Repeat after me" says the WORD after an answer that is not a pass (~550 ms after its sheet opens): let it
      // play here, so the runs that count word playbacks do not put it on the next step.
      if (opts.trackSaid) await wait(700)
      continue
    }
    const hBefore = await heartsNow(page)
    const saidBefore = await page.evaluate(() => window.__said)
    try { await act(page, step, how) } catch (e) { await shot(page, `${opts.prefix}-FAIL-${step.type}`); console.log('act failed', step.id, JSON.stringify(step).slice(0, 400), await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 400))); throw e }
    log.answered++
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    // A nearly right miss gets "So close!" first: nothing counted yet. Try again and answer the same way once more,
    // so a deliberate miss still ends as a counted wrong answer.
    if (await exists(page, '.gl-sheet-almost')) {
      log.almost ??= []
      log.almost.push({ step: step.id, how, before: hBefore, after: await heartsNow(page), title: await text(page, '.gl-sheet-almost .gl-sheet-title') })
      await tryAgain(page)
      const again = (await readStep(page)) ?? step
      try { if (again.type === 'word-order') await missAgain(page, again); else await act(page, again, how) } catch (e) { await shot(page, `${opts.prefix}-FAIL-again-${step.type}`); throw e }
      await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 6000 })
    }
    // The answer is spoken ~350 ms after the sheet opens. Only the runs that count word playbacks (opts.trackSaid) sit through it,
    // and in fast mode only after the step types whose playback they check (see sayChecks in lesson.mjs).
    if (!page.__fast || (opts.trackSaid && (step.type === 'vocab-choice' || step.type === 'match-pairs'))) await wait(700)
    log.said ??= []
    log.said.push({ type: step.type, mode: step.mode, how, pairs: step.pairs?.length, delta: (await page.evaluate(() => window.__said)) - saidBefore })
    if (how === 'wrong' || how === 'wrong-tone') {
      await wait(100)
      log.hearts.push({ step: step.id, before: hBefore, after: await heartsNow(page), attempt: wrap.attempt })
    }
  }
  return log
}

async function speak(page, how, log, opts) {
  const info = { how, canRecordButton: await exists(page, '.sl-record'), self: false, micMsg: null }
  if (how === 'skip') {
    await clickText(page, ['Skip this one', '跳過這題'], 'button')
    await nap(page, 50, 200); log.spoke.push({ ...info, result: 'skipped' }); return
  }
  // Try the microphone (none in headless): must fall back to self-report, not hang or throw.
  if (info.canRecordButton) {
    await (await page.$('.sl-record')).click()
    if (page.__fast) await page.waitForSelector('.sl-self', { timeout: 3000 }).catch(() => {})
    else await wait(800)
  }
  info.micMsg = await text(page, '.sl-status')
  info.self = await exists(page, '.sl-self')
  if (opts.shots ?? !page.__fast) await shot(page, `${opts.prefix}-step-speak-line-fallback`)
  if (!info.self) { log.spoke.push({ ...info, result: 'no self-report' }); await clickText(page, ['Skip this one', '跳過這題']); return }
  await clickText(page, how === 'selfreport-no' ? ['Not yet', '還不行'] : ['Got it', '說對了'], '.sl-self button')
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  log.answered++
  log.spoke.push({ ...info, result: how })
}
