// Full-sentence practice in the standalone Speaking exercise: word cards first, then dialogue lines from the
// ticked lessons (the guided lesson's speak-line machinery), with the fake microphone / fake recogniser of the
// lesson suite (headless Chromium has neither). Checks the wiring: the sentence follows the words, per-character
// marks and a verdict render, the day's 'speaking' answers rise by one, the line history is stored, the setting
// turns sentences off, layout at 390 and 320 in light and dark, and no console errors.
import { resolve } from 'node:path'
import { ARTIFACTS, check, clickText, dbDump, env, exists, newPage, readStep, seedReturning, text, wait } from './harness.mjs'
import { installFakeSpeech } from './lesson.mjs'
import { checkFits } from './overflow.mjs'

const HISTORY_KEY = 'tctrainer.sentences'
const snap = (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `sentences-${name}.png`) })
const speakingAnswers = async (page) => {
  const d = await dbDump(page)
  return (d.days ?? []).reduce((n, day) => n + (day.answers?.speaking ?? 0), 0)
}
/** Taps an element by its position in the VISUAL viewport (the mobile-emulated page can leave it offset from the layout one; see lesson.mjs). */
async function tap(page, sel) {
  await page.$eval(sel, (e) => e.scrollIntoView({ block: 'center' }))
  await wait(200)
  const at = await page.$eval(sel, (e) => { const v = window.visualViewport; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2 - v.offsetLeft, y: r.y + r.height / 2 - v.offsetTop } })
  await page.mouse.click(at.x, at.y)
}

/**
 * The combo badge in practice: five right sentences in a row show "🔥 5 in a row!" at 320px. Several lessons of the target's
 * book are ticked, so the set has enough sentences (one lesson can offer fewer than five); fresh storage.
 */
async function comboRun() {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { width: 320, height: 640, scheme: 'dark', tag: 'SB-combo' })
  const lessons = [env.target.id, ...env.index.filter((l) => l.id !== env.target.id && l.book === env.target.book).map((l) => l.id)].slice(0, 4)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: lessons, autoplay: false })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page)
  await page.waitForSelector('.exercise-list')
  await clickText(page, 'Sentences', '.exercise')
  await page.waitForSelector('.sb .gl-step .st', { timeout: 15000 })
  let streak = 0
  let badge = null
  const seen = []
  for (let k = 0; k < 8 && streak < 5; k++) {
    if (k > 0) {
      await wait(300)
      await clickText(page, 'Continue', '.gl-sheet .gl-continue')
      await page.waitForFunction(() => document.querySelector('.sb .gl-step .st, .review-done'), { timeout: 8000 })
      if (await exists(page, '.review-done')) break
    }
    const s = await readStep(page)
    await placeTiles(page, answerOrder(s))
    await tap(page, '.gl-footer .primary')
    await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
    const right = /Correct/.test((await text(page, '.gl-sheet-title')) ?? '')
    streak = right ? streak + 1 : 0
    badge = await page.evaluate(() => {
      const b = document.querySelector('[data-testid=combo-badge]'); if (!b) return null
      const r = b.getBoundingClientRect(); const x = document.querySelector('.gl-exit')?.getBoundingClientRect()
      return { n: Number(b.dataset.combo), text: b.textContent.trim(), live: document.querySelector('[data-testid=combo-live]')?.textContent ?? '', left: r.left, right: r.right, bottom: r.bottom, exitRight: x?.right ?? 0, exitTop: x?.top ?? 0, iw: innerWidth, sw: document.documentElement.scrollWidth, pointer: getComputedStyle(b).pointerEvents }
    })
    seen.push({ right, badge: badge?.n ?? null })
    if (streak < 5 && badge) break
  }
  check('Sentences: no combo badge before five right in a row', seen.slice(0, -1).every((x) => x.badge === null), JSON.stringify(seen))
  check('Sentences: five right in a row shows "🔥 5 in a row!" (announced), clear of the exit button, inside a 320px screen, taking no taps',
    streak === 5 && !!badge && badge.n === 5 && badge.text === '🔥 5 in a row!' && badge.live === '5 in a row!' && (badge.left >= badge.exitRight || badge.bottom <= badge.exitTop) && badge.right <= badge.iw && badge.sw <= badge.iw && badge.pointer === 'none',
    JSON.stringify({ streak, badge, seen, lessons }))
  await snap(page, 'build-dark-320-combo')
  await page.close()
  await ctx.close()
}

/** Bank indexes that spell the answer in order (a repeated tile text takes the next unused copy). */
function answerOrder(step) {
  const used = new Set()
  return step.answer.map((seg) => {
    const i = step.bank.findIndex((b, k) => !used.has(k) && b.h === seg.h)
    used.add(i)
    return i
  })
}
/** Taps bank tiles by their index in the bank (the bank keeps its order; used tiles stay in place, disabled). */
async function placeTiles(page, indexes) {
  for (const i of indexes) {
    const sel = `[aria-label="Word bank"] > :nth-child(${i + 1})`
    await tap(page, sel)
    await wait(80)
  }
}

async function open(ctx, { width = 390, scheme = 'light', settings = {}, tag }) {
  const page = await newPage(ctx, { width, scheme, tag })
  await installFakeSpeech(page, { recognizer: true })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: [env.target.id], autoplay: false, ...settings })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page) // a first-time user does not see the skill drills yet
  await page.waitForSelector('.exercise-list')
  await page.waitForFunction(() => [...document.querySelectorAll('.exercise')].every((b) => !b.disabled), { timeout: 15000 })
  await clickText(page, 'Speaking', '.exercise')
  await page.waitForSelector('.review', { timeout: 10000 })
  return page
}

/** Answers word cards ("I said it right") until the sentence screen or the end of the session. Returns the word cards answered. */
async function throughWords(page) {
  let words = 0
  for (let i = 0; i < 60; i++) {
    if (await exists(page, '.sentence-card .sl') || await exists(page, '.review-done')) break
    if (await exists(page, '.review .card-front')) {
      if (await exists(page, '.continue .show')) { await clickText(page, 'Show answer', '.continue .show') }
      await page.waitForSelector('.answer-yes', { timeout: 8000 })
      await page.click('.answer-yes')
      words++
    }
    await wait(250)
  }
  return words
}

/** Speaks the line (first half, second half) and waits for the review. */
async function speak(page) {
  const hanzi = await page.evaluate(() => document.querySelector('.sl .gl-hanzi, .sl [lang="zh-TW"]')?.textContent ?? '')
  const chars = [...hanzi].filter((c) => /[㐀-鿿]/.test(c))
  const half = Math.ceil(chars.length / 2)
  await page.evaluate((s) => { window.__speechScript = s }, [chars.slice(0, half).join(''), chars.slice(half).join('')].filter(Boolean))
  await (await page.$('.sl-record')).click()
  await page.waitForSelector('.sl-review', { timeout: 25000 })
  await page.waitForSelector('.sp-line', { timeout: 6000 })
  await wait(400)
  return chars.length
}

export async function sentences() {
  console.log('\n== Speaking: full sentences after the word cards ==')
  const ctx = await env.browser.createBrowserContext()

  // ---- main run: 390, light ----------------------------------------------------------------
  let page = await open(ctx, { tag: 'SN' })
  const words = await throughWords(page)
  check('Speaking session runs the word cards first', words > 0, `words=${words}`)
  check('a sentence item follows the word cards', await exists(page, '.sentence-card .sl'))
  const tag = await text(page, '.card-tags')
  check('sentence item is tagged as a sentence with its lesson', /sentence/.test(tag ?? '') && /Book \d+ · Lesson \d+/.test(tag ?? ''), tag ?? '')
  const shown = await page.evaluate(() => ({
    hanzi: document.querySelector('.sl [lang="zh-TW"]')?.textContent ?? '', english: document.querySelector('.st-english')?.textContent ?? '',
    play: document.querySelectorAll('.sl-listen button').length, skip: !!document.querySelector('.sl-skip'), record: !!document.querySelector('.sl-record'),
  }))
  check('sentence shows hanzi, English, normal + slow audio, Record and Skip', shown.hanzi.length >= 4 && shown.english.length > 0 && shown.play === 2 && shown.skip && shown.record, JSON.stringify(shown))
  await checkFits(check, 'sentence screen fits at 390', page)
  await snap(page, 'light-390-ready')

  const before = await speakingAnswers(page)
  const total = await speak(page)
  const marks = await page.evaluate(() => ({
    ch: document.querySelectorAll('.sp-ch').length, heard: document.querySelectorAll('.sp-ch.sp-heard').length,
    markers: [...document.querySelectorAll('.sp-ch')].filter((e) => e.querySelector('.sp-mark')?.textContent.trim()).length,
    verdict: document.querySelector('.sp-message')?.textContent ?? '', parts: document.querySelector('.sp-parts')?.textContent ?? '',
    live: document.querySelector('.sp-score[role=status] .sp-sr')?.textContent ?? '', tones: !!document.querySelector('.sl-review svg, .sl-review canvas, .sl-review .tone-chart'),
  }))
  check('per-character marks render for every character', marks.ch === total && marks.markers === total && marks.heard === total, JSON.stringify(marks))
  check('combined verdict text renders', marks.verdict.length > 0, JSON.stringify(marks))
  check('the score renders as "Score N · Pass | Almost there | Keep practising" with "Words N · Tones N" and a spoken version',
    /^Score \d{1,3} · (Pass|Almost there|Keep practising)$/.test(marks.verdict) && /^Words \d{1,3} · Tones \d{1,3}$/.test(marks.parts) && /^Score \d{1,3} out of 100\./.test(marks.live), JSON.stringify(marks))
  const submitLabel = await text(page, '.sl-submit')
  check('the commit button says Done at a pass and Keep going below it', submitLabel === (/Pass$/.test(marks.verdict) ? 'Done' : 'Keep going'), `${submitLabel} / ${marks.verdict}`)
  await checkFits(check, 'review fits at 390', page)
  await snap(page, 'light-390-review')

  await tap(page, '.sl-submit')
  await page.waitForSelector('.next-area .show', { timeout: 5000 })
  check('after Done / Keep going the result and a Next button show', /pass|Almost there|Not yet/.test((await text(page, '.next-area')) ?? ''))
  await snap(page, 'light-390-result')
  await tap(page, '.next-area .show')
  await wait(900)
  const after = await speakingAnswers(page)
  check('the day\'s speaking answers rose by exactly one for the sentence', after === before + 1, `before=${before} after=${after}`)
  const hist = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), HISTORY_KEY)
  const entries = Object.entries(hist)
  check('line history stored (one line, one attempt)', entries.length === 1 && entries[0][1].n === 1 && entries[0][1].ok <= 1 && /^\d+-\d+:/.test(entries[0][0]), JSON.stringify(hist))
  const cards = (await dbDump(page)).cards ?? []
  check('no flashcard was created for a sentence', cards.every((c) => /^b\d/.test(c.wordId)), JSON.stringify(cards.filter((c) => !/^b\d/.test(c.wordId)).slice(0, 2)))

  // Another sentence is offered (at least 2 per session): skip it, which records nothing.
  if (await exists(page, '.sentence-card .sl')) {
    await tap(page, '.sl-skip')
    await wait(700)
    check('skipping a sentence records no answer', (await speakingAnswers(page)) === after)
  }
  // Leave any remaining ones.
  for (let i = 0; i < 6 && await exists(page, '.sl-skip'); i++) { await tap(page, '.sl-skip'); await wait(500) }
  await page.waitForSelector('.review-done', { timeout: 8000 })
  const done = await text(page, '.review-done')
  check('All done mentions the sentence', /sentence/.test(done ?? ''), done ?? '')
  const day = ((await dbDump(page)).days ?? []).find((d) => (d.answers?.speaking ?? 0) > 0)
  check('Speaking counts as finished for the day', !!day && day.finished.includes('speaking'), JSON.stringify(day))
  await page.close()

  // ---- layouts: dark 390, light 320, dark 320 ------------------------------------------------
  for (const [width, scheme] of [[390, 'dark'], [320, 'light'], [320, 'dark']]) {
    const vctx = await env.browser.createBrowserContext() // fresh storage: a new day's worth of new words
    page = await open(vctx, { width, scheme, tag: `SN-${scheme}-${width}` })
    await throughWords(page)
    const ok = await exists(page, '.sentence-card .sl')
    check(`sentence screen appears (${scheme} ${width})`, ok)
    if (!ok) { await page.close(); await vctx.close(); continue }
    await checkFits(check, `sentence screen fits at ${width} ${scheme}`, page)
    await snap(page, `${scheme}-${width}-ready`)
    await speak(page)
    await checkFits(check, `review fits at ${width} ${scheme}`, page)
    await page.evaluate(() => window.scrollTo(0, 0))
    await snap(page, `${scheme}-${width}-review`)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await snap(page, `${scheme}-${width}-review-bottom`)
    await page.close()
    await vctx.close()
  }

  // ---- setting off: no sentences -------------------------------------------------------------
  const octx = await env.browser.createBrowserContext()
  page = await open(octx, { tag: 'SN-off', settings: { speakSentences: false } })
  await throughWords(page)
  await page.waitForSelector('.review-done', { timeout: 8000 })
  check('with "Include full sentences" off no sentence item appears', !(await exists(page, '.sentence-card')) && !/sentence/.test((await text(page, '.review-done')) ?? ''))
  await page.close()

  await sentenceBuild(ctx)
  await ctx.close()
}

/** Practice by skill -> Sentences: tap the Chinese words of a dialogue line into order (the lesson's word-order question). */
async function sentenceBuild(ctx) {
  console.log('\n== Practice by skill: Sentences (word order) ==')
  const sfxCorrect = 523.25, sfxWrong = 311.13
  for (const [width, scheme] of [[390, 'light'], [320, 'dark']]) {
    const page = await newPage(ctx, { width, scheme, tag: `SB-${scheme}-${width}` })
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: [env.target.id], autoplay: false })
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready]')
    await seedReturning(page)
    await page.waitForSelector('.exercise-list')
    await clickText(page, 'Sentences', '.exercise')
    await page.waitForSelector('.sb .st-tile', { timeout: 15000 })
    check(`Sentences (${scheme} ${width}): shows the English and a word bank`, !!(await text(page, '.st-english')) && (await page.$$('.sb .st-tile')).length >= 3)
    await checkFits(check, `Sentences question fits at ${width} ${scheme}`, page)
    const at = await page.evaluate(() => window.__sfx.length)
    const step = await readStep(page)
    let closeDone = false
    if (width === 390 && step && step.answer.length >= 3) {
      // "So close!": every answer tile but the last (one missing; or only the end mark missing).
      const nearly = answerOrder(step).slice(0, -1)
      const answersBefore = ((await dbDump(page)).days ?? []).reduce((n, d) => n + (d.answers?.lesson ?? 0), 0)
      await placeTiles(page, nearly)
      await tap(page, '.gl-footer .primary')
      await page.waitForSelector('.gl-sheet', { timeout: 5000 })
      await wait(350)
      const close = await page.evaluate(() => ({
        almost: !!document.querySelector('.gl-sheet-almost'), title: document.querySelector('.gl-sheet-title')?.textContent ?? '',
        note: document.querySelector('.gl-sheet-almost .gl-sheet-note')?.textContent ?? '', button: document.querySelector('.gl-sheet-almost .gl-try-again')?.textContent ?? '',
        focused: document.activeElement?.classList.contains('gl-try-again') ?? false, live: document.querySelector('.sb .gl-sr')?.textContent ?? '',
        answer: !!document.querySelector('[data-testid=sb-answer], .gl-sheet-answer, [data-tile-status]'), inert: document.querySelector('.sb .gl-step')?.hasAttribute('inert') ?? false,
      }))
      const heardClose = await page.evaluate((i) => window.__sfx.slice(i), at)
      const answersClose = ((await dbDump(page)).days ?? []).reduce((n, d) => n + (d.answers?.lesson ?? 0), 0)
      check('Sentences: one word missing, the first time: "So close!" with "Nearly there. One word is off or out of place." and a focused Try again',
        close.almost && /So close!/.test(close.title) && close.note === 'Nearly there. One word is off or out of place.' && close.button === 'Try again' && close.focused, JSON.stringify(close))
      check('Sentences: "So close!" is announced, shows no answer, holds the question, makes no sound and records nothing',
        close.live === 'So close! Nearly there. One word is off or out of place.' && !close.answer && close.inert && heardClose.length === 0 && answersClose === answersBefore, JSON.stringify([close, heardClose, answersBefore, answersClose]))
      await snap(page, `build-${scheme}-${width}-so-close`)
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost'), { timeout: 5000 })
      const fresh = await page.evaluate(() => ({ placed: document.querySelectorAll('.st-answer-row .st-tile').length, free: document.querySelectorAll('[aria-label="Word bank"] button.st-tile:not([disabled])').length, all: document.querySelectorAll('[aria-label="Word bank"] .st-tile').length }))
      check('Sentences: Try again (Enter) asks the same sentence afresh, with an empty answer line', fresh.placed === 0 && fresh.free === fresh.all && fresh.all > 0 && (await readStep(page))?.id === step.id, JSON.stringify(fresh))
      // Nearly right again: now it counts as a wrong answer (the checks below see the "Not quite" sheet and its sound).
      await placeTiles(page, nearly)
      await tap(page, '.gl-footer .primary')
      await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
      check('Sentences: the second nearly right try is graded wrong ("Not quite")', /Not quite/.test((await text(page, '.gl-sheet-title')) ?? ''))
      closeDone = true
    }
    if (!closeDone) {
      const tapAll = async () => {
        for (let i = 0; i < 30; i++) {
          const t = await page.$('[aria-label="Word bank"] button.st-tile:not([disabled])')
          if (!t) break
          await tap(page, '[aria-label="Word bank"] button.st-tile:not([disabled])')
          await wait(80)
        }
        await tap(page, '.gl-footer .primary')
        await page.waitForSelector('.gl-sheet', { timeout: 5000 })
      }
      await tapAll()
      // Every tile in bank order may be nearly right: then the one more try, the same way, is graded.
      if (await exists(page, '.gl-sheet-almost')) {
        await wait(300)
        await page.click('.gl-sheet-almost .gl-try-again')
        await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost'), { timeout: 5000 })
        await tapAll()
      }
    }
    await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
    await wait(300)
    const title = (await text(page, '.gl-sheet-title')) ?? ''
    const heard = await page.evaluate((i) => window.__sfx.slice(i), at)
    check('Sentences: checking plays the matching sound', heard[0] === (/Correct/.test(title) ? sfxCorrect : sfxWrong), JSON.stringify([title, heard]))
    const ans = (await text(page, '[data-testid=sb-answer]')) ?? ''
    check('Sentences: the answer shows hanzi, pinyin and English', /[㐀-鿿]/.test(ans) && /[a-zāáǎàēéěèīíǐìōóǒòūúǔù]/i.test(ans) && ans.length > 8, ans)
    await checkFits(check, `Sentences feedback fits at ${width} ${scheme}`, page)
    const days = (await dbDump(page)).days ?? []
    check('Sentences: the answer counts for today and XP is attributed to the lesson', days.some((d) => (d.answers?.lesson ?? 0) >= 1) && (!/Correct/.test(title) || days.some((d) => d.xpByLesson?.[env.target.id] > 0)), JSON.stringify(days.map((d) => [d.answers, d.xpByLesson])))
    await snap(page, `build-${scheme}-${width}`)
    await page.close()
  }
  await comboRun()

  // Nothing ticked: the row is disabled with a hint.
  const page = await newPage(ctx, { tag: 'SB-empty' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: [] })))
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page)
  await page.waitForSelector('.exercise-list')
  const off = await page.evaluate(() => [...document.querySelectorAll('.exercise')].find((b) => /Sentences/.test(b.textContent))?.disabled)
  check('Sentences: with no ticked lesson the row is disabled', off === true)
  await page.close()
}
