// Microphone / audio resource lifecycles. Ten consecutive record attempts in (1) the guided speak-line
// step and (2) the Speaking exercise, on a Chrome with fake audio capture devices
// (--use-fake-device-for-media-stream --use-fake-ui-for-media-stream), with AudioContext, MediaStream
// tracks, MediaRecorder, getUserMedia and a stub navigator.audioSession instrumented from the first line of the page.
// Asserts: live AudioContexts <= 2, live audio tracks <= 1 after every attempt (0 after the idle release / leaving
// the screen / pagehide), getUserMedia <= 2 calls over the ten attempts, the audio session goes
// play-and-record only while recording and back to ambient, and no console errors.
//
// This proves the resource handling in Chrome. It cannot prove anything about iOS Safari itself.
import puppeteer from 'puppeteer'
import { ARTIFACTS, check, clickText, env, errors, exists, guidedUp, nap, newPage, openLessonPage, playRun, seedReturning, wait } from './harness.mjs'
import { micPlace, srText } from './speakmore.mjs'

const ATTEMPTS = 10

/** Runs before the page's own scripts. */
function instrument() {
  const m = (window.__mic = { contexts: [], gum: 0, streams: [], recorders: [], session: [], sessionType: 'auto', audioNew: 0, trackAudio: false, failWith: null })
  const NativeCtx = window.AudioContext
  window.AudioContext = class extends NativeCtx {
    constructor(...a) { super(...a); m.contexts.push(this) }
  }
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (m.failWith) { throw Object.assign(new Error('forced'), { name: m.failWith }) }
    m.gum++; const s = await gum(c); m.streams.push(s); return s
  }
  // Count Audio elements constructed while the 'You' playback is being exercised.
  const NativeAudio = window.Audio
  window.Audio = class extends NativeAudio {
    constructor(...a) { super(...a); if (m.trackAudio) m.audioNew++ }
  }
  const NativeRec = window.MediaRecorder
  window.MediaRecorder = class extends NativeRec {
    constructor(...a) { super(...a); m.recorders.push(this) }
  }
  // Safari 16.4+ has navigator.audioSession; Chrome does not, so stub it and log every assignment.
  Object.defineProperty(navigator, 'audioSession', {
    configurable: true,
    value: { get type() { return m.sessionType }, set type(v) { m.sessionType = v; m.session.push(v) } },
  })
  // Voice word-check off: tones only, so the headless run needs no speech service.
  try { localStorage.setItem('tctrainer.settings', JSON.stringify({ voiceWordCheck: false })) } catch { /* ignore */ }
}

const snapshot = (page) => page.evaluate(() => {
  const m = window.__mic
  const tracks = m.streams.flatMap((s) => s.getAudioTracks())
  const live = tracks.filter((t) => t.readyState === 'live')
  return {
    liveContexts: m.contexts.filter((c) => c.state !== 'closed').length,
    createdContexts: m.contexts.length,
    liveTracks: live.length,
    enabledTracks: live.filter((t) => t.enabled).length,
    gum: m.gum,
    recorders: m.recorders.length,
    recording: m.recorders.filter((r) => r.state !== 'inactive').length,
    session: [...m.session],
  }
})

/** One play-and-record per attempt, each immediately followed by ambient (the type is restored), ending on ambient. Earlier playback may add leading ambient entries. */
const sessionRestored = (seq, n) => {
  const rec = seq.map((v, i) => (v === 'play-and-record' ? i : -1)).filter((i) => i >= 0)
  return rec.length === n && rec.every((i) => seq[i + 1] === 'ambient') && seq.at(-1) === 'ambient' && seq.every((v) => v === 'ambient' || v === 'play-and-record')
}

async function runAttempts(page, { record, stop, review, again, tag, place }) {
  const history = []
  /** The microphone's box (relative to the question) and any visible text above it: idle, recording, recording again after a result. */
  const places = []
  for (let i = 0; i < ATTEMPTS; i++) {
    if (i === 0) {
      // The shared microphone button (components/MicButton.tsx): "Record", then "Stop recording" with level bars.
      const idle = await page.$eval(record, (b) => ({ label: b.getAttribute('aria-label'), shared: b.classList.contains('mic-btn'), h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
      check(`${tag}: the shared microphone button, labelled "Record", at least 44 px`, idle.shared && idle.label === 'Record' && idle.h >= 44 && idle.w >= 44, JSON.stringify(idle))
      places.push({ state: 'idle', ...(await micPlace(page, record, place.container, place.above)) })
      await page.$eval(record, (b) => b.click())
    } else await again()
    await page.waitForSelector(stop, { timeout: 8000 })
    if (i === 0) {
      const on = await page.$eval(stop, (b) => ({ label: b.getAttribute('aria-label'), shared: b.classList.contains('mic-btn'), bars: b.querySelectorAll('.mic-bars i').length, live: b.querySelector('.mic-bars')?.dataset.live }))
      check(`${tag}: while recording the same button says "Stop recording" and shows level bars driven by the input level`, on.shared && on.label === 'Stop recording' && on.bars === 5 && on.live === 'level', JSON.stringify(on))
      const sr = await srText(page, place.sr)
      check(`${tag}: "Listening…" is said to screen readers only (a polite .sr-only live region), not shown above the microphone`, !!sr?.srOnly && sr.live === 'polite' && /^Listening/.test(sr.text), JSON.stringify(sr))
    }
    if (i < 2) places.push({ state: i === 0 ? 'recording' : 'recording again after a result', ...(await micPlace(page, stop, place.container, place.above)) })
    if (i === 1) {
      const same = (a, b) => !!a && !!b && a.rel.every((v, k) => Math.abs(v - b.rel[k]) <= 0.5)
      const bad = places.filter((p) => !same(places[0], p) || p.between.length > 0)
      check(`${tag}: the microphone keeps its place and size idle, recording and recording again after a result; no visible text between the word and it`,
        places.length === 3 && bad.length === 0, JSON.stringify({ first: places[0], bad }))
    }
    await nap(page, 450, 900)
    await page.$eval(stop, (b) => b.click())
    await page.waitForSelector(review, { timeout: 15000 })
    await nap(page, 150, 500)
    history.push(await snapshot(page))
  }
  const last = history.at(-1)
  check(`${tag}: ${ATTEMPTS} attempts completed`, history.length === ATTEMPTS, `recorders=${last.recorders}`)
  check(`${tag}: live AudioContexts <= 2 after every attempt`, history.every((h) => h.liveContexts <= 2), JSON.stringify(history.map((h) => h.liveContexts)))
  check(`${tag}: AudioContexts created <= 3 over ${ATTEMPTS} attempts (none per recording)`, last.createdContexts <= 3, `created=${last.createdContexts}`)
  check(`${tag}: live audio tracks <= 1 after every attempt`, history.every((h) => h.liveTracks <= 1), JSON.stringify(history.map((h) => h.liveTracks)))
  check(`${tag}: the idle microphone is muted between attempts`, history.every((h) => h.enabledTracks === 0), JSON.stringify(history.map((h) => h.enabledTracks)))
  check(`${tag}: getUserMedia called <= 2 times over ${ATTEMPTS} attempts`, last.gum <= 2, `gum=${last.gum}`)
  check(`${tag}: a MediaRecorder per attempt, none left recording`, last.recorders === ATTEMPTS && last.recording === 0, `recorders=${last.recorders} recording=${last.recording}`)
  check(`${tag}: audio session is play-and-record only while recording, then back to ambient`, sessionRestored(last.session, ATTEMPTS), last.session.join(','))
  return history
}

export async function mic() {
  console.log('\n== mic: ten consecutive recordings, fake capture device ==')
  const errorsBefore = errors.length
  const browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    // ---- 1. guided speak-line step -------------------------------------------------------------
    const ctx1 = await browser.createBrowserContext()
    let page = await newPage(ctx1, { tag: 'MIC1' })
    await page.evaluateOnNewDocument(instrument)
    await openLessonPage(page, env.target.book, env.target.lesson)
    await page.click('.guided-card .primary')
    await guidedUp(page)
    let result = null
    try {
      await playRun(page, {
        prefix: 'mic1', overflow: false, dialogueDone: false, decide: () => 'correct',
        onSpeak: async (p) => {
          await p.waitForSelector('.sl-record', { timeout: 10000 })
          const history = await runAttempts(p, {
            tag: 'guided speak-line',
            record: '.sl-record',
            stop: '.sl-recording .mic-btn',
            review: '.sl-review',
            place: { container: '.sl', above: '.sl-listen', sr: '.sl-status' },
            again: () => p.evaluate(() => [...document.querySelectorAll('.sl-review button')].find((x) => x.textContent.includes('Try again')).click()),
          })
          // Tones only (word check is off in this run): the score shows the tones part alone, announced in full.
          const sc = await p.evaluate(() => ({
            head: document.querySelector('.sl-review .sp-message')?.textContent ?? '', parts: document.querySelector('.sl-review .sp-parts')?.textContent ?? '',
            live: document.querySelector('.sl-review .sp-score[role=status] .sp-sr')?.textContent ?? '', submit: document.querySelector('.sl-submit')?.textContent.trim() ?? '',
            perfect: !!document.querySelector('.sl-review .ls-perfect'),
            selfReport: !!document.querySelector('.sl-self'),
            sw: document.documentElement.scrollWidth, iw: innerWidth,
          }))
          // Chrome's fake capture device is a beep, not a voice, so the tone check often finds no clear voice. Then nothing is measured:
          // no score is shown and the learner is asked how it went (the old behaviour). With a measurable recording the score shows.
          // A perfect score shows the "Perfect!" badge in place of the "Score N · band" line (owner, 2026-12: no duplicate).
          if (sc.head || sc.perfect) {
            check('guided speak-line (tones only): score "Score N · band" (or the Perfect! badge) with "Tones N" and no "Words"', (sc.perfect ? !sc.head : /^Score \d{1,3} · (Pass|Almost there|Keep practising)$/.test(sc.head)) && /^Tones \d{1,3}$/.test(sc.parts) && /^Score \d{1,3} out of 100\. .*Tones \d/.test(sc.live) && !/Words/.test(sc.live), JSON.stringify(sc))
            check('guided speak-line (tones only): one "Continue" that grades and moves on (no Done step), no overflow', sc.submit === 'Continue' && sc.sw <= sc.iw + 1, JSON.stringify(sc))
          } else {
            check('guided speak-line (nothing measurable): no score is shown, the self-report fallback is offered, no overflow', sc.selfReport && !sc.submit && sc.sw <= sc.iw + 1, JSON.stringify(sc))
          }
          // Leave the screen: the stream is released shortly after (a following speaking step would reuse it).
          // (A judged recording has no Skip next to its one Continue: that leaves the screen too.)
          await p.$eval('.sl-skip, .gl-footer .sl-submit', (b) => b.click())
          // the app releases the stream after an idle spell (about 7 s): deep waits it out, fast stops as soon as it is released
          if (p.__fast) await p.waitForFunction(() => window.__mic.streams.flatMap((s) => s.getAudioTracks()).every((t) => t.readyState !== 'live'), { timeout: 12000, polling: 200 }).catch(() => {})
          else await wait(7500)
          const afterLeave = await snapshot(p)
          result = { history, afterLeave }
          throw new Error('SPEAK_DONE')
        },
      })
    } catch (e) { if (!/SPEAK_DONE/.test(String(e))) throw e }
    check('guided speak-line: leaving the screen releases the microphone (0 live tracks)', result?.afterLeave.liveTracks === 0, JSON.stringify(result?.afterLeave))
    check('guided speak-line: audio session stays ambient after leaving', result?.afterLeave.session.at(-1) === 'ambient')

    // The page going away closes the contexts and releases the microphone.
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await nap(page, 100, 300)
    const afterHide = await snapshot(page)
    check('pagehide closes every AudioContext and leaves no live track', afterHide.liveContexts === 0 && afterHide.liveTracks === 0, JSON.stringify(afterHide))
    await page.close()

    // ---- 2. Speaking exercise ---------------------------------------------------------------------
    const ctx2 = await browser.createBrowserContext()
    page = await newPage(ctx2, { tag: 'MIC2' })
    await page.evaluateOnNewDocument(instrument)
    await page.goto(env.base + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
    await page.waitForSelector('.home[data-ready]')
    await seedReturning(page) // a first-time user does not see the skill drills yet
    await page.waitForSelector('.exercise-list')
    await nap(page, 200, 800)
    await page.evaluate(() => [...document.querySelectorAll('button.exercise')].find((b) => b.textContent.includes('Speaking')).click())
    await page.waitForSelector('.speak-mic[aria-label="Record"]', { timeout: 15000 })
    await runAttempts(page, {
      tag: 'Speaking exercise',
      record: '.speak-mic[aria-label="Record"]',
      stop: '.speak-mic.mic-on',
      review: '.compare',
      place: { container: '.review .card', above: '.card-front', sr: '.speak-status' },
      again: () => page.evaluate(() => [...document.querySelectorAll('.compare button')].find((x) => x.textContent.includes('Try again')).click()),
    })
    // The Speaking exercise shows the same score (tones only here), and the Next button says Keep going below a pass.
    const sx = await page.evaluate(() => ({
      head: document.querySelector('.card .sp-message')?.textContent ?? '', parts: document.querySelector('.card .sp-parts')?.textContent ?? '',
      live: document.querySelector('.card .sp-score[role=status] .sp-sr')?.textContent ?? '', next: document.querySelector('.next-area .show')?.textContent.trim() ?? '',
      perfect: !!document.querySelector('.card .ls-perfect'),
      yesNo: !!document.querySelector('.answer-yes'),
    }))
    await page.screenshot({ path: `${ARTIFACTS}/mic-speaking-result.png` })
    if (sx.head || sx.perfect) {
      check('Speaking exercise (tones only): score "Score N · band" (or the Perfect! badge) with "Tones N" and a spoken version', (sx.perfect ? !sx.head : /^Score \d{1,3} · (Pass|Almost there|Keep practising)$/.test(sx.head)) && /^Tones \d{1,3}$/.test(sx.parts) && /^Score \d{1,3} out of 100\./.test(sx.live), JSON.stringify(sx))
      check('Speaking exercise: one "Next →" whatever the score (partial credit included)', sx.next === 'Next →', JSON.stringify(sx))
    } else {
      // The fake beep is not a voice: nothing measurable, so no score and the "Did you say it right?" fallback stays.
      check('Speaking exercise (nothing measurable): no score is shown and the yes/no self-report is offered', sx.yesNo && !sx.next, JSON.stringify(sx))
    }
    // 'You' playback: ten presses create at most one Audio element.
    await page.evaluate(() => { window.__mic.trackAudio = true })
    for (let i = 0; i < ATTEMPTS; i++) {
      await page.evaluate(() => [...document.querySelectorAll('.compare button')].find((x) => x.textContent.includes('You')).click())
      await nap(page, 40, 120)
    }
    const audioNew = await page.evaluate(() => { window.__mic.trackAudio = false; return window.__mic.audioNew })
    check(`Speaking exercise: ${ATTEMPTS} 'You' playbacks create at most one Audio element`, audioNew <= 1, `created=${audioNew}`)

    // Word check is off in this run: say so, unless the browser has no recogniser at all.
    const hasRecogniser = await page.evaluate(() => 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window)
    const body = await page.evaluate(() => document.body.innerText)
    check('Speaking exercise: off-state text matches the browser',
      hasRecogniser ? body.includes('Word checking is off') && !body.includes("Words can't be checked in this browser") : body.includes("Words can't be checked in this browser"),
      `recogniser=${hasRecogniser}`)

    // Two forced failures (permission denied) in a row: the denied message, then the Reset button; Reset recovers.
    await page.evaluate(() => { window.dispatchEvent(new Event('pagehide')); window.__mic.failWith = 'NotAllowedError' })
    await nap(page, 60, 200)
    const clickText2 = (t) => page.evaluate((t) => [...document.querySelectorAll('button')].find((x) => x.textContent.includes(t)).click(), t)
    await clickText2('Try again')
    await page.waitForSelector('.speak-mic[aria-label="Record"]', { timeout: 8000 })
    check('Speaking exercise: a failed attempt returns to Record (not stuck)', true)
    const denied = await page.evaluate(() => document.body.innerText)
    check('Speaking exercise: the denied-microphone message points to Settings', denied.includes('Settings'), denied.slice(0, 120))
    check('Speaking exercise: no Reset button after one failure', !(await exists(page, 'button.reset-mic')))
    await page.$eval('.speak-mic[aria-label="Record"]', (b) => b.click())
    await page.waitForSelector('button.reset-mic', { timeout: 8000 })
    check('Speaking exercise: the Reset microphone button appears after two failures', true)
    await page.evaluate(() => { window.__mic.failWith = null })
    await page.$eval('button.reset-mic', (b) => b.click())
    await page.waitForSelector('.speak-mic.mic-on', { timeout: 8000 })
    await nap(page, 450, 900)
    await page.$eval('.speak-mic.mic-on', (b) => b.click())
    await page.waitForSelector('.compare', { timeout: 15000 })
    check('Speaking exercise: Reset microphone recovers and a recording completes', !(await exists(page, 'button.reset-mic')))

    // Hidden page: the microphone is released at once.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await nap(page, 100, 300)
    const hidden = await snapshot(page)
    check('Speaking exercise: a hidden page releases the microphone', hidden.liveTracks === 0, JSON.stringify(hidden))
    check('Speaking exercise: the setting-off word check shows no recogniser errors', !(await exists(page, '.sp-line')))
    await page.close()
  } finally {
    await browser.close().catch(() => {})
  }
  const mine = errors.slice(errorsBefore)
  check('mic: no console errors or page errors', mine.length === 0, mine.slice(0, 3).join(' | '))
  // The newer speaking questions (live words, Repeat after me, Say it in Chinese) with a test-driven recogniser.
  await (await import('./speakmore.mjs')).speakMore()
  // After an app switch: hidden/visible, a lost track, stuck audio contexts, without a reload.
  await (await import('./micresume.mjs')).micResume()
}
