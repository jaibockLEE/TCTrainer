// The newer speaking questions (owner, 2026-12, after Duolingo), run by the mic suite with a fake microphone and a
// CONTROLLABLE fake speech recogniser (window.__say(alternatives, final) hands the page one interim or final result):
//   A. live words on a classic speak-line: the characters heard so far light up while recording (never "missed" before the end);
//   B. "Repeat after me": the line hidden as word blanks that fill in live, the review/sheet reveal it ("Great job saying:"),
//      and "Show text (no XP)" makes that answer earn no XP;
//   D. "Repeat after me" for a WORD: the word hidden as one blank per character that fills in (green) while speaking; the
//      review reveals hanzi + pinyin + English; a right attempt plays nothing after it;
//   E. "Read this sentence aloud": hanzi only (no pinyin, no English, nothing plays by itself), a free "Show pinyin", a ▶;
//      a wrong attempt plays the line after it, the review shows the English; showing the pinyin costs no XP;
//   C. "Say it in Chinese": a stack of five cards (two peeking behind, shrinking): right; close, skip and wrong each TURN
//      OVER amber to the Chinese + pinyin, then go to the back ("We'll come back to this one"); right; then the three come
//      back: right (2nd try), skip (missed), wrong (missed); the summary, one recognition session for the whole round, no
//      heart lost; the word played after EVERY attempt that is not right (first misses, skips and comebacks included) and
//      NOT after a right one; the card a fixed box in every state (idle, listening, flipped right / amber / missed,
//      comeback) at 390 and at 320; then a perfect round of three.
//   The shared microphone button (components/MicButton.tsx) on the speak-lines, "Record" / "Stop recording"; the characters
//   heard so far are GREEN (the app's "right" colour) in every speaking view; a right recording plays nothing after it.
//   Practice -> Speaking: the round, "Repeat after me" for a word and "Read this sentence aloud" are each reachable
//   (window.__TCT_SPEAK_MODE__ picks the kind; the mix itself is unit-tested in app/src/lib/speech/speakMix.test.ts).
// Plus the Chinese interface (prompts), 320 px without horizontal overflow, and screenshots at 390 dark into e2e/artifacts.
// The steps are put in front of a real saved run of the target lesson (the resume path), so no long lesson is played.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, check, env, errors, exists, guidedUp, loadLessonJson, nap, newPage, openLessonPage, openSettings, overflow, putStore, readStore, seedReturning, setScheme, studyTab, wait } from './harness.mjs'
import { recordTimeline } from './answeraudio.mjs'

const HAN = /[㐀-鿿]/

/** Fake microphone (a tone that "speaks" ~1.3 s every 4 s, so the app's voice detection ends a recording) and a recogniser driven by the test. */
export function installSpeech(page, settings = {}, { pitch = false } = {}) {
  return page.evaluateOnNewDocument((settings, pitch) => {
    try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), voiceWordCheck: true, ...settings })) } catch { /* ignore */ }
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext()
      await ac.resume().catch(() => {})
      const osc = ac.createOscillator(); osc.frequency.value = 180
      const gain = ac.createGain(); const dest = ac.createMediaStreamDestination()
      osc.connect(gain); gain.connect(dest); osc.start()
      const t = ac.currentTime
      gain.gain.setValueAtTime(0, t)
      for (let k = 0; k < 75; k++) {
        const at = t + 0.3 + k * 4
        // 'blip': a voice far too short for the line's syllables (0.2 s), so the pitch analysis runs but cannot measure
        // most of their tones (grey "·" chips: the characters heard are amber, owner 2026-12).
        if (pitch === 'blip') { gain.gain.setValueAtTime(0.3, at); gain.gain.setValueAtTime(0, at + 0.2); continue }
        if (!pitch) { gain.gain.setValueAtTime(0.3, at); gain.gain.setValueAtTime(0, at + 1.3); continue }
        // `pitch`: a "voice" of short syllables with a moving pitch (high level, rising, falling, high level, ...), so the
        // tone check judges some syllables right and some not (tone tips on characters the recogniser heard).
        const shapes = [[230, 230], [150, 260], [270, 140], [230, 230], [150, 260], [270, 140], [230, 230], [150, 260], [270, 140], [230, 230]]
        shapes.forEach(([f0, f1], j) => {
          const s = at + j * 0.24
          gain.gain.setValueAtTime(0.3, s); osc.frequency.setValueAtTime(f0, s); osc.frequency.linearRampToValueAtTime(f1, s + 0.2)
          gain.gain.setValueAtTime(0, s + 0.2)
        })
      }
      return dest.stream
    }
    window.__speechStarts = 0
    window.__recs = []
    class FakeRecognition {
      constructor() { this.results = []; this.live = false; window.__recs.push(this) }
      start() { this.live = true; window.__speechStarts++ }
      stop() { this.live = false; setTimeout(() => this.onend?.(), 30) }
      abort() { this.live = false; this.onend?.() }
    }
    /** One result: an interim one replaces the previous interim one (as engines do), a final one is kept. */
    window.__say = (alts, final = true) => {
      const r = [...window.__recs].reverse().find((x) => x.live)
      if (!r) return false
      const res = Object.assign(alts.map((transcript) => ({ transcript, confidence: 0.9 })), { isFinal: final })
      const last = r.results[r.results.length - 1]
      if (last && !last.isFinal) r.results[r.results.length - 1] = res
      else r.results.push(res)
      r.onresult?.({ results: [...r.results] })
      return true
    }
    window.SpeechRecognition = window.webkitSpeechRecognition = FakeRecognition
  }, settings, pitch)
}

const WORDS = () => JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
const SOUNDS = () => JSON.parse(readFileSync(resolve(APP, 'src/data/charSounds.json'), 'utf8'))

/** The written form the app asks for (lib/vocab.ts writtenForm). */
function written(w) {
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => HAN.test(x)) ?? variants[0]
  return v.replace(/（.*?）|\(.*?\)/g, '').replace(/[？?！!，,。]/g, '').trim()
}

/** The word with one character swapped for a sound-alike (same sound, another tone), or null. */
function soundAlikeOf(hanzi, sounds) {
  const toned = (c) => (sounds[c] ?? '').split(' ').filter(Boolean)
  const plain = (r) => r.replace(/\d$/, '')
  const chars = [...hanzi]
  for (let k = chars.length - 1; k >= 0; k--) {
    const mine = toned(chars[k])
    if (!mine.length) continue
    const full = new Set(mine.filter((r) => !r.endsWith('5')))
    const base = new Set(mine.map(plain))
    const other = Object.keys(sounds).find((c) => c !== chars[k] && !hanzi.includes(c)
      && toned(c).some((r) => base.has(plain(r))) && !toned(c).some((r) => full.has(r) || mine.includes(r)))
    if (other) return chars.map((c, i) => (i === k ? other : c)).join('')
  }
  return null
}

/** Puts `steps` in front of the run in progress (a real saved run of the lesson), then resumes it. */
export async function injectSteps(page, T, steps, { zh = false } = {}) {
  if (zh) await openLessonZh(page, T)
  else await openLessonPage(page, T.book, T.lesson)
  await page.click('.guided-card .primary')
  await guidedUp(page)
  let row = null
  for (let i = 0; i < 8 && !row?.snapshot?.state; i++) {
    await page.evaluate(() => document.querySelector('.gl-continue:not([disabled])')?.click())
    await wait(400)
    row = await readStore(page, 'lessonRuns', T.id)
  }
  if (!row?.snapshot?.state) throw new Error('no saved run to put the steps into')
  const st = row.snapshot.state
  const rest = st.queue.slice(1)
  Object.assign(st, {
    phase: 'practice', status: 'asking', verdict: null, current: steps[0], queue: [...steps, ...rest],
    plan: [...steps, ...st.plan], total: st.total + steps.length, fixIntro: false, almostUsed: false,
  })
  await putStore(page, 'lessonRuns', { ...row, savedAt: Date.now() })
  if (zh) await openLessonZh(page, T)
  else await openLessonPage(page, T.book, T.lesson)
  await page.click('.guided-card .primary')
  await guidedUp(page)
  await page.waitForSelector('.gl-step', { timeout: 8000 })
}

async function openLessonZh(page, T) {
  await page.goto(env.base + '/', { waitUntil: 'load' })
  await page.waitForSelector('details.book', { timeout: 15000 })
  await studyTab(page, 'lessons')
  await page.evaluate((book, lesson) => {
    const num = (el, n) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(el?.textContent.trim() ?? '')
    const d = [...document.querySelectorAll('details.book')].find((x) => num(x.querySelector('.book-name'), book))
    d.open = true
    ;[...d.querySelectorAll('.lesson-open')].find((x) => num(x.querySelector('.lesson-name'), lesson))?.click()
  }, T.book, T.lesson)
  await page.waitForSelector('.guided-card .primary', { timeout: 8000 })
}

const say = (page, alts, final = true) => page.evaluate((a, f) => window.__say(a, f), Array.isArray(alts) ? alts : [alts], final)
/** The run's result for a step, once the saved run has it (it is written just after the answer). */
const lastResult = async (page, T, stepId) => {
  let r = null
  for (let i = 0; i < 30; i++) {
    r = (await readStore(page, 'lessonRuns', T.id))?.snapshot?.state?.results?.at(-1) ?? null
    if (r?.stepId === stepId) return r
    await wait(100)
  }
  return r
}
const darkShot = async (page, name) => {
  await setScheme(page, 'dark'); await nap(page, 80, 200)
  await page.screenshot({ path: resolve(ARTIFACTS, `${name}.png`) })
  await setScheme(page, 'light')
}
const noOverflow = async (page) => { const o = await overflow(page); return o.sw <= o.iw + 1 && o.wide.length === 0 ? null : o }

// ---- One tap, one screen (owner, 2026-12) ----
/** Praise and the online-service line no longer show under a speaking result (the privacy note is behind "?" and in Settings). */
const FLAVOUR = /Nicely said|Well done|That counts as a pass|online service|Great job saying|Nice! You said/
const flavour = (page) => page.evaluate((re) => (new RegExp(re).exec(document.body.innerText) ?? [])[0] ?? null, FLAVOUR.source)
/** The scroll area (practice card / lesson body) and the page do not scroll, and the primary button is fully on screen. */
const oneScreen = (page, area, button) => page.evaluate((area, button) => {
  const a = document.querySelector(area)
  const b = document.querySelector(button)
  const se = document.scrollingElement
  const r = b?.getBoundingClientRect()
  return { area: a ? [a.scrollHeight, a.clientHeight] : null, page: [se.scrollHeight, se.clientHeight], button: r ? [Math.round(r.top), Math.round(r.bottom)] : null, vh: innerHeight, fit: a?.dataset.fit ?? '' }
}, area, button)
const fitsOk = (o) => !!o.area && o.area[0] <= o.area[1] + 1 && o.page[0] <= o.page[1] + 1 && !!o.button && o.button[0] >= 0 && o.button[1] <= o.vh + 1
/** At 390x750 and 375x667 (an iPhone home-screen app without browser bars): nothing scrolls, the primary button in view. */
async function fitsBoth(page, tag, area, button, shot) {
  const vp = page.viewport()
  const res = []
  for (const [width, height] of [[390, 750], [375, 667]]) {
    await page.setViewport({ ...vp, width, height })
    await wait(300)
    res.push({ width, height, ...(await oneScreen(page, area, button)) })
    if (shot && width === 390) await darkShot(page, shot)
  }
  await page.setViewport(vp)
  await wait(200)
  check(`${tag}: one screen at 390x750 and 375x667 (no scrolling, the primary button in view)`, res.every(fitsOk), JSON.stringify(res))
}
/**
 * The result's rows (owner, 2026-12): the verdict (Perfect! badge or "Score N · band") alone and centred, above the
 * "Words · Tones (?)" row; the sound buttons on their own centred row, above ▶ You / ↺ Try again. `scope` holds the
 * result, `sounds` / `controls` the two button rows.
 */
async function resultRows(page, tag, scope, sounds, controls) {
  const r = await page.evaluate((scope, sounds, controls) => {
    const root = document.querySelector(scope)
    const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, cx: b.left + b.width / 2 } }
    const union = (els) => {
      const bs = els.map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0)
      if (!bs.length) return null
      const left = Math.min(...bs.map((b) => b.left)), right = Math.max(...bs.map((b) => b.right))
      return { top: Math.min(...bs.map((b) => b.top)), bottom: Math.max(...bs.map((b) => b.bottom)), cx: (left + right) / 2 }
    }
    const result = box(root?.querySelector('.sp-result'))
    const head = union([...(root?.querySelectorAll('.sp-head > :not(.sp-sr)') ?? [])])
    // The visible text of the second row (the "?" keeps a 44 px tap target that overlaps the gap above it on purpose).
    const parts = union([...(root?.querySelectorAll('.sp-row .sp-parts, .sp-row .sp-info > span') ?? [])])
    const soundRow = root?.querySelector(sounds)
    const controlRow = root?.querySelector(controls)
    const soundBtns = [...(soundRow?.querySelectorAll('button') ?? [])]
    const controlBtns = [...(controlRow?.querySelectorAll('button') ?? [])]
    const row = box(soundRow)
    return {
      result, head, parts, sounds: union(soundBtns), soundRow: row, controls: union(controlBtns),
      soundLabels: soundBtns.map((b) => b.getAttribute('aria-label') || b.textContent.trim()), controlLabels: controlBtns.map((b) => b.textContent.trim()),
      headText: root?.querySelector('.sp-head')?.textContent ?? '', partsText: root?.querySelector('.sp-row .sp-parts')?.textContent ?? '',
    }
  }, scope, sounds, controls)
  const near = (a, b) => Math.abs(a - b) <= 3
  check(`${tag}: the verdict alone on its own centred row, above "Words · Tones (?)"`,
    !!r.result && !!r.head && !!r.parts && r.head.bottom <= r.parts.top + 1 && near(r.head.cx, r.result.cx) && !/Words|Tones/.test(r.headText) && /Tones \d/.test(r.partsText),
    JSON.stringify(r))
  check(`${tag}: the sound buttons on their own centred row, above ▶ You / ↺ Try again`,
    !!r.sounds && !!r.controls && r.sounds.bottom <= r.controls.top + 1 && near(r.sounds.cx, r.soundRow.cx)
    && !r.soundLabels.some((l) => /You|Try again/.test(l)) && r.controlLabels.some((l) => /You/.test(l)) && r.controlLabels.some((l) => /Try again/.test(l)),
    JSON.stringify(r))
}
/** The privacy note is one tap away behind the result's "?" (and hidden until then). */
async function privacyBehindInfo(page, tag) {
  const before = await page.evaluate(() => ({ info: !!document.querySelector('.sp-info'), expanded: document.querySelector('.sp-info')?.getAttribute('aria-expanded') ?? '', note: !!document.querySelector('.sp-privacy') }))
  await page.$eval('.sp-info', (b) => b.click()).catch(() => {})
  const after = await page.evaluate(() => ({ expanded: document.querySelector('.sp-info')?.getAttribute('aria-expanded') ?? '', note: document.querySelector('.sp-privacy')?.textContent ?? '', label: document.querySelector('.sp-info')?.getAttribute('aria-label') ?? '' }))
  await page.$eval('.sp-info', (b) => b.click()).catch(() => {})
  check(`${tag}: "?" (a labelled button) shows the online-service note, hidden until asked`, before.info && before.expanded === 'false' && !before.note && after.expanded === 'true' && /online service/.test(after.note) && after.label.length > 0, JSON.stringify({ before, after }))
}
/** A lesson speak-line: one "Continue" under the step grades it and shows the next question at once (no sheet, no Done). */
async function oneTapLesson(page, T, stepId, nextSel, tag) {
  const btn = await page.evaluate(() => ({
    label: document.querySelector('.gl-footer .sl-submit')?.textContent.trim() ?? '', inCard: !!document.querySelector('.sl-review .sl-submit'),
    done: [...document.querySelectorAll('button')].some((x) => x.textContent.trim() === 'Done'),
  }))
  check(`${tag}: one primary "Continue" under the step, no "Done"`, btn.label === 'Continue' && !btn.inCard && !btn.done, JSON.stringify(btn))
  await page.$eval('.gl-footer .sl-submit', (b) => b.click())
  const sheet = await page.waitForSelector('.gl-sheet', { timeout: 1200 }).then(() => true, () => false)
  await page.waitForSelector(nextSel, { timeout: 8000 })
  const res = await lastResult(page, T, stepId)
  check(`${tag}: one tap grades the answer and shows the next question (no feedback sheet)`, !sheet && res?.stepId === stepId, JSON.stringify({ sheet, res }))
  return res
}
/** Practice: the review's only primary button is "Next →" (no Done); one press moves to another question. */
async function oneTapPractice(page, tag, currentSel) {
  const btn = await page.evaluate(() => ({
    next: [...document.querySelectorAll('.next-area button.primary')].map((b) => b.textContent.trim()),
    done: [...document.querySelectorAll('button')].some((x) => x.textContent.trim() === 'Done'),
    left: document.querySelector('.review-head .count')?.textContent ?? '', key: document.querySelector('.card-tags')?.dataset.word ?? '',
  }))
  check(`${tag}: a single "Next →", no "Done"`, btn.next.length === 1 && btn.next[0] === 'Next →' && !btn.done, JSON.stringify(btn))
  await page.$eval('.next-area button.primary', (b) => b.click())
  const moved = await page.waitForFunction((sel, key, left) => {
    const cur = document.querySelector(sel)
    return !cur || (document.querySelector('.card-tags')?.dataset.word ?? '') !== key || (document.querySelector('.review-head .count')?.textContent ?? '') !== left || !!document.querySelector('.review-done')
  }, { timeout: 6000 }, currentSel, btn.key, btn.left).then(() => true, () => false)
  const after = await page.evaluate(() => ({ review: !!document.querySelector('.sl-review, .compare'), next: document.querySelectorAll('.next-area button.primary').length }))
  check(`${tag}: one press of Next moves on to the next question`, moved && !after.review, JSON.stringify(after))
}

/** Records, says `interim` then `final`, and waits for the review. Returns what showed while recording. */
async function speakLine(page, interim, final) {
  await page.waitForSelector('.sl-record', { timeout: 10000 })
  const idle = await page.$eval('.sl-record', (b) => ({ shared: b.classList.contains('mic-btn'), label: b.getAttribute('aria-label'), h: b.getBoundingClientRect().height }))
  const placeIdle = await micPlace(page, '.sl-record', '.sl', '.sl-listen')
  await page.$eval('.sl-record', (b) => b.click())
  await page.waitForSelector('.sl-recording', { timeout: 8000 })
  await nap(page, 100, 200)
  const on = await page.$eval('.sl-recording .mic-btn', (b) => ({ label: b.getAttribute('aria-label'), bars: b.querySelectorAll('.mic-bars i').length }))
  const placeOn = await micPlace(page, '.sl-record', '.sl', '.sl-listen')
  const srOn = await srText(page, '.sl-status')
  await say(page, [interim], false)
  await page.waitForFunction(() => document.querySelectorAll('.st-stimulus .ls-lit').length > 0, { timeout: 4000 }).catch(() => {})
  const placeHeard = await micPlace(page, '.sl-record', '.sl', '.sl-listen')
  const live = await page.evaluate(() => ({
    recording: !!document.querySelector('.sl-recording'),
    lit: document.querySelectorAll('.st-stimulus .ls-lit').length,
    missed: document.querySelectorAll('.sp-missed').length,
    full: Number(document.querySelector('.ls-hidden')?.dataset.full ?? -1),
    blanks: Number(document.querySelector('.ls-hidden')?.dataset.blanks ?? -1),
    wave: !!document.querySelector('.sl-recording .mic-btn.mic-on .mic-bars'),
    status: document.querySelector('.sp-sr[role=status]')?.textContent ?? '',
  }))
  await wait(200) // the colour change is a short transition
  const colour = await litColour(page, '.st-stimulus .ls-lit')
  return {
    live, colour, button: { idle, on }, place: { idle: placeIdle, on: placeOn, heard: placeHeard, sr: srOn },
    /**
     * Says the final words, waits for the review, and returns the audio played after the attempt (or null). `expectNone`
     * (a right attempt): waits a while and returns the first speech heard anyway (null = silent, as it should be).
     */
    finish: async (expectNone = false) => {
      const from = await page.evaluate(() => window.__tl.length)
      await say(page, [final], true)
      await page.waitForSelector('.sl-review', { timeout: 20000 })
      if (expectNone) return (await heardSince(page, from, 1800))[0] ?? null
      return played(page, from)
    },
  }
}

/**
 * Where the microphone is (owner, 2026-12: it never moves between idle, listening and after a result): its box relative to
 * the question's container (so a scrolled page does not count as a move), rounded to 0.5 px, and every VISIBLE piece of
 * text between `aboveSel` (the ▶ buttons, the card) and the button (there must be none; .sr-only live regions don't count).
 */
export const micPlace = (page, micSel, containerSel, aboveSel) => page.evaluate((micSel, containerSel, aboveSel) => {
  const mic = document.querySelector(micSel)
  const box = document.querySelector(containerSel)
  const above = document.querySelector(aboveSel)
  if (!mic || !box) return null
  const m = mic.getBoundingClientRect()
  const c = box.getBoundingClientRect()
  const h = (v) => Math.round(v * 2) / 2
  const between = []
  if (above) {
    const a = above.getBoundingClientRect()
    for (const el of box.querySelectorAll('*')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
      if (el.closest('.sr-only') || mic.contains(el)) continue
      const st = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      if (st.visibility !== 'visible' || Number(st.opacity) === 0 || r.width < 2 || r.height < 2) continue
      if (r.top >= a.bottom - 0.5 && r.bottom <= m.top + 0.5) between.push(el.textContent.trim().slice(0, 60))
    }
  }
  return { rel: [h(m.left - c.left + box.scrollLeft), h(m.top - c.top + box.scrollTop), h(m.width), h(m.height)], between }
}, micSel, containerSel, aboveSel)
/** The text of a live region and whether it is visually hidden (.sr-only, 1 px). */
export const srText = (page, sel) => page.evaluate((sel) => {
  const el = document.querySelector(sel)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { text: el.textContent.trim(), srOnly: el.classList.contains('sr-only') && r.width <= 1 && r.height <= 1, live: el.getAttribute('aria-live') ?? '' }
}, sel)
/** The microphone button's pressed look: class, transform scale, outline, and its ripple / glow / pop animations. */
export const micLook = (page, sel) => page.evaluate((sel) => {
  const b = document.querySelector(sel)
  if (!b) return null
  const st = getComputedStyle(b)
  const ripple = b.querySelector('.mic-ripple')
  const m = /matrix\(([^,]+),/.exec(st.transform)
  return {
    down: b.classList.contains('mic-down'), scale: m ? Math.round(Number(m[1]) * 100) / 100 : 1, outline: st.outlineStyle,
    ripple: ripple ? { display: getComputedStyle(ripple).display, anim: getComputedStyle(ripple).animationName } : null,
    glow: getComputedStyle(b, '::before').animationName, ring: getComputedStyle(b, '::after').animationName,
    // The release pop is a Web Animation on the button itself (not a CSS animation or transition).
    pops: b.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length,
  }
}, sel)
/** Pointer down on the centre of `sel` (the real mouse), returning the look while held; `up()` releases it (a click). */
export async function pressMic(page, sel, holdMs = 250) {
  await page.$eval(sel, (b) => b.scrollIntoView({ block: 'center' }))
  const at = await page.$eval(sel, (b) => { const r = b.getBoundingClientRect(); const v = window.visualViewport; return { x: r.x + r.width / 2 - (v?.offsetLeft ?? 0), y: r.y + r.height / 2 - (v?.offsetTop ?? 0) } })
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await wait(holdMs)
  const held = await micLook(page, sel)
  return { held, up: () => page.mouse.up() }
}

/** The first speech (a word recording, a lesson clip or the computer voice) logged since `from`, waiting up to 4 s. */
async function played(page, from) {
  await page.waitForFunction((i) => window.__tl.slice(i).some((e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts'), { timeout: 4000 }, from).catch(() => {})
  return page.evaluate((i) => window.__tl.slice(i).find((e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts') ?? null, from)
}

/**
 * The round's boxes (width x height): the stack, the card on top, the face on show (front before it turns, back once
 * turned) and the peeking card right behind it. Rounded to 0.1 px.
 */
const cardBox = (page) => page.evaluate(() => {
  const r = (el) => { const b = el?.getBoundingClientRect(); return b ? [Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10] : null }
  const cardEl = document.querySelector('.sw-card')
  const turned = cardEl?.classList.contains('sw-turned')
  return {
    stack: r(document.querySelector('.sw-stack')), card: r(cardEl), face: r(cardEl?.querySelector(turned ? '.sw-back' : '.sw-front')),
    turned: !!turned, phase: document.querySelector('.sw')?.dataset.phase ?? '',
  }
})

/** Every recorded state has the same stack, card and face box as the first, and the card is min(300, viewport - 72) x 180. */
function sameBoxes(boxes, viewport) {
  const near = (a, b) => !!a && !!b && Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1
  const want = [Math.min(300, viewport - 72), 180]
  const first = boxes[0]
  const bad = boxes.filter((b) => !near(b.card, want) || !near(b.face, want) || !near(b.stack, first?.stack) || !near(b.card, first?.card))
  return { ok: boxes.length > 0 && bad.length === 0, want, states: boxes.length, bad: bad.length ? bad : undefined, first }
}

/** Two micPlace boxes are the same (to half a pixel). */
const samePlace = (a, b) => !!a && !!b && a.rel.every((v, i) => Math.abs(v - b.rel[i]) <= 0.5)
/**
 * A speak-line's microphone (speakLine().place): the same box idle, listening and while words are heard; no visible text
 * between the ▶ buttons and it; "Listening…" only in the polite .sr-only live region.
 */
function micStays(tag, p, listenRe = /^Listening\. Say the (whole line|word)\./) {
  check(`${tag}: the microphone keeps its place and size idle, listening and while words are heard`, samePlace(p.idle, p.on) && samePlace(p.idle, p.heard), JSON.stringify(p))
  check(`${tag}: no visible text between the ▶ buttons and the microphone (idle, listening, words heard)`, [p.idle, p.on, p.heard].every((x) => x && x.between.length === 0), JSON.stringify(p))
  check(`${tag}: "Listening…" is said to screen readers only (a polite .sr-only live region)`, !!p.sr?.srOnly && p.sr.live === 'polite' && listenRe.test(p.sr.text), JSON.stringify(p.sr))
}

/** Waits `ms` and returns the speech logged since `from` (none expected after a right attempt). */
async function heardSince(page, from, ms = 1600) {
  await wait(ms)
  return page.evaluate((i) => window.__tl.slice(i).filter((e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts'), from)
}

/** The computed colour of the first element matching `sel`, and of the app's "right" colour (var(--good)) in the same place. */
const litColour = (page, sel) => page.evaluate((sel) => {
  const el = document.querySelector(sel)
  if (!el) return null
  const probe = document.createElement('span')
  probe.style.color = 'var(--good)'
  el.parentElement.appendChild(probe)
  const good = getComputedStyle(probe).color
  probe.remove()
  const accent = (() => { const p = document.createElement('span'); p.style.color = 'var(--accent)'; el.parentElement.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c })()
  return { lit: getComputedStyle(el).color, good, accent }
}, sel)

export async function speakMore() {
  const T = env.target
  console.log(`\n== speaking: live words, Repeat after me, Say it in Chinese (${T.id}, fake recogniser) ==`)
  const errorsBefore = errors.length
  const lesson = loadLessonJson(T.id)
  const sounds = SOUNDS()
  const isPunct = (h) => !HAN.test(h) && !/[A-Za-z0-9]/.test(h)
  const line = lesson.dialogues.flatMap((d) => d.lines).find((l) => l.practice !== false && l.segs?.length && l.segs.map((s) => s.h).join('') === l.hanzi
    && !/[0-9A-Za-z]/.test(l.hanzi) && [...l.hanzi].filter((c) => HAN.test(c)).length >= 5 && [...l.hanzi].filter((c) => HAN.test(c)).length <= 12)
  const seen = new Set()
  const words = WORDS().filter((w) => w.book === T.book && w.lesson === T.lesson && !w.repeatOf).map((w) => ({ w, h: written(w) }))
    .filter(({ w, h }) => /^[㐀-鿿]{1,4}$/.test(h) && w.english.trim() && !seen.has(h) && seen.add(h))
    .map(({ w, h }) => ({ wordId: w.id, hanzi: h, pinyin: w.pinyin.split('/')[0].trim(), english: w.english }))
  // Card 2 gets a sound-alike first (amber "Almost"), so put a word that has one there.
  const nearIdx = words.findIndex((w, i) => i > 0 && soundAlikeOf(w.hanzi, sounds))
  if (nearIdx > 1) [words[1], words[nearIdx]] = [words[nearIdx], words[1]]
  const near = soundAlikeOf(words[1]?.hanzi ?? '', sounds)
  check('speaking setup: a practice line with words and 5+ lesson words', !!line && words.length >= 5, JSON.stringify({ line: line?.id, words: words.length }))
  if (!line || words.length < 5) return
  const base = { phase: 'speak', attempt: 0, lineId: line.id, hanzi: line.hanzi, pinyin: line.pinyin, english: line.english, ...(line.audio ? { audio: line.audio } : {}) }
  const classic = { ...base, id: 'speak-line:e2e-live' }
  const hidden = { ...base, id: 'speak-line:e2e-hidden', hidden: true, segs: line.segs }
  const reveal = { ...base, id: 'speak-line:e2e-reveal', hidden: true, segs: line.segs }
  const round = { id: 'speak-words:e2e', type: 'speak-words', phase: 'vocab', attempt: 0, words: words.slice(0, 5) }
  const perfectRound = { id: 'speak-words:e2e-perfect', type: 'speak-words', phase: 'vocab', attempt: 0, words: words.slice(5, 8).length === 3 ? words.slice(5, 8) : words.slice(0, 3) }
  for (const s of [classic, hidden, reveal]) s.type = 'speak-line'
  const ww = words[words.length > 8 ? 8 : words.length - 1]
  const wordStep = { id: 'speak-line:e2e-word', type: 'speak-line', phase: 'speak', attempt: 0, lineId: `word:${ww.wordId}`, wordId: ww.wordId, hanzi: ww.hanzi, pinyin: ww.pinyin, english: ww.english, hidden: true }
  const readStep = { ...base, id: 'speak-line:e2e-read', type: 'speak-line', read: true }
  const hanziOf = (s) => [...s].filter((c) => HAN.test(c)).join('')
  const firstWord = line.segs.find((s) => !isPunct(s.h)).h

  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'SPEAK+' })
  await installSpeech(page)
  await recordTimeline(page)
  try {
    await injectSteps(page, T, [classic, hidden, reveal, wordStep, readStep, round, perfectRound])

    // ---- A. live words on a classic speak-line ----
    const a = await speakLine(page, hanziOf(line.hanzi).slice(0, 2), line.hanzi)
    check('A live words: while recording, the characters heard so far light up (2), none is marked missed', a.live.recording && a.live.lit >= 2 && a.live.missed === 0, JSON.stringify(a.live))
    check('A live words: the characters heard so far are GREEN (the app\'s "right" colour, not the red accent)', !!a.colour && a.colour.lit === a.colour.good && a.colour.lit !== a.colour.accent, JSON.stringify(a.colour))
    check('A live words: the microphone button shows moving level bars while recording', a.live.wave, JSON.stringify(a.live))
    check('A live words: screen readers hear how many characters were heard', /2 of \d+ characters heard/.test(a.live.status), a.live.status)
    check('A speak-line: the shared microphone button, "Record" then "Stop recording" with five level bars, 44 px+',
      a.button.idle.shared && a.button.idle.label === 'Record' && a.button.idle.h >= 44 && a.button.on.label === 'Stop recording' && a.button.on.bars === 5, JSON.stringify(a.button))
    micStays('A speak-line at 390', a.place)
    await darkShot(page, 'speak-mic-button-390-dark')
    await darkShot(page, 'speak-line-listening-390-dark')
    const aPlayed = await a.finish(true)
    check('A speak-line: a RIGHT attempt plays nothing after it (only the right sound)', !aPlayed, JSON.stringify(aPlayed))
    const aRev = await page.evaluate(() => ({ tier: document.querySelector('.sl-review')?.dataset.tier ?? '', heard: document.querySelectorAll('.sp-heard').length, perfect: document.querySelector('.ls-perfect')?.textContent ?? '' }))
    check('A live words: the final check is unchanged (every character heard) and the verdict is a pass or Perfect', aRev.heard >= 5 && /perfect|pass/.test(aRev.tier), JSON.stringify(aRev))
    // One screen (owner, 2026-12): the judged sentence fits at 390x750 and 375x667, its marked characters stand in for the line.
    const aSaid = await page.evaluate(() => ({ said: [...document.querySelectorAll('.st-stimulus .sp-line .sp-ch')].map((e) => e.firstChild?.textContent ?? '').join(''), plain: !!document.querySelector('.st-stimulus .st-hanzi'), lines: document.querySelectorAll('.sp-line').length }))
    check('A review: the line is shown once, its characters marked by what was heard (no second copy)', aSaid.said === hanziOf(line.hanzi) && !aSaid.plain && aSaid.lines === 1, JSON.stringify(aSaid))
    await fitsBoth(page, 'A lesson speak-line review (sentence)', '.gl-body', '.gl-footer .sl-submit', 'speak-lesson-sentence-result-390-dark')
    await resultRows(page, 'A lesson speak-line review', '.sl-review', '.sl-sounds', '.sl-controls')
    check('A review: no flavour text ("Nicely said", "Well done", the online-service line)', !(await flavour(page)), String(await flavour(page)))
    await privacyBehindInfo(page, 'A lesson speak-line review')
    await oneTapLesson(page, T, classic.id, '.sl-hidden .ls-hidden', 'A lesson speak-line')

    // ---- B. Repeat after me (hidden text) ----
    await page.waitForSelector('.sl-hidden .ls-hidden', { timeout: 8000 })
    const bBefore = await page.evaluate((h) => {
      const st = document.querySelector('.sl-hidden .st-stimulus')
      return { prompt: document.querySelector('.st-prompt')?.textContent ?? '', leaks: [...h].filter((c) => /[㐀-鿿]/.test(c) && st.innerText.includes(c)).length, english: !!st.querySelector('.st-english'),
        blanks: document.querySelectorAll('.ls-blank').length, reveal: document.querySelector('[data-testid=show-text]')?.textContent ?? '' }
    }, line.hanzi)
    const wantBlanks = line.segs.filter((s) => HAN.test(s.h)).length
    check('B Repeat after me: prompt, one blank per word, no character or English of the line on screen, "Show text (no XP)"',
      bBefore.prompt === 'Repeat after me' && bBefore.blanks === wantBlanks && bBefore.leaks === 0 && !bBefore.english && /Show text\s*\(no XP\)/.test(bBefore.reveal), JSON.stringify({ ...bBefore, wantBlanks }))
    const b = await speakLine(page, firstWord, line.hanzi)
    check('B Repeat after me: the first word fills its blank live while speaking', b.live.full >= 1 && b.live.blanks === wantBlanks && b.live.missed === 0, JSON.stringify(b.live))
    check('B Repeat after me: the characters filled in are green', !!b.colour && b.colour.lit === b.colour.good, JSON.stringify(b.colour))
    await darkShot(page, 'speak-repeat-mid-390-dark')
    check('B Repeat after me: the same shared microphone button', b.button.idle.shared && b.button.on.label === 'Stop recording', JSON.stringify(b.button))
    micStays('B Repeat after me at 390', b.place)
    const bPlayed = await b.finish(true)
    check('B Repeat after me: a right attempt plays nothing after it', !bPlayed, JSON.stringify(bPlayed))
    const bRev = await page.evaluate(() => ({ english: !!document.querySelector('.st-stimulus .st-english'), hidden: !!document.querySelector('.ls-hidden'), line: document.querySelector('.st-stimulus .sp-line, .st-stimulus .st-hanzi')?.textContent ?? '' }))
    check('B Repeat after me: the review reveals the line and its English', bRev.english && !bRev.hidden && bRev.line.length > 0, JSON.stringify(bRev))
    const bRes = await oneTapLesson(page, T, hidden.id, '[data-testid=show-text]', 'B Repeat after me')
    check('B Repeat after me: a pass without showing the text earns XP', bRes && bRes.stepId === hidden.id && bRes.xp > 0 && !bRes.hintsUsed, JSON.stringify(bRes))

    // ---- B2. Show text (no XP) ----
    await page.waitForSelector('[data-testid=show-text]', { timeout: 8000 })
    await page.$eval('[data-testid=show-text]', (x) => x.click())
    const shown = await page.evaluate(() => ({ text: document.querySelector('.st-stimulus .ls-revealed')?.textContent ?? '', note: document.querySelector('.sl-revealed')?.textContent ?? '' }))
    check('B Show text: the line is revealed with the "no XP" note', shown.text === line.hanzi && /no XP/.test(shown.note), JSON.stringify(shown))
    const b2 = await speakLine(page, firstWord, line.hanzi)
    await b2.finish(true)
    const b2Res = await oneTapLesson(page, T, reveal.id, '.sl-word .ls-hidden.ls-word', 'B Show text')
    check('B Show text: the answer is graded but earns no XP (hint used)', b2Res && b2Res.stepId === reveal.id && b2Res.xp === 0 && b2Res.hintsUsed === true, JSON.stringify(b2Res))

    // ---- D. Repeat after me for a WORD ----
    await page.waitForSelector('.sl-word .ls-hidden.ls-word', { timeout: 8000 })
    const dBefore = await page.evaluate((h) => {
      const st = document.querySelector('.sl-word .st-stimulus')
      return { prompt: document.querySelector('.st-prompt')?.textContent ?? '', kind: document.querySelector('.sl')?.dataset.kind ?? '', blanks: st.querySelectorAll('.ls-blank').length,
        leaks: [...h].filter((c) => st.innerText.includes(c)).length, english: !!st.querySelector('.st-english'), reveal: !!document.querySelector('[data-testid=show-text]') }
    }, wordStep.hanzi)
    check('D word Repeat after me: "Repeat after me", one blank per character, the word not on screen, "Show text (no XP)"',
      dBefore.prompt === 'Repeat after me' && dBefore.kind === 'word' && dBefore.blanks === [...wordStep.hanzi].length && dBefore.leaks === 0 && !dBefore.english && dBefore.reveal, JSON.stringify({ ...dBefore, word: wordStep.hanzi }))
    const d = await speakLine(page, wordStep.hanzi.slice(0, 1), wordStep.hanzi)
    check('D word Repeat after me: the first character fills in live, green', d.live.full >= 1 && !!d.colour && d.colour.lit === d.colour.good, JSON.stringify({ live: d.live, colour: d.colour }))
    micStays('D word Repeat after me at 390', d.place, /^Listening\. Say the word\./)
    await darkShot(page, 'speak-word-repeat-mid-390-dark')
    const dPlayed = await d.finish(true)
    check('D word Repeat after me: a right attempt plays nothing after it', !dPlayed, JSON.stringify(dPlayed))
    const dRev = await page.evaluate(() => ({
      hanzi: [...document.querySelectorAll('.st-stimulus .sp-line .sp-ch')].map((e) => e.firstChild?.textContent ?? '').join(''), pinyin: !!document.querySelector('.st-stimulus [lang="zh-Latn-pinyin"], .st-stimulus [lang="zh-Bopo"]'),
      english: document.querySelector('.st-stimulus .st-english')?.textContent ?? '', hidden: !!document.querySelector('.ls-hidden'),
    }))
    check('D word Repeat after me: the review reveals the hanzi, pinyin and English', dRev.hanzi === wordStep.hanzi && dRev.pinyin && dRev.english.length > 0 && !dRev.hidden, JSON.stringify(dRev))
    await fitsBoth(page, 'D lesson speak-line review (word)', '.gl-body', '.gl-footer .sl-submit')
    await resultRows(page, 'D lesson speak-line review (word)', '.sl-review', '.sl-sounds', '.sl-controls')
    const dRes = await oneTapLesson(page, T, wordStep.id, '.sl-read', 'D word Repeat after me')
    check('D word Repeat after me: graded like a speak-line, a pass earns XP', dRes && dRes.stepId === wordStep.id && dRes.xp > 0, JSON.stringify(dRes))

    // ---- E. Read this sentence aloud ----
    await page.waitForSelector('.sl-read', { timeout: 8000 })
    const eFrom = await page.evaluate(() => window.__tl.length)
    const eBefore = await page.evaluate(() => {
      const st = document.querySelector('.sl-read .st-stimulus')
      return { prompt: document.querySelector('.st-prompt')?.textContent ?? '', kind: document.querySelector('.sl')?.dataset.kind ?? '', hanzi: st.querySelector('.ls-line')?.textContent ?? '',
        pinyin: !!st.querySelector('[lang="zh-Latn-pinyin"], [lang="zh-Bopo"]'), english: !!st.querySelector('.st-english'),
        toggle: document.querySelector('.sl-pinyin-toggle')?.textContent ?? '', play: document.querySelectorAll('.sl-listen button').length }
    })
    check('E Read aloud: "Read this sentence aloud", the hanzi only (no pinyin, no English), "Show pinyin", ▶ buttons',
      eBefore.prompt === 'Read this sentence aloud' && eBefore.kind === 'read' && eBefore.hanzi === line.hanzi && !eBefore.pinyin && !eBefore.english && eBefore.toggle === 'Show pinyin' && eBefore.play === 2, JSON.stringify(eBefore))
    const eAuto = await heardSince(page, eFrom, 1200)
    check('E Read aloud: nothing plays by itself (the learner reads it)', eAuto.length === 0, JSON.stringify(eAuto))
    await darkShot(page, 'speak-read-aloud-390-dark')
    await page.$eval('.sl-pinyin-toggle', (x) => x.click())
    const eShown = await page.evaluate(() => ({ pinyin: !!document.querySelector('.sl-read .st-stimulus [lang="zh-Latn-pinyin"], .sl-read .st-stimulus [lang="zh-Bopo"]'), pressed: document.querySelector('.sl-pinyin-toggle')?.getAttribute('aria-pressed') }))
    check('E Read aloud: "Show pinyin" shows the reading (a toggle)', eShown.pinyin && eShown.pressed === 'true', JSON.stringify(eShown))
    const e = await speakLine(page, hanziOf(line.hanzi).slice(0, 1), '蘋果香蕉西瓜')
    check('E Read aloud: the characters heard so far are green', !!e.colour && e.colour.lit === e.colour.good, JSON.stringify(e.colour))
    const ePlayed = await e.finish()
    check('E Read aloud: a WRONG attempt plays the line after it', !!ePlayed, JSON.stringify(ePlayed))
    micStays('E Read aloud at 390', e.place)
    // After a result: "Try again" records at once, and the microphone is back exactly where it was before.
    await page.evaluate(() => [...document.querySelectorAll('.sl-review button')].find((x) => x.textContent.includes('Try again')).click())
    await page.waitForSelector('.sl-recording', { timeout: 8000 })
    await nap(page, 100, 200)
    const eAgain = await micPlace(page, '.sl-record', '.sl', '.sl-listen')
    check('E Read aloud: after a result, "Try again" listens with the microphone in the same place, nothing visible above it',
      samePlace(e.place.idle, eAgain) && eAgain.between.length === 0, JSON.stringify({ idle: e.place.idle, again: eAgain }))
    await say(page, ['蘋果香蕉西瓜'], true)
    await page.waitForSelector('.sl-review', { timeout: 20000 })
    const eRev = await page.evaluate(() => ({ english: document.querySelector('.st-stimulus .st-english')?.textContent ?? '', tier: document.querySelector('.sl-review')?.dataset.tier ?? '' }))
    check('E Read aloud: the review shows the English, not a pass', eRev.english === line.english && eRev.tier !== 'perfect' && eRev.tier !== 'pass', JSON.stringify(eRev))
    // A wrong sentence (marks, key, "Heard: …", the partial / no-credit note) still fits on one screen.
    await fitsBoth(page, 'E lesson speak-line review (wrong sentence)', '.gl-body', '.gl-footer .sl-submit')
    const eRes = await oneTapLesson(page, T, readStep.id, '.sw', 'E Read aloud')
    check('E Read aloud: showing the pinyin is free (no hint counted)', eRes && eRes.stepId === readStep.id && !eRes.hintsUsed, JSON.stringify(eRes))

    // ---- C. Say it in Chinese: a stack; right; close, skip, wrong -> back; right; comebacks: right, skip, wrong ----
    await page.waitForSelector('.sw [data-phase], .sw', { timeout: 8000 })
    const heartsBefore = await page.$eval('.gl-hearts', (e) => Number(e.dataset.tries)).catch(() => null)
    const card = () => page.evaluate(() => ({
      index: Number(document.querySelector('.sw')?.dataset.index ?? -1), phase: document.querySelector('.sw')?.dataset.phase ?? '',
      comeback: document.querySelector('.sw')?.dataset.comeback ?? '', count: document.querySelector('.sw-count')?.textContent ?? '',
      english: document.querySelector('.sw-card .sw-front .sw-english')?.textContent ?? '', turned: !!document.querySelector('.sw-card.sw-turned'),
      right: !!document.querySelector('.sw-card.sw-right'), miss: !!document.querySelector('.sw-card.sw-miss'), later: !!document.querySelector('.sw-card.sw-later'),
      mark: document.querySelector('.sw-card .sw-mark')?.textContent ?? '', status: document.querySelector('.sw-status')?.textContent ?? '',
      prompt: document.querySelector('.st-prompt')?.textContent ?? '', listening: document.querySelector('.sw-mic')?.getAttribute('aria-pressed') ?? '',
      peeks: document.querySelectorAll('.sw-stack .sw-peek').length, left: Number(document.querySelector('.sw-stack')?.dataset.left ?? -1),
      skips: document.querySelectorAll('.sw-skip').length, links: [...document.querySelectorAll('button')].filter((b) => /Skip this one/.test(b.textContent)).length,
    }))
    // A card is ready for an answer: on top, asking, and listening again (not while the last attempt's word plays).
    const nextCard = (i, comeback = false) => page.waitForFunction((i, cb) => {
      const sw = document.querySelector('.sw')
      return Number(sw?.dataset.index) === i && sw?.dataset.phase === 'asking' && sw?.dataset.hearing === 'true' && sw?.dataset.comeback === String(cb)
    }, { timeout: 9000 }, i, comeback)
    const mark = () => page.evaluate(() => window.__tl.length)
    const wordPlayed = async (from, what) => {
      const e = await played(page, from)
      check(`C ${what}: the word is played after the attempt`, !!e, JSON.stringify(e))
    }
    const nothingPlayed = async (from, what) => {
      const e = await heardSince(page, from, 1300)
      check(`C ${what}: a RIGHT attempt plays nothing after it (only the right sound)`, e.length === 0, JSON.stringify(e))
    }
    // The card is a fixed box in EVERY state: the stack, the card and the face on show (the front before turning, the back once turned).
    const boxes = []
    const box = async (state) => {
      await wait(500) // any turn is over
      boxes.push({ state, ...(await cardBox(page)) })
    }
    const turnedFace = () => page.evaluate(() => ({
      hanzi: document.querySelector('.sw-card .sw-back .sw-hanzi')?.textContent ?? '',
      pinyin: !!document.querySelector('.sw-card .sw-back [lang="zh-Latn-pinyin"], .sw-card .sw-back [lang="zh-Bopo"]'),
      mark: document.querySelector('.sw-card .sw-back .sw-mark')?.textContent ?? '',
    }))
    const startsBefore = await page.evaluate(() => window.__speechStarts)
    const c0 = await card()
    check('C round: "Say it in Chinese", the first card shows the English, nothing turned', c0.prompt === 'Say it in Chinese' && c0.english === round.words[0].english && !c0.turned && c0.index === 0, JSON.stringify(c0))
    check('C stack: five cards, two peeking out behind the one on top', c0.left === 5 && c0.peeks === 2, JSON.stringify(c0))
    check('C round: one skip only (the "↻ Skip" next to the microphone, no "Skip this one" link)', c0.skips === 1 && c0.links === 0, JSON.stringify(c0))
    await box('idle')
    // The microphone never moves (idle, listening, "Heard: …", every flip), nothing visible sits between the card and it.
    const mics = []
    const micAt = async (state) => mics.push({ state, ...(await micPlace(page, '.sw-mic', '.sw', '.sw-stack')), msg: await page.$eval('.sw-msg', (e) => e.textContent).catch(() => null) })
    await micAt('idle')
    const srIdle = await srText(page, '.sw-status')
    check('C round: "Tap the microphone…" is for screen readers only (polite .sr-only live region), nothing shows under the card',
      !!srIdle?.srOnly && srIdle.live === 'polite' && /^Tap the microphone/.test(srIdle.text) && mics[0].msg === '', JSON.stringify({ srIdle, msg: mics[0].msg }))
    // Reduced motion: pressing only changes the colour / outline (no squash), and no ripple or breathing glow.
    const wasReduced = page.__reduced
    page.__reduced = true
    await setScheme(page, page.__scheme)
    const press = await pressMic(page, '.sw-mic')
    check('C mic press (reduced motion): pressed class while held, no squash, an outline instead', !!press.held?.down && press.held.scale === 1 && press.held.outline === 'solid', JSON.stringify(press.held))
    await press.up()
    await page.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 })
    await nap(page, 100, 200)
    const calm = await micLook(page, '.sw-mic')
    check('C mic listening (reduced motion): released, no ripple shown, no breathing glow or ring', !calm.down && (!calm.ripple || calm.ripple.display === 'none') && calm.glow === 'none' && calm.ring === 'none', JSON.stringify(calm))
    page.__reduced = wasReduced
    await setScheme(page, page.__scheme)
    const micOn = await page.$eval('.sw-mic', (b) => ({ shared: b.classList.contains('mic-btn'), bars: b.querySelector('.mic-bars')?.dataset.live ?? '' }))
    check('C round: the microphone is the shared button, bouncing bars while listening', micOn.shared && micOn.bars === 'bounce', JSON.stringify(micOn))
    await micAt('listening')
    const srOn = await srText(page, '.sw-status')
    check('C round: "Listening. Say the word." only in the live region while listening', !!srOn?.srOnly && /^Listening\. Say the word\./.test(srOn.text) && mics[1].msg === '', JSON.stringify({ srOn, msg: mics[1].msg }))
    await box('listening')
    await darkShot(page, 'speak-words-listening-390-dark')
    let from = await mark()
    await say(page, round.words[0].hanzi)
    await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })
    await micAt('flipped right')
    await box('flipped right')
    const c1 = await card()
    const f1 = await turnedFace()
    check('C card 1 (said right): turns over green to the Chinese + pinyin, "Right!"', c1.right && c1.mark === 'Right!' && /Right!/.test(c1.status) && f1.hanzi === round.words[0].hanzi && f1.pinyin, JSON.stringify({ c1, f1 }))
    await darkShot(page, 'speak-words-flipped-right-390-dark')
    await nothingPlayed(from, 'card 1 (right)')

    await nextCard(1)
    from = await mark()
    await say(page, near ?? 'mmm不對')
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    await box(near ? 'flipped near (comes back)' : 'flipped wrong (comes back)')
    const c2a = await card()
    const f2 = await turnedFace()
    check(`C card 2 (${near ? 'sound-alike' : 'wrong'} first): TURNS OVER amber to the Chinese + pinyin, "${near ? 'Almost! ' : ''}We'll come back to this one", to the back of the stack`,
      c2a.later && c2a.turned && f2.hanzi === round.words[1].hanzi && f2.pinyin && f2.mark === (near ? 'Almost!' : 'Not quite')
      && (near ? /^Almost! We'll come back to this one/.test(c2a.status) : /^We'll come back to this one/.test(c2a.status)) && c2a.left === 5, JSON.stringify({ c2a, f2 }))
    await darkShot(page, 'speak-words-flipped-wrong-390-dark')
    await wordPlayed(from, 'card 2 (first miss, goes to the back)')

    await nextCard(2)
    await darkShot(page, 'speak-words-stack-390-dark')
    from = await mark()
    await page.$eval('.sw-skip', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    await box('flipped skipped (comes back)')
    const c3 = await card()
    const f3 = await turnedFace()
    check('C card 3 (skipped first): turns over amber with the answer, "Skipped", "We\'ll come back to this one"', c3.later && c3.turned && f3.hanzi === round.words[2].hanzi && f3.mark === 'Skipped' && /^We'll come back to this one/.test(c3.status), JSON.stringify({ c3, f3 }))
    await wordPlayed(from, 'card 3 (skipped, goes to the back)')

    await nextCard(3)
    from = await mark()
    // An interim result first: "Heard: …" shows UNDER the microphone and Skip (it used to push the microphone down).
    await say(page, '蘋果香蕉', false)
    await page.waitForSelector('.sw-msg.sw-heard', { timeout: 3000 })
    await micAt('heard (interim)')
    await say(page, '蘋果香蕉')
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    await micAt('flipped wrong (comes back)')
    await wordPlayed(from, 'card 4 (wrong first, goes to the back)')

    await nextCard(4)
    await say(page, round.words[4].hanzi)
    await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })

    // The three missed words come back, in the order they were missed; this attempt decides.
    await nextCard(1, true)
    await box('comeback')
    const back1 = await card()
    check('C comeback: card 2 is back after the others ("Back for one more try"), the stack has shrunk to 3', back1.english === round.words[1].english && back1.count === 'Back for one more try' && back1.left === 3 && back1.peeks === 2, JSON.stringify(back1))
    from = await mark()
    await say(page, round.words[1].hanzi)
    await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })
    const cb1 = await card()
    check('C comeback card 2 (right): turns green with "2nd try"', cb1.right && /2nd try/.test(cb1.mark), JSON.stringify(cb1))
    await nothingPlayed(from, 'comeback card 2 (right)')

    await nextCard(2, true)
    from = await mark()
    await page.$eval('.sw-skip', (x) => x.click())
    await page.waitForSelector('.sw-card.sw-turned.sw-miss', { timeout: 3000 })
    await box('flipped missed (skipped again)')
    const cb2 = await card()
    check('C comeback card 3 (skipped again): turns over with the answer, "Skipped", one card peeking', cb2.miss && cb2.mark === 'Skipped' && cb2.peeks === 1, JSON.stringify(cb2))
    await wordPlayed(from, 'comeback card 3 (skipped)')

    await nextCard(3, true)
    const b3pre = await card()
    check('C stack: the last card has nothing behind it', b3pre.left === 1 && b3pre.peeks === 0, JSON.stringify(b3pre))
    from = await mark()
    await say(page, '蘋果香蕉')
    await page.waitForSelector('.sw-card.sw-turned.sw-miss', { timeout: 3000 })
    await box('flipped missed (wrong again)')
    const cb3 = await card()
    check('C comeback card 4 (wrong again): missed', cb3.miss && cb3.mark === 'Missed', JSON.stringify(cb3))
    await wordPlayed(from, 'comeback card 4 (wrong)')
    const m0 = mics[0]
    const moved = mics.filter((m) => !samePlace(m0, m) || m.between.length > 0)
    const msgOf = (s) => mics.find((m) => m.state === s)?.msg ?? ''
    check('C round at 390: the microphone keeps its place and size (idle, listening, "Heard", flipped right, flipped wrong), nothing visible between the card and it',
      mics.length === 5 && moved.length === 0, JSON.stringify({ first: m0, moved }))
    check('C round at 390: the result and "Heard: …" show in the slot UNDER the microphone',
      /^Right! /.test(msgOf('flipped right')) && /^Heard: 蘋果香蕉/.test(msgOf('heard (interim)')) && /^We'll come back to this one/.test(msgOf('flipped wrong (comes back)')), JSON.stringify(mics.map((m) => [m.state, m.msg])))
    const sizeOk = sameBoxes(boxes, 390)
    check('C card size at 390: the stack, the card and the face on show are the same fixed box in every state (300 x 180)', sizeOk.ok, JSON.stringify(sizeOk))
    await page.waitForSelector('.sw-summary', { timeout: 6000 })
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    const sum = await page.evaluate(() => ({
      right: Number(document.querySelector('.sw-summary')?.dataset.right ?? -1), perfect: document.querySelector('.sw-summary')?.dataset.perfect,
      rows: [...document.querySelectorAll('.sw-row')].map((r) => r.querySelector('.sw-row-status')?.textContent),
      score: document.querySelector('.sw-summary-score')?.textContent ?? '', note: [...document.querySelectorAll('.gl-sheet .gl-sheet-note')].map((x) => x.textContent).join(' | '),
      title: document.querySelector('.gl-sheet-title')?.textContent ?? '', starts: window.__speechStarts,
    }))
    check('C summary: every word listed with how it went (right, 2nd try, skipped, missed, right), 3 of 5', sum.right === 3 && sum.perfect === 'false'
      && JSON.stringify(sum.rows) === JSON.stringify(['Right!', '2nd try', 'Skipped', 'Missed', 'Right!']) && sum.score === '3 of 5 words right', JSON.stringify(sum))
    check('C summary: the sheet is calm (partial credit, no cross) and says 3 of 5', /Almost there/.test(sum.title) && /3 of 5 words right/.test(sum.note), JSON.stringify(sum))
    check('C round: speech recognition started ONCE for the whole round (one iPhone microphone sound)', sum.starts - startsBefore === 1, `${sum.starts - startsBefore} starts`)
    const heartsAfter = await page.$eval('.gl-hearts', (e) => Number(e.dataset.tries)).catch(() => null)
    check('C round: no heart lost', heartsAfter === heartsBefore, `${heartsBefore} -> ${heartsAfter}`)
    const cRes = await lastResult(page, T, round.id)
    check('C round: one answer for the round, partial XP for the words said right', cRes && cRes.stepId === round.id && cRes.partial === true && cRes.xp > 0 && !cRes.heartLost, JSON.stringify(cRes))
    await wait(600) // the ratings are written just after the answer
    const cards = await page.evaluate((ids) => new Promise((res) => {
      const r = indexedDB.open('tctrainer')
      r.onsuccess = () => {
        const tx = r.result.transaction('cards'); const out = {}
        let n = ids.length
        for (const id of ids) { const q = tx.objectStore('cards').get(`${id}:speaking`); q.onsuccess = () => { out[id] = q.result ? q.result.reps : null; if (!--n) { r.result.close(); res(out) } } }
      }
    }), round.words.map((w) => w.wordId))
    check('C round: each word\'s speaking card was rated', Object.values(cards).every((x) => x !== null && x >= 1), JSON.stringify(cards))
    await darkShot(page, 'speak-words-summary-390-dark')
    await page.setViewport({ width: 320, height: 640, isMobile: true }); await nap(page, 150, 300)
    const o320 = await noOverflow(page)
    check('C summary at 320 px: no horizontal overflow', !o320, JSON.stringify(o320))
    await page.setViewport({ width: 390, height: 844, isMobile: true })
    await wait(300)
    await page.$eval('.gl-sheet .gl-continue', (x) => x.click())

    // ---- C2. a perfect round (3 words, all right) ----
    await page.waitForFunction((id) => !!document.querySelector('.sw') && document.querySelector('.sw-front .sw-english')?.textContent === id, { timeout: 8000 }, perfectRound.words[0].english)
    await page.$eval('.sw-mic', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 })
    for (let i = 0; i < 3; i++) {
      await page.waitForFunction((i) => Number(document.querySelector('.sw')?.dataset.index) === i && document.querySelector('.sw')?.dataset.phase === 'asking' && document.querySelector('.sw')?.dataset.hearing === 'true', { timeout: 9000 }, i)
      await say(page, perfectRound.words[i].hanzi)
    }
    await page.waitForSelector('.sw-summary', { timeout: 6000 })
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    const p = await page.evaluate(() => ({ perfect: document.querySelector('.sw-summary')?.dataset.perfect, badge: document.querySelector('.sw-perfect-badge')?.textContent ?? '', title: document.querySelector('.gl-sheet-title')?.textContent ?? '' }))
    check('C perfect round: "Perfect round!" with the celebration and a Correct sheet', p.perfect === 'true' && /Perfect round!/.test(p.badge) && /Correct/.test(p.title), JSON.stringify(p))
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-more-FAIL.png') }).catch(() => {})
    check('speaking: the flows ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()

  // ---- Chinese interface, 320 px (full motion: the card sizes are measured with the real 3D turn too) ----
  const zh = await newPage(ctx, { width: 320, height: 640, tag: 'SPEAK+ZH', reduceMotion: false })
  await installSpeech(zh, { uiLang: 'zh-TW' })
  try {
    await injectSteps(zh, T, [hidden, round], { zh: true })
    await zh.waitForSelector('.sl-hidden', { timeout: 8000 })
    const h = await zh.evaluate(() => ({ prompt: document.querySelector('.st-prompt')?.textContent ?? '', reveal: document.querySelector('[data-testid=show-text]')?.textContent ?? '', lang: document.documentElement.lang }))
    const ho = await noOverflow(zh)
    check('ZH Repeat after me: "跟著我說" and the show-text button in Chinese, no overflow at 320', h.lang === 'zh-Hant-TW' && h.prompt === '跟著我說' && !/Show text/.test(h.reveal) && /XP/.test(h.reveal) && !ho, JSON.stringify({ h, ho }))
    await zh.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '跳過這題')?.click())
    await zh.waitForSelector('.sw', { timeout: 8000 })
    const r = await zh.evaluate(() => ({ prompt: document.querySelector('.st-prompt')?.textContent ?? '', status: document.querySelector('.sw-status')?.textContent ?? '', skip: document.querySelector('.sw-skip')?.textContent ?? '', count: document.querySelector('.sw-count')?.textContent ?? '' }))
    const ro = await noOverflow(zh)
    check('ZH Say it in Chinese: "用中文說出來", status, skip and count in Chinese, no overflow at 320', r.prompt === '用中文說出來' && /麥克風/.test(r.status) && /跳過/.test(r.skip) && /第 1 個詞/.test(r.count) && !ro, JSON.stringify({ r, ro }))
    // The card is the same fixed box at 320 too, in every state (idle, listening, flipped right, flipped amber: skipped / wrong).
    const boxes = []
    const box = async (state) => { await wait(500); boxes.push({ state, ...(await cardBox(zh)) }) }
    const asking = (i) => zh.waitForFunction((i) => Number(document.querySelector('.sw')?.dataset.index) === i && document.querySelector('.sw')?.dataset.phase === 'asking' && document.querySelector('.sw')?.dataset.hearing === 'true', { timeout: 9000 }, i)
    const mics = []
    const micAt = async (state) => mics.push({ state, ...(await micPlace(zh, '.sw-mic', '.sw', '.sw-stack')) })
    await micAt('idle')
    await box('idle')
    // Full motion: pointer down squashes the button (scale 0.92); listening starts with a ripple and a breathing glow.
    const press = await pressMic(zh, '.sw-mic')
    check('C mic press at 320 (full motion): pressed class while held and the button squashes to ~0.92', !!press.held?.down && press.held.scale >= 0.9 && press.held.scale <= 0.94, JSON.stringify(press.held))
    await press.up()
    await zh.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 })
    const live = await micLook(zh, '.sw-mic')
    check('C mic listening at 320 (full motion): released, a ripple ring when listening starts, a breathing glow and ring',
      !live.down && live.ripple?.anim === 'mic-ripple' && live.ripple.display !== 'none' && live.glow === 'mic-glow' && live.ring === 'mic-breathe', JSON.stringify(live))
    await wait(350) // the spring back from the squash is over (getBoundingClientRect includes the transform)
    await micAt('listening')
    await box('listening')
    await say(zh, round.words[0].hanzi)
    await zh.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })
    await micAt('flipped right')
    await box('flipped right')
    await asking(1)
    await zh.$eval('.sw-skip', (x) => x.click())
    await zh.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    await micAt('flipped skipped')
    await box('flipped skipped')
    await asking(2)
    await say(zh, '蘋果香蕉')
    await zh.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    await micAt('flipped wrong')
    await box('flipped wrong')
    const z = sameBoxes(boxes, 320)
    check('C card size at 320: the same fixed box in every state (248 x 180)', z.ok, JSON.stringify(z))
    const zMoved = mics.filter((m) => !samePlace(mics[0], m) || m.between.length > 0)
    check('C round at 320: the microphone keeps its place and size (idle, listening, flipped right / skipped / wrong), nothing visible between the card and it',
      mics.length === 5 && zMoved.length === 0, JSON.stringify({ first: mics[0], moved: zMoved }))
    const zo = await noOverflow(zh)
    check('C round at 320: no horizontal overflow with the card turned', !zo, JSON.stringify(zo))
    // Keyboard: Enter held gives the same pressed state; stopping listening pops the button once.
    await asking(3)
    await zh.focus('.sw-mic')
    await zh.keyboard.down('Enter')
    await zh.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'false', { timeout: 3000 })
    const key = await micLook(zh, '.sw-mic')
    await zh.keyboard.up('Enter')
    const keyUp = await micLook(zh, '.sw-mic')
    check('C mic keyboard at 320: Enter gives the pressed state (released on key up), and stopping listening pops the button',
      key.down && key.pops >= 1 && !keyUp.down, JSON.stringify({ key, keyUp }))
  } catch (e) {
    await zh.screenshot({ path: resolve(ARTIFACTS, 'speak-more-zh-FAIL.png') }).catch(() => {})
    check('speaking (Chinese): the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await zh.close()

  // ---- Practice: the Speaking drill asks new words as a round ----
  // (its own context: the Chinese page above switched this one's interface language)
  const pctx = await env.browser.createBrowserContext()
  await practiceRound(pctx)
  await practiceKinds(pctx)
  await practiceOneTap(pctx)
  await pctx.close()
  await mixedMarks(T, line, readStep, sounds)
  await unclearMarks(T, line, readStep)
  await ctx.close()
  const mine = errors.slice(errorsBefore)
  check('speaking: no console errors or page errors', mine.length === 0, mine.slice(0, 3).join(' | '))
}

/** The Speaking drill with recognition: its first speaking cards come as one "Say it in Chinese" round, rated per word. */
async function practiceRound(ctx) {
  const page = await newPage(ctx, { tag: 'SPEAK+P' })
  await installSpeech(page)
  try {
    await page.goto(env.base + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
    await page.waitForSelector('.home[data-ready]')
    await seedReturning(page) // a first-time user does not see the skill drills yet
    await page.waitForSelector('.exercise-list')
    await nap(page, 200, 800)
    await page.evaluate(() => [...document.querySelectorAll('button.exercise')].find((b) => b.textContent.includes('Speaking')).click())
    await page.waitForSelector('.sw, .mic-btn', { timeout: 15000 })
    const isRound = await exists(page, '.sw')
    check('practice Speaking: new words come as a "Say it in Chinese" round', isRound)
    if (!isRound) return
    // The round's words, read from the component's props.
    const words = await page.evaluate(() => {
      const el = document.querySelector('.sw')
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
      for (let f = el[key]; f; f = f.return) if (f.memoizedProps?.words && f.memoizedProps.onDone) return f.memoizedProps.words.map((w) => w.hanzi)
      return []
    })
    await page.$eval('.sw-mic', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 })
    for (let i = 0; i < words.length; i++) {
      await page.waitForFunction((i) => Number(document.querySelector('.sw')?.dataset.index) === i && document.querySelector('.sw')?.dataset.phase === 'asking' && document.querySelector('.sw')?.dataset.hearing === 'true', { timeout: 9000 }, i)
      await say(page, words[i])
    }
    await page.waitForSelector('.sw-summary[data-perfect=true]', { timeout: 6000 })
    const leftBefore = await page.$eval('.review-head .count', (e) => e.textContent).catch(() => '')
    await page.evaluate(() => [...document.querySelectorAll('.next-area button')].find((b) => /Next/.test(b.textContent))?.click())
    await page.waitForFunction(() => !document.querySelector('.sw-summary'), { timeout: 6000 })
    const after = await page.evaluate(() => ({ round: !!document.querySelector('.sw'), done: !!document.querySelector('.review-done'), card: !!document.querySelector('.card') }))
    check(`practice Speaking: a perfect round of ${words.length} rates the words and moves on`, words.length >= 3 && (after.done || after.card || after.round), JSON.stringify({ words, leftBefore, after }))
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-more-practice-FAIL.png') }).catch(() => {})
    check('practice Speaking round: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()
}

/** Practice -> Speaking with the given kinds (window.__TCT_SPEAK_MODE__, lib/speech/speakMix.ts), on the target lesson. */
async function openSpeaking(ctx, modes, tag) {
  const page = await newPage(ctx, { tag, speakMix: true })
  await page.evaluateOnNewDocument((m) => { window.__TCT_SPEAK_MODE__ = m }, modes)
  await installSpeech(page)
  await recordTimeline(page)
  await page.goto(env.base + '/', { waitUntil: page.__fast ? 'load' : 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await page.evaluate((id) => {
    const s = JSON.parse(localStorage.getItem('tctrainer.settings') || '{}')
    localStorage.setItem('tctrainer.settings', JSON.stringify({ ...s, activeLessons: [id], autoplay: false }))
  }, env.target.id)
  await page.reload({ waitUntil: 'load' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page)
  await page.waitForSelector('.exercise-list')
  await page.waitForFunction(() => [...document.querySelectorAll('button.exercise')].some((b) => b.textContent.includes('Speaking') && !b.disabled), { timeout: 15000 })
  await page.evaluate(() => [...document.querySelectorAll('button.exercise')].find((b) => b.textContent.includes('Speaking')).click())
  await page.waitForSelector('.review', { timeout: 15000 })
  return page
}

/** The new kinds are reachable in Practice -> Speaking: "Repeat after me" for a word, and "Read this sentence aloud". */
async function practiceKinds(ctx) {
  // A word card as "Repeat after me": its audio plays, one blank per character.
  let page = await openSpeaking(ctx, { word: 'repeat', sentence: 'read' }, 'SPEAK+PW')
  try {
    await page.waitForSelector('.speak-repeat .sl-word', { timeout: 15000 })
    const w = await page.evaluate(() => {
      const st = document.querySelector('.speak-repeat .st-stimulus')
      return { kind: document.querySelector('.speak-repeat .sl')?.dataset.kind ?? '', prompt: document.querySelector('.speak-repeat .st-prompt')?.textContent ?? '',
        blanks: st?.querySelectorAll('.ls-blank').length ?? 0, hanzi: [...(st?.innerText ?? '')].filter((c) => /[㐀-鿿]/.test(c)).length,
        word: document.querySelector('.card-tags')?.dataset.word ?? '', record: !!document.querySelector('.speak-repeat .sl-record.mic-btn'), show: !!document.querySelector('.speak-repeat [data-testid=show-text]') }
    })
    const word = WORDS().find((x) => x.id === w.word)
    check('practice Speaking: a word card as "Repeat after me" (one blank per character, no hanzi on screen, the shared mic, Show text)',
      w.kind === 'word' && w.prompt === 'Repeat after me' && !!word && w.blanks === [...written(word)].length && w.hanzi === 0 && w.record && w.show, JSON.stringify(w))
    // Say it wrong: the word plays after the attempt, the review reveals it, Next rates the card.
    const from = await page.evaluate(() => window.__tl.length)
    await page.$eval('.speak-repeat .sl-record', (b) => b.click())
    await page.waitForSelector('.speak-repeat .sl-recording', { timeout: 8000 })
    await say(page, ['蘋果香蕉西瓜'], true)
    await page.waitForSelector('.speak-repeat .sl-review', { timeout: 20000 })
    const e = await played(page, from)
    check('practice Speaking word Repeat after me: a wrong attempt plays the word after it', !!e && e.k !== 'clip', JSON.stringify(e))
    const rev = await page.evaluate(() => ({ hanzi: document.querySelector('.speak-repeat .st-stimulus .sp-line, .speak-repeat .st-stimulus .st-hanzi')?.textContent ?? '', english: document.querySelector('.speak-repeat .st-english')?.textContent ?? '' }))
    check('practice Speaking word Repeat after me: the review shows the word and its English', rev.hanzi.length > 0 && rev.english.length > 0, JSON.stringify(rev))
    await fitsBoth(page, 'practice word Repeat after me review', '.review > .card', '.next-area .sl-submit', 'speak-repeat-word-result-390-dark')
    await resultRows(page, 'practice word Repeat after me review', '.speak-repeat .sl-review', '.sl-sounds', '.sl-controls')
    await oneTapPractice(page, 'practice word Repeat after me', '.speak-repeat .sl-word')
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-more-practice-word-FAIL.png') }).catch(() => {})
    check('practice Speaking word Repeat after me: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()

  // A sentence as "Read this sentence aloud" (after the word cards, answered here with "Show answer" + Yes).
  page = await openSpeaking(ctx, { word: 'say', sentence: 'read' }, 'SPEAK+PR')
  try {
    for (let i = 0; i < 80; i++) {
      if (await exists(page, '.sentence-card .sl') || await exists(page, '.review-done')) break
      if (await exists(page, '.review .card-front')) {
        await page.evaluate(() => [...document.querySelectorAll('.continue button, .next-area button, button')].find((b) => /Show answer/.test(b.textContent))?.click())
        await page.waitForSelector('.answer-yes', { timeout: 8000 })
        await page.click('.answer-yes')
      }
      await wait(250)
    }
    const r = await page.evaluate(() => {
      const st = document.querySelector('.sentence-card .st-stimulus')
      return { kind: document.querySelector('.sentence-card .sl')?.dataset.kind ?? '', prompt: document.querySelector('.sentence-card .st-prompt')?.textContent ?? '',
        hanzi: st?.querySelector('.ls-line')?.textContent ?? '', pinyin: !!st?.querySelector('[lang="zh-Latn-pinyin"], [lang="zh-Bopo"]'), english: !!st?.querySelector('.st-english'),
        toggle: !!document.querySelector('.sentence-card .sl-pinyin-toggle') }
    })
    check('practice Speaking: a sentence as "Read this sentence aloud" (hanzi only, "Show pinyin")', r.kind === 'read' && r.prompt === 'Read this sentence aloud' && r.hanzi.length >= 2 && !r.pinyin && !r.english && r.toggle, JSON.stringify(r))
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-more-practice-read-FAIL.png') }).catch(() => {})
    check('practice Speaking Read aloud: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()
}

/**
 * One tap, one screen (owner, 2026-12) in Practice -> Speaking: "Say this word out loud" (exercises/Speak.tsx) and a full
 * sentence (exercises/SpeakSentence.tsx). After a recording is judged: the word / line shown once, marked by what was heard;
 * no praise lines; the online-service note behind "?" (and in Settings -> Sound and speech); one screen at 390x750 and
 * 375x667 with "Next →" in view; Try again records again first; ONE press of Next moves on (no Done step).
 */
async function practiceOneTap(ctx) {
  const page = await openSpeaking(ctx, { word: 'say', sentence: 'classic' }, 'SPEAK+P1')
  try {
    // ---- "Say this word out loud" ----
    await page.waitForSelector('.speak-mic[aria-label="Record"]', { timeout: 15000 })
    const wordId = await page.$eval('.card-tags', (e) => e.dataset.word ?? '')
    const w = WORDS().find((x) => x.id === wordId)
    const target = w ? written(w) : ''
    const record = async () => {
      await page.waitForSelector('.speak-mic.mic-on', { timeout: 8000 })
      await say(page, [target], true)
      await page.waitForSelector('.compare', { timeout: 20000 })
      await page.waitForSelector('.next-area .show:not([disabled]), .answer-yes', { timeout: 20000 })
      await wait(300)
    }
    await page.$eval('.speak-mic', (b) => b.click())
    await record()
    const r = await page.evaluate(() => ({
      said: [...document.querySelectorAll('.card .speak-said .sp-ch')].map((e) => e.firstChild?.textContent ?? '').join(''),
      big: !!document.querySelector('.card .card-front .hanzi'), next: document.querySelector('.next-area .show')?.textContent.trim() ?? '',
      result: document.querySelector('.card .sp-row')?.innerText ?? '',
    }))
    check('practice Speak (word): the word is shown once, marked by what was heard, and the score in one row', !!target && r.said === target && !r.big && r.result.length > 0, JSON.stringify({ target, ...r }))
    check('practice Speak (word): no flavour text under the result', !(await flavour(page)), String(await flavour(page)))
    await privacyBehindInfo(page, 'practice Speak (word)')
    // Clear room between the marked characters and the pinyin under them (owner, 2026-12).
    const wordGap = await page.evaluate(() => {
      const above = document.querySelector('.card .card-front')?.lastElementChild
      const reading = document.querySelector('.card .card-back .reading, .card .card-back [lang="zh-Latn-pinyin"]')
      return above && reading ? Math.round((reading.getBoundingClientRect().top - above.getBoundingClientRect().bottom) * 10) / 10 : null
    })
    check('practice Speak (word): at least 6 px between the marked characters and the pinyin', wordGap !== null && wordGap >= 6, String(wordGap))
    await fitsBoth(page, 'practice Speak result (word)', '.review > .card', '.next-area .show', 'speak-practice-word-result-390-dark')
    await resultRows(page, 'practice Speak result (word)', '.review > .card', '.speak-sounds', '.compare')
    // Try again records again before anything is graded.
    await page.evaluate(() => [...document.querySelectorAll('.compare button')].find((x) => x.textContent.includes('Try again')).click())
    const again = await page.waitForSelector('.speak-mic.mic-on', { timeout: 8000 }).then(() => true, () => false)
    check('practice Speak (word): Try again records again (nothing graded yet)', again)
    await record()
    await oneTapPractice(page, 'practice Speak (word)', '.compare')

    // ---- a full sentence after the word cards ----
    for (let i = 0; i < 80; i++) {
      if (await exists(page, '.sentence-card .sl') || await exists(page, '.review-done')) break
      if (await exists(page, '.review .card-front') && !(await exists(page, '.compare'))) {
        await page.evaluate(() => [...document.querySelectorAll('.continue button, .next-area button, button')].find((b) => /Show answer/.test(b.textContent))?.click())
        await page.waitForSelector('.answer-yes', { timeout: 8000 })
        await page.click('.answer-yes')
      }
      await wait(250)
    }
    await page.waitForSelector('.sentence-card .sl-record', { timeout: 10000 })
    const lineText = await page.$eval('.sentence-card .st-stimulus .st-hanzi', (e) => e.textContent)
    await page.$eval('.sentence-card .sl-record', (b) => b.click())
    await page.waitForSelector('.sentence-card .sl-recording', { timeout: 8000 })
    await say(page, [lineText], true)
    await page.waitForSelector('.sentence-card .sl-review', { timeout: 20000 })
    await wait(300)
    const sr = await page.evaluate(() => ({
      said: [...document.querySelectorAll('.sentence-card .st-stimulus .sp-ch')].length, inCard: !!document.querySelector('.sentence-card .sl-submit'),
      next: document.querySelector('.next-area .sl-submit')?.textContent.trim() ?? '',
    }))
    check('practice sentence: the line marked by what was heard, "Next →" under the card (not in it)', sr.said >= 4 && !sr.inCard && sr.next === 'Next →', JSON.stringify({ lineText, ...sr }))
    check('practice sentence: no flavour text under the result', !(await flavour(page)), String(await flavour(page)))
    await fitsBoth(page, 'practice sentence result', '.review > .card', '.next-area .sl-submit', 'speak-practice-sentence-result-390-dark')
    await resultRows(page, 'practice sentence result', '.sentence-card .sl-review', '.sl-sounds', '.sl-controls')
    await oneTapPractice(page, 'practice sentence', '.sentence-card .sl-review')

    // The privacy note stays discoverable in Settings -> Sound and speech.
    await page.goto(env.base + '/', { waitUntil: 'load' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await openSettings(page, 'Sound and speech')
    const note = await page.$eval('[data-testid=speech-privacy]', (e) => e.textContent).catch(() => '')
    check('Settings -> Sound and speech says speech recognition is done by the browser\'s online service', /online service/.test(note), note)
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-more-practice-onetap-FAIL.png') }).catch(() => {})
    check('practice Speaking one tap: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()
}

/** Probe: the colour of a CSS variable in the page (as computed for `color`). */
const varColour = (page, name, sel) => page.evaluate((name, sel) => {
  const host = document.querySelector(sel) ?? document.body
  const p = document.createElement('span'); p.style.color = `var(${name})`; host.appendChild(p)
  const c = getComputedStyle(p).color; p.remove(); return c
}, name, sel)

/**
 * One mark per character for sound AND tone (owner, 2026-12; lib/speech/marks.ts): on "Read this sentence aloud" with a
 * recognition that drops one character and writes a sound-alike for another, and a fake voice whose pitch moves (so some
 * tones get tips): green ✓ / amber ≈ / red ✗ marks in the app's right / close / wrong colours, the tone chips in the
 * same colours (a tip chip's character is amber), the key explains the three, no "Perfect!" next to amber marks, clear
 * room between the marked characters and the pinyin, still one screen at 390x750 and 375x667; a dark screenshot.
 */
async function mixedMarks(T, line, readStep, sounds) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'SPEAK+MARKS' })
  await installSpeech(page, {}, { pitch: true })
  await recordTimeline(page)
  try {
    const han = [...line.hanzi].filter((c) => HAN.test(c))
    const alike = soundAlikeOf(han.join(''), sounds)
    const swapped = alike ? [...alike].findIndex((c, i) => c !== han[i]) : -1
    const drop = swapped === 0 ? 1 : 0
    const said = [...(alike ?? han.join(''))].filter((_, i) => i !== drop).join('')
    check('marks setup: the line has a sound-alike to say', swapped >= 0, JSON.stringify({ line: line.hanzi, alike }))
    const step = { ...readStep, id: 'speak-line:e2e-marks' }
    await injectSteps(page, T, [step])
    await page.waitForSelector('.sl-record', { timeout: 10000 })
    await page.$eval('.sl-record', (b) => b.click())
    await page.waitForSelector('.sl-recording', { timeout: 8000 })
    await wait(2600) // let the fake voice say its syllables
    await say(page, [said], true)
    await page.waitForSelector('.sl-review', { timeout: 20000 })
    await page.waitForFunction(() => !!document.querySelector('.sl-review .tone-chart, .sl-review .note'), { timeout: 15000 }).catch(() => {})
    await wait(300)
    const colours = {}
    for (const [k, v] of [['good', '--good'], ['hard', '--hard'], ['again', '--again'], ['muted', '--muted']]) colours[k] = await varColour(page, v, '.sp-line')
    const r = await page.evaluate(() => ({
      chars: [...document.querySelectorAll('.st-stimulus .sp-line .sp-ch')].map((e) => ({ ch: e.firstChild?.textContent ?? '', mark: e.dataset.mark, reason: e.dataset.reason, shape: e.querySelector('.sp-mark')?.textContent ?? '', colour: getComputedStyle(e).color, line: getComputedStyle(e).textDecorationStyle })),
      chips: [...document.querySelectorAll('.tone-verdict .chip')].map((c) => ({ kind: [...c.classList].find((k) => k !== 'chip'), text: c.querySelector('[aria-hidden]')?.textContent ?? c.textContent, colour: getComputedStyle(c).color })),
      key: [...document.querySelectorAll('.st-stimulus .sp-key > span')].map((s) => ({ text: s.textContent, colour: getComputedStyle(s.querySelector('b')).color })),
      perfect: !!document.querySelector('.ls-perfect'), tier: document.querySelector('.sl-review')?.dataset.tier ?? '',
      score: document.querySelector('.sp-row')?.innerText ?? '',
    }))
    console.log('   marks:', JSON.stringify({ said, chars: r.chars.map((c) => c.ch + c.shape + (c.reason ?? '')).join(' '), chips: r.chips.map((c) => c.kind + c.text).join(' '), tier: r.tier }))
    const by = (m) => r.chars.filter((c) => c.mark === m)
    const shapeOf = { good: '✓', close: '≈', bad: '✗' }
    const colourOf = { good: colours.good, close: colours.hard, bad: colours.again }
    const lineOf = { good: 'solid', close: 'dashed', bad: 'wavy' }
    check('marks: a mixed result has green, amber and red characters (the dropped one red, the sound-alike not green)',
      by('good').length >= 1 && by('close').length >= 1 && by('bad').length >= 1 && r.chars[drop]?.mark === 'bad' && r.chars[swapped]?.mark !== 'good', JSON.stringify(r.chars))
    check('marks: each mark has its own shape (✓ ≈ ✗), colour (right / close / wrong) and underline (solid / dashed / wavy)',
      r.chars.length > 0 && r.chars.every((c) => c.shape === shapeOf[c.mark] && c.colour === colourOf[c.mark] && c.line === lineOf[c.mark]), JSON.stringify({ colours, chars: r.chars }))
    const kindColour = { ok: colours.good, tip: colours.hard, close: colours.hard, bad: colours.again, skip: colours.muted }
    check('marks: the tone chips use the same colours (✓ green, ~ / ≈ amber, ✗ red, · grey)', r.chips.length > 0 && r.chips.every((c) => c.colour === kindColour[c.kind]), JSON.stringify({ colours, chips: r.chips }))
    const tips = r.chips.map((c, i) => (c.kind === 'tip' || c.kind === 'close' ? i : -1)).filter((i) => i >= 0)
    check('marks: the moving fake voice gets some tone tips, and a character whose tone got a tip is never green',
      tips.length >= 1 && (r.chips.length !== r.chars.length || tips.every((i) => r.chars[i].mark !== 'good')), JSON.stringify({ tips, chars: r.chars.map((c) => c.mark) }))
    check('marks: the key explains green / amber / red with the same shapes and colours',
      // Amber also covers a tone the pitch check could not measure (owner, 2026-12): "≈ close or unclear" (was "≈ close").
      r.key.length === 3 && r.key[0].text === '✓ right' && r.key[1].text === '≈ close or unclear' && r.key[2].text === '✗ not heard or wrong tone'
      && r.key[0].colour === colours.good && r.key[1].colour === colours.hard && r.key[2].colour === colours.again, JSON.stringify(r.key))
    check('marks: no "Perfect!" next to amber or red marks', !r.perfect && r.tier !== 'perfect', JSON.stringify({ tier: r.tier, score: r.score }))
    // Room between the marked characters (and their key) and the pinyin under them.
    const vp = page.viewport()
    for (const [width, height] of [[390, 750], [375, 667]]) {
      await page.setViewport({ ...vp, width, height })
      await wait(300)
      const gap = await page.evaluate(() => {
        const said = document.querySelector('.st-stimulus .sl-said')
        const kids = said ? [...said.children] : []
        const reading = kids.at(-1)
        const above = kids.at(-2)
        if (!reading || !above) return null
        return Math.round((reading.getBoundingClientRect().top - above.getBoundingClientRect().bottom) * 10) / 10
      })
      check(`marks: at least 6 px between the marked characters (and their key) and the pinyin (${width}x${height})`, gap !== null && gap >= 6, String(gap))
      // The key stays one line (its three entries share a top).
      const keyTops = await page.evaluate(() => [...document.querySelectorAll('.st-stimulus .sp-key > span')].map((s) => Math.round(s.getBoundingClientRect().top)))
      check(`marks: the key is one line (${width}x${height})`, keyTops.length === 3 && new Set(keyTops).size === 1, JSON.stringify(keyTops))
    }
    await page.setViewport(vp)
    await wait(200)
    await fitsBoth(page, 'marks: "Read this sentence aloud" result with mixed marks', '.gl-body', '.gl-footer .sl-submit', 'speak-mixed-marks-390-dark')
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-mixed-marks-FAIL.png') }).catch(() => {})
    check('speaking marks: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()
  await ctx.close()
}

/**
 * A tone the pitch check could not measure (owner, 2026-12, "Amber is good"): the line said exactly as written, by a
 * voice far too short for its syllables (installSpeech 'blip'), so the pitch analysis runs but leaves tones unmeasured
 * (grey "·" chips). Each such character the recogniser heard is amber ≈ ("tone not measured"), never green, and the
 * result is not "Perfect!".
 */
async function unclearMarks(T, line, readStep) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'SPEAK+UNCLEAR' })
  await installSpeech(page, {}, { pitch: 'blip' })
  try {
    await injectSteps(page, T, [{ ...readStep, id: 'speak-line:e2e-unclear' }])
    await page.waitForSelector('.sl-record', { timeout: 10000 })
    await page.$eval('.sl-record', (b) => b.click())
    await page.waitForSelector('.sl-recording', { timeout: 8000 })
    await wait(300)
    await say(page, [line.hanzi], true)
    await page.waitForSelector('.sl-review', { timeout: 20000 })
    await page.waitForFunction(() => !!document.querySelector('.sl-review .tone-chart, .sl-review .note'), { timeout: 15000 }).catch(() => {})
    await wait(300)
    const amber = await varColour(page, '--hard', '.sp-line')
    const r = await page.evaluate(() => ({
      chars: [...document.querySelectorAll('.st-stimulus .sp-line .sp-ch')].map((e) => ({ ch: e.firstChild?.textContent ?? '', status: [...e.classList].find((k) => /^sp-(heard|sound-alike|missed)$/.test(k)) ?? '', mark: e.dataset.mark, reason: e.dataset.reason, shape: e.querySelector('.sp-mark')?.textContent ?? '', sr: e.querySelector('.sp-sr')?.textContent ?? '', colour: getComputedStyle(e).color })),
      chips: [...document.querySelectorAll('.tone-verdict .chip')].map((c) => ({ kind: [...c.classList].find((k) => k !== 'chip'), text: c.getAttribute('title') ?? c.textContent })),
      perfect: !!document.querySelector('.ls-perfect'), tier: document.querySelector('.sl-review')?.dataset.tier ?? '',
    }))
    console.log('   unclear:', JSON.stringify({ chars: r.chars.map((c) => c.ch + c.shape + (c.reason ?? '')).join(' '), chips: r.chips.map((c) => c.kind + ':' + c.text).join(' '), tier: r.tier }))
    // Characters and syllables pair one to one on this line (no digits), so chip i is character i's tone.
    const unclear = r.chips.map((c, i) => (c.kind === 'skip' && /unclear/.test(c.text) ? i : -1)).filter((i) => i >= 0 && r.chars[i]?.status === 'sp-heard')
    check('unclear tone: the short voice leaves some heard characters\' tones unmeasured (grey "·" chips)', r.chips.length === r.chars.length && unclear.length >= 1, JSON.stringify(r))
    check('unclear tone: each such character is amber ≈ ("tone not measured"), never green',
      unclear.length >= 1 && unclear.every((i) => r.chars[i].mark === 'close' && r.chars[i].reason === 'tone-unclear' && r.chars[i].shape === '≈' && r.chars[i].colour === amber && /tone not measured/.test(r.chars[i].sr)),
      JSON.stringify({ amber, unclear, chars: r.chars }))
    check('unclear tone: no "Perfect!" while a tone is unmeasured', !r.perfect && r.tier !== 'perfect', JSON.stringify({ tier: r.tier }))
  } catch (e) {
    await page.screenshot({ path: resolve(ARTIFACTS, 'speak-unclear-marks-FAIL.png') }).catch(() => {})
    check('speaking unclear tone: the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await page.close()
  await ctx.close()
}
