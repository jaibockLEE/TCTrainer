// The newer speaking questions (owner, 2026-12, after Duolingo), run by the mic suite with a fake microphone and a
// CONTROLLABLE fake speech recogniser (window.__say(alternatives, final) hands the page one interim or final result):
//   A. live words on a classic speak-line: the characters heard so far light up while recording (never "missed" before the end);
//   B. "Repeat after me": the line hidden as word blanks that fill in live, the review/sheet reveal it ("Great job saying:"),
//      and "Show text (no XP)" makes that answer earn no XP;
//   C. "Say it in Chinese": a stack of five cards (two peeking behind, shrinking; the card keeps its exact size when it turns
//      over): right; close, skip and wrong each go to the back ("We'll come back to this one"); right; then the three come
//      back: right (2nd try), skip (missed), wrong (missed); the summary, one recognition session for the whole round, no
//      heart lost, and the word played after EVERY attempt (first misses and comebacks included); then a perfect round of three.
//   The shared microphone button (components/MicButton.tsx) on the speak-lines, "Record" / "Stop recording", and the line
//   played after every recording.
// Plus the Chinese interface (prompts), 320 px without horizontal overflow, and screenshots at 390 dark into e2e/artifacts.
// The steps are put in front of a real saved run of the target lesson (the resume path), so no long lesson is played.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, ARTIFACTS, check, env, errors, exists, guidedUp, loadLessonJson, nap, newPage, openLessonPage, overflow, putStore, readStore, seedReturning, setScheme, studyTab, wait } from './harness.mjs'
import { recordTimeline } from './answeraudio.mjs'

const HAN = /[㐀-鿿]/

/** Fake microphone (a tone that "speaks" ~1.3 s every 4 s, so the app's voice detection ends a recording) and a recogniser driven by the test. */
export function installSpeech(page, settings = {}) {
  return page.evaluateOnNewDocument((settings) => {
    try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), voiceWordCheck: true, ...settings })) } catch { /* ignore */ }
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext()
      await ac.resume().catch(() => {})
      const osc = ac.createOscillator(); osc.frequency.value = 180
      const gain = ac.createGain(); const dest = ac.createMediaStreamDestination()
      osc.connect(gain); gain.connect(dest); osc.start()
      const t = ac.currentTime
      gain.gain.setValueAtTime(0, t)
      for (let k = 0; k < 75; k++) { gain.gain.setValueAtTime(0.3, t + 0.3 + k * 4); gain.gain.setValueAtTime(0, t + 1.6 + k * 4) }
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
  }, settings)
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

/** Records, says `interim` then `final`, and waits for the review. Returns what showed while recording. */
async function speakLine(page, interim, final) {
  await page.waitForSelector('.sl-record', { timeout: 10000 })
  const idle = await page.$eval('.sl-record', (b) => ({ shared: b.classList.contains('mic-btn'), label: b.getAttribute('aria-label'), h: b.getBoundingClientRect().height }))
  await page.$eval('.sl-record', (b) => b.click())
  await page.waitForSelector('.sl-recording', { timeout: 8000 })
  await nap(page, 100, 200)
  const on = await page.$eval('.sl-recording .mic-btn', (b) => ({ label: b.getAttribute('aria-label'), bars: b.querySelectorAll('.mic-bars i').length }))
  await say(page, [interim], false)
  await page.waitForFunction(() => document.querySelectorAll('.st-stimulus .ls-lit').length > 0, { timeout: 4000 }).catch(() => {})
  const live = await page.evaluate(() => ({
    recording: !!document.querySelector('.sl-recording'),
    lit: document.querySelectorAll('.st-stimulus .ls-lit').length,
    missed: document.querySelectorAll('.sp-missed').length,
    full: Number(document.querySelector('.ls-hidden')?.dataset.full ?? -1),
    blanks: Number(document.querySelector('.ls-hidden')?.dataset.blanks ?? -1),
    wave: !!document.querySelector('.sl-recording .mic-btn.mic-on .mic-bars'),
    status: document.querySelector('.sp-sr[role=status]')?.textContent ?? '',
  }))
  return {
    live, button: { idle, on },
    /** Says the final words, waits for the review, and returns the line's audio played after the attempt (or null). */
    finish: async () => {
      const from = await page.evaluate(() => window.__tl.length)
      await say(page, [final], true)
      await page.waitForSelector('.sl-review', { timeout: 20000 })
      return played(page, from)
    },
  }
}

/** The first speech (a word recording, a lesson clip or the computer voice) logged since `from`, waiting up to 4 s. */
async function played(page, from) {
  await page.waitForFunction((i) => window.__tl.slice(i).some((e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts'), { timeout: 4000 }, from).catch(() => {})
  return page.evaluate((i) => window.__tl.slice(i).find((e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts') ?? null, from)
}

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
  const hanziOf = (s) => [...s].filter((c) => HAN.test(c)).join('')
  const firstWord = line.segs.find((s) => !isPunct(s.h)).h

  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'SPEAK+' })
  await installSpeech(page)
  await recordTimeline(page)
  try {
    await injectSteps(page, T, [classic, hidden, reveal, round, perfectRound])

    // ---- A. live words on a classic speak-line ----
    const a = await speakLine(page, hanziOf(line.hanzi).slice(0, 2), line.hanzi)
    check('A live words: while recording, the characters heard so far light up (2), none is marked missed', a.live.recording && a.live.lit >= 2 && a.live.missed === 0, JSON.stringify(a.live))
    check('A live words: the microphone button shows moving level bars while recording', a.live.wave, JSON.stringify(a.live))
    check('A live words: screen readers hear how many characters were heard', /2 of \d+ characters heard/.test(a.live.status), a.live.status)
    check('A speak-line: the shared microphone button, "Record" then "Stop recording" with five level bars, 44 px+',
      a.button.idle.shared && a.button.idle.label === 'Record' && a.button.idle.h >= 44 && a.button.on.label === 'Stop recording' && a.button.on.bars === 5, JSON.stringify(a.button))
    await darkShot(page, 'speak-mic-button-390-dark')
    const aPlayed = await a.finish()
    check('A speak-line: the line is played once the attempt is judged', !!aPlayed, JSON.stringify(aPlayed))
    const aRev = await page.evaluate(() => ({ tier: document.querySelector('.sl-review')?.dataset.tier ?? '', heard: document.querySelectorAll('.sp-heard').length, perfect: document.querySelector('.ls-perfect')?.textContent ?? '' }))
    check('A live words: the final check is unchanged (every character heard) and the verdict is a pass or Perfect', aRev.heard >= 5 && /perfect|pass/.test(aRev.tier), JSON.stringify(aRev))
    await page.$eval('.sl-submit', (b) => b.click())
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    const aSheet = await page.evaluate(() => ({ title: document.querySelector('.gl-sheet-title')?.textContent ?? '', said: document.querySelector('.gl-said-title')?.textContent ?? '', line: document.querySelector('.gl-said .st-hanzi')?.textContent ?? '' }))
    check('A: the sheet says "Nice! You said:" with the line', /Correct/.test(aSheet.title) && aSheet.said === 'Nice! You said:' && aSheet.line === line.hanzi, JSON.stringify(aSheet))
    await wait(300)
    await page.$eval('.gl-sheet .gl-continue', (b) => b.click())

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
    await darkShot(page, 'speak-repeat-mid-390-dark')
    check('B Repeat after me: the same shared microphone button', b.button.idle.shared && b.button.on.label === 'Stop recording', JSON.stringify(b.button))
    const bPlayed = await b.finish()
    check('B Repeat after me: the line is played once the attempt is judged', !!bPlayed, JSON.stringify(bPlayed))
    const bRev = await page.evaluate(() => ({ english: !!document.querySelector('.st-stimulus .st-english'), hidden: !!document.querySelector('.ls-hidden'), line: document.querySelector('.st-stimulus .st-hanzi')?.textContent ?? '' }))
    check('B Repeat after me: the review reveals the line and its English', bRev.english && !bRev.hidden && bRev.line.length > 0, JSON.stringify(bRev))
    await page.$eval('.sl-submit', (x) => x.click())
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    const bSheet = await page.evaluate(() => ({ title: document.querySelector('.gl-sheet-title')?.textContent ?? '', said: document.querySelector('.gl-said-title')?.textContent ?? '', en: document.querySelector('.gl-said-en')?.textContent ?? '', pinyin: !!document.querySelector('.gl-said .reading, .gl-said ruby, .gl-said .st-hr') }))
    check('B Repeat after me: the sheet says "Great job saying:" with the line, its reading and English', /Correct/.test(bSheet.title) && bSheet.said === 'Great job saying:' && bSheet.en === line.english && bSheet.pinyin, JSON.stringify(bSheet))
    const bRes = await lastResult(page, T, hidden.id)
    check('B Repeat after me: a pass without showing the text earns XP', bRes && bRes.stepId === hidden.id && bRes.xp > 0 && !bRes.hintsUsed, JSON.stringify(bRes))
    await wait(300)
    await page.$eval('.gl-sheet .gl-continue', (x) => x.click())

    // ---- B2. Show text (no XP) ----
    await page.waitForSelector('[data-testid=show-text]', { timeout: 8000 })
    await page.$eval('[data-testid=show-text]', (x) => x.click())
    const shown = await page.evaluate(() => ({ text: document.querySelector('.st-stimulus .ls-revealed')?.textContent ?? '', note: document.querySelector('.sl-revealed')?.textContent ?? '' }))
    check('B Show text: the line is revealed with the "no XP" note', shown.text === line.hanzi && /no XP/.test(shown.note), JSON.stringify(shown))
    const b2 = await speakLine(page, firstWord, line.hanzi)
    await b2.finish()
    await page.$eval('.sl-submit', (x) => x.click())
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
    await wait(300)
    const b2Res = await lastResult(page, T, reveal.id)
    check('B Show text: the answer is graded but earns no XP (hint used)', b2Res && b2Res.stepId === reveal.id && b2Res.xp === 0 && b2Res.hintsUsed === true, JSON.stringify(b2Res))
    await page.$eval('.gl-sheet .gl-continue', (x) => x.click())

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
    /** The card's and both faces' sizes (the faces measured when flat: the front before turning, the back once turned). */
    const sizes = () => page.evaluate(() => {
      const r = (sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b ? [Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10] : null }
      return { card: r('.sw-card'), front: r('.sw-card .sw-front'), back: r('.sw-card .sw-back') }
    })
    const startsBefore = await page.evaluate(() => window.__speechStarts)
    const c0 = await card()
    check('C round: "Say it in Chinese", the first card shows the English, nothing turned', c0.prompt === 'Say it in Chinese' && c0.english === round.words[0].english && !c0.turned && c0.index === 0, JSON.stringify(c0))
    check('C stack: five cards, two peeking out behind the one on top', c0.left === 5 && c0.peeks === 2, JSON.stringify(c0))
    check('C round: one skip only (the "↻ Skip" next to the microphone, no "Skip this one" link)', c0.skips === 1 && c0.links === 0, JSON.stringify(c0))
    const before = await sizes()
    await page.$eval('.sw-mic', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw-mic')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 })
    const micOn = await page.$eval('.sw-mic', (b) => ({ shared: b.classList.contains('mic-btn'), bars: b.querySelector('.mic-bars')?.dataset.live ?? '' }))
    check('C round: the microphone is the shared button, bouncing bars while listening', micOn.shared && micOn.bars === 'bounce', JSON.stringify(micOn))
    let from = await mark()
    await say(page, round.words[0].hanzi)
    await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })
    await wait(550) // the turn is over
    const after = await sizes()
    const same = (a, b) => !!a && !!b && Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1
    check('C card size: identical before and after it turns over (card, front face = back face)', same(before.card, after.card) && same(before.front, after.back) && same(before.card, before.front), JSON.stringify({ before, after }))
    const c1 = await card()
    check('C card 1 (said right): turns over green, "Right!"', c1.right && c1.mark === 'Right!' && /Right!/.test(c1.status), JSON.stringify(c1))
    await darkShot(page, 'speak-words-flipped-390-dark')
    await wordPlayed(from, 'card 1 (right)')

    await nextCard(1)
    from = await mark()
    await say(page, near ?? 'mmm不對')
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    const c2a = await card()
    check(`C card 2 (${near ? 'sound-alike' : 'wrong'} first): amber, not turned, "${near ? 'Almost! ' : ''}We'll come back to this one", to the back of the stack`,
      c2a.later && !c2a.turned && (near ? /^Almost! We'll come back to this one/.test(c2a.status) : /^We'll come back to this one/.test(c2a.status)) && c2a.left === 5, JSON.stringify(c2a))
    await wordPlayed(from, 'card 2 (first miss, goes to the back)')

    await nextCard(2)
    await darkShot(page, 'speak-words-stack-390-dark')
    from = await mark()
    await page.$eval('.sw-skip', (x) => x.click())
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    const c3 = await card()
    check('C card 3 (skipped first): not turned, "We\'ll come back to this one"', c3.later && !c3.turned && /^We'll come back to this one/.test(c3.status), JSON.stringify(c3))
    await wordPlayed(from, 'card 3 (skipped, goes to the back)')

    await nextCard(3)
    from = await mark()
    await say(page, '蘋果香蕉')
    await page.waitForFunction(() => document.querySelector('.sw')?.dataset.phase === 'later', { timeout: 3000 })
    await wordPlayed(from, 'card 4 (wrong first, goes to the back)')

    await nextCard(4)
    await say(page, round.words[4].hanzi)
    await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })

    // The three missed words come back, in the order they were missed; this attempt decides.
    await nextCard(1, true)
    const back1 = await card()
    check('C comeback: card 2 is back after the others ("Back for one more try"), the stack has shrunk to 3', back1.english === round.words[1].english && back1.count === 'Back for one more try' && back1.left === 3 && back1.peeks === 2, JSON.stringify(back1))
    from = await mark()
    await say(page, round.words[1].hanzi)
    await page.waitForSelector('.sw-card.sw-turned.sw-right', { timeout: 3000 })
    const cb1 = await card()
    check('C comeback card 2 (right): turns green with "2nd try"', cb1.right && /2nd try/.test(cb1.mark), JSON.stringify(cb1))
    await wordPlayed(from, 'comeback card 2 (right)')

    await nextCard(2, true)
    from = await mark()
    await page.$eval('.sw-skip', (x) => x.click())
    await page.waitForSelector('.sw-card.sw-turned.sw-miss', { timeout: 3000 })
    const cb2 = await card()
    check('C comeback card 3 (skipped again): turns over with the answer, "Skipped", one card peeking', cb2.miss && cb2.mark === 'Skipped' && cb2.peeks === 1, JSON.stringify(cb2))
    await wordPlayed(from, 'comeback card 3 (skipped)')

    await nextCard(3, true)
    const b3pre = await card()
    check('C stack: the last card has nothing behind it', b3pre.left === 1 && b3pre.peeks === 0, JSON.stringify(b3pre))
    from = await mark()
    await say(page, '蘋果香蕉')
    await page.waitForSelector('.sw-card.sw-turned.sw-miss', { timeout: 3000 })
    const cb3 = await card()
    check('C comeback card 4 (wrong again): missed', cb3.miss && cb3.mark === 'Missed', JSON.stringify(cb3))
    await wordPlayed(from, 'comeback card 4 (wrong)')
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

  // ---- Chinese interface, 320 px ----
  const zh = await newPage(ctx, { width: 320, height: 640, tag: 'SPEAK+ZH' })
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
  } catch (e) {
    await zh.screenshot({ path: resolve(ARTIFACTS, 'speak-more-zh-FAIL.png') }).catch(() => {})
    check('speaking (Chinese): the flow ran to the end', false, String(e?.stack ?? e).slice(0, 600))
  }
  await zh.close()

  // ---- Practice: the Speaking drill asks new words as a round ----
  // (its own context: the Chinese page above switched this one's interface language)
  const pctx = await env.browser.createBrowserContext()
  await practiceRound(pctx)
  await pctx.close()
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
