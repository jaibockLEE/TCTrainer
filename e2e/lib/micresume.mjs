// The microphone after an app switch (owner, 2026-12, iPhone home-screen app: "after switching to another app and back,
// the mic sometimes records but never stops by itself, or word checking stops, until I force-close the app").
// Run by the mic suite. A fake microphone that is SILENT until the test "speaks" (window.__voice), the test-driven fake
// recogniser from speakmore.mjs, and audio contexts the test can make stuck (state 'suspended', resume() never settles,
// the level meter reads exactly 0: what iOS does to a context after an interruption). Without any reload:
//   A. the page goes hidden and comes back, with every audio context left stuck: the next recording still stops by
//      itself when the speaker pauses, and recognition hears the line;
//   B. the system ends the microphone track before anything was said: the microphone is fetched again and the recording
//      still stops by itself with the words heard;
//   C. the contexts get stuck while the page stays visible (a call, Siri): the same;
//   D. "Say it in Chinese": the page goes hidden while listening; listening ended (no dangling recogniser), and after
//      coming back one tap listens again and the word counts.
// Chrome cannot reproduce iOS itself; this proves the app's recovery logic end to end.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, check, env, errors, loadLessonJson, nap, newPage, wait } from './harness.mjs'
import { injectSteps, installSpeech } from './speakmore.mjs'

const HAN = /[㐀-鿿]/

/** Runs before the page's scripts, after installSpeech: replaces its microphone with a silent one the test controls. */
function instrument() {
  const Native = window.AudioContext
  const mics = []
  const r = (window.__res = { gum: 0, contexts: [] })
  class Ctx extends Native {
    constructor(...a) { super(...a); this.__stuck = false; r.contexts.push(this) }
    get state() { return this.__stuck && super.state !== 'closed' ? 'suspended' : super.state }
    resume() { return this.__stuck ? new Promise(() => {}) : super.resume() }
    createAnalyser() {
      const a = super.createAnalyser()
      const read = a.getFloatTimeDomainData.bind(a)
      a.getFloatTimeDomainData = (arr) => (this.__stuck ? arr.fill(0) : read(arr))
      return a
    }
  }
  window.AudioContext = Ctx
  navigator.mediaDevices.getUserMedia = async () => {
    r.gum++
    const ac = new Native()
    await ac.resume().catch(() => {})
    const osc = ac.createOscillator()
    osc.frequency.value = 180
    const gain = ac.createGain()
    gain.gain.value = 0
    const dest = ac.createMediaStreamDestination()
    osc.connect(gain); gain.connect(dest); osc.start()
    mics.push({ ac, gain, stream: dest.stream })
    return dest.stream
  }
  /** The learner speaks (true) or stops (false). */
  window.__voice = (on) => { for (const m of mics) m.gain.gain.setValueAtTime(on ? 0.3 : 0, m.ac.currentTime) }
  /** The system ends the newest microphone track (another app took the microphone). */
  window.__endTrack = () => {
    const t = mics.at(-1)?.stream.getAudioTracks()[0]
    if (!t) return false
    t.stop()
    t.dispatchEvent(new Event('ended'))
    return true
  }
  /** Every audio context made so far gets stuck, like iOS leaves them after an interruption. */
  window.__stickAll = () => { for (const c of r.contexts) c.__stuck = true }
  const setVisibility = (v) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  window.__hide = () => setVisibility('hidden')
  window.__show = () => setVisibility('visible')
}

const say = (page, alts, final = true) => page.evaluate((a, f) => window.__say(a, f), Array.isArray(alts) ? alts : [alts], final)

/**
 * One recording on the speak-line that must end BY ITSELF: speak ~1.6 s (recogniser hears `line` as it goes, never a
 * final result), then pause; the voice detector stops it. Returns the review: characters heard and how it got there.
 */
async function recordHandsFree(page, line, { start, during } = {}) {
  await start()
  await page.waitForSelector('.sl-recording', { timeout: 8000 })
  if (during) await during()
  await wait(250)
  await page.evaluate(() => window.__voice(true))
  await wait(400)
  await say(page, [line], false)
  await wait(1200)
  await page.evaluate(() => window.__voice(false))
  // Never touches Stop: only the voice detector can end it (1 s of quiet), plus slack for a rebuilt meter.
  const reached = await page.waitForSelector('.sl-review', { timeout: 9000 }).then(() => true, () => false)
  return page.evaluate((reached) => ({
    reached,
    // The judged line's marked characters stand in for the question's (in the stimulus, owner 2026-12), not in .sl-review.
    heard: document.querySelectorAll('.sl .sp-ch.sp-heard').length,
    recording: !!document.querySelector('.sl-recording'),
    noSpeech: document.querySelector('.sl-status')?.textContent ?? '',
    gum: window.__res.gum,
    contexts: window.__res.contexts.length,
  }), reached)
}

export async function micResume() {
  const T = env.target
  console.log(`\n== mic after an app switch: hidden/visible, a lost track, stuck audio contexts, no reload (${T.id}) ==`)
  const errorsBefore = errors.length
  const lesson = loadLessonJson(T.id)
  const line = lesson.dialogues.flatMap((d) => d.lines).find((l) => l.practice !== false && !/[0-9A-Za-z]/.test(l.hanzi)
    && [...l.hanzi].filter((c) => HAN.test(c)).length >= 4 && [...l.hanzi].filter((c) => HAN.test(c)).length <= 10)
  const words = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
    .filter((w) => w.book === T.book && w.lesson === T.lesson && !w.repeatOf)
    .map((w) => ({ wordId: w.id, hanzi: w.hanzi.split('/')[0].replace(/（.*?）|\(.*?\)/g, '').replace(/[？?！!，,。]/g, '').trim(), pinyin: w.pinyin.split('/')[0].trim(), english: w.english }))
    .filter((w, i, all) => /^[㐀-鿿]{1,4}$/.test(w.hanzi) && w.english.trim() && all.findIndex((x) => x.hanzi === w.hanzi) === i)
    .slice(0, 3)
  check('mic resume setup: a practice line and 3 lesson words', !!line && words.length === 3, JSON.stringify({ line: line?.id, words: words.length }))
  if (!line || words.length < 3) return
  const step = { type: 'speak-line', phase: 'speak', attempt: 0, id: 'speak-line:e2e-resume', lineId: line.id, hanzi: line.hanzi, pinyin: line.pinyin, english: line.english, ...(line.audio ? { audio: line.audio } : {}) }
  const round = { id: 'speak-words:e2e-resume', type: 'speak-words', phase: 'vocab', attempt: 0, words }
  const hanzi = [...line.hanzi].filter((c) => HAN.test(c)).join('')

  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'MICRESUME' })
  await installSpeech(page)
  await page.evaluateOnNewDocument(instrument)
  const tryAgain = () => page.evaluate(() => [...document.querySelectorAll('.sl-review button')].find((x) => /Try again/.test(x.textContent)).click())
  try {
    await injectSteps(page, T, [step, round])
    await page.waitForSelector('.sl-record', { timeout: 10000 })

    // ---- A. hidden, then visible again, every audio context stuck ----
    // A first recording, so the app has its analysis context (the one iOS would leave stuck).
    const warm = await recordHandsFree(page, hanzi, { start: () => page.$eval('.sl-record', (b) => b.click()) })
    check('mic resume: a normal recording stops by itself and hears the line', warm.reached && warm.heard >= 3, JSON.stringify(warm))
    await page.evaluate(() => { window.__hide() })
    await nap(page, 150, 400)
    await page.evaluate(() => { window.__stickAll(); window.__show() })
    await nap(page, 150, 400)
    const a = await recordHandsFree(page, hanzi, { start: tryAgain })
    check('A back from another app (contexts left stuck): the recording stops by itself, the words are heard, a fresh context was made',
      a.reached && a.heard >= 3 && a.contexts > warm.contexts, JSON.stringify(a))

    // ---- B. the system ends the microphone track before anything was said ----
    const b = await recordHandsFree(page, hanzi, {
      start: tryAgain,
      during: async () => { await wait(150); await page.evaluate(() => window.__endTrack()); await wait(300) },
    })
    check('B a microphone track ended by the system: fetched again once, the recording still stops by itself with the words heard',
      b.reached && b.heard >= 3 && b.gum === a.gum + 1, JSON.stringify(b))

    // ---- C. stuck while visible (no visibility change) ----
    await page.evaluate(() => window.__stickAll())
    const c = await recordHandsFree(page, hanzi, { start: tryAgain })
    check('C an audio context stuck while the app stays open: replaced, the recording stops by itself, the words are heard',
      c.reached && c.heard >= 3 && c.contexts > b.contexts, JSON.stringify(c))
    await page.screenshot({ path: resolve(ARTIFACTS, 'mic-resume-review.png') })

    // ---- D. Say it in Chinese: hidden while listening ----
    // One tap: Continue grades the line and moves straight on (no feedback sheet).
    await page.$eval('.sl-submit', (x) => x.click())
    await page.waitForSelector('.sw-mic', { timeout: 8000 })
    const listening = () => page.evaluate(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true')
    if (!(await listening())) await page.$eval('.sw-mic', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true', { timeout: 4000 })
    const startsBefore = await page.evaluate(() => window.__speechStarts)
    await page.evaluate(() => window.__hide())
    await nap(page, 150, 400)
    const hidden = await page.evaluate(() => ({ live: window.__recs.filter((x) => x.live).length, pressed: document.querySelector('.sw-mic')?.getAttribute('aria-pressed') }))
    check('D Say it in Chinese, page hidden while listening: the recogniser is ended (none left running) and the button shows it',
      hidden.live === 0 && hidden.pressed === 'false', JSON.stringify(hidden))
    await page.evaluate(() => window.__show())
    await nap(page, 150, 400)
    await page.$eval('.sw-mic', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'asking' && document.querySelector('.sw')?.dataset.hearing === 'true', { timeout: 9000 })
    const startsAfter = await page.evaluate(() => window.__speechStarts)
    await say(page, words[0].hanzi)
    const right = await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 4000 }).then(() => true, () => false)
    check('D back in the app: one tap listens again with a new recogniser and the word counts as right',
      right && startsAfter === startsBefore + 1, JSON.stringify({ right, startsBefore, startsAfter }))
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'mic-resume-FAIL.png') }).catch(() => {})
    check('mic resume: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()
  await ctx.close()
  const mine = errors.slice(errorsBefore)
  check('mic resume: no console errors or page errors', mine.length === 0, mine.slice(0, 3).join(' | '))
}
