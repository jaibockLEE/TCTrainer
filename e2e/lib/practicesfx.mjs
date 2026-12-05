// Sound effects in "Practice by skill": every drill answers with the same chime / soft "not quite" as a guided lesson, and a
// finished session plays the completion fanfare. The page records the first frequency of every synthesized tone
// (window.__sfx, see harness newPage): correct starts at 523.25 Hz, wrong at 311.13, complete rises through 329.63.
import { buildPick, check, clickText, env, newPage, seedReturning, wait } from './harness.mjs'
import { streakProbe, tierOf } from './streak.mjs'

const CORRECT = 523.25, WRONG = 311.13, COMPLETE = 329.63 // the fanfare's second note: its first (261.63) is also the second note of the wrong sound

const open = async (ctx, name, extra = {}) => {
  const page = await newPage(ctx, { tag: `SFX${name}` })
  if (extra.settings) await page.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), ...s })) } catch { /* ignore */ } }, extra.settings)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
  await seedReturning(page)
  await page.waitForSelector('.exercise-list', { timeout: 8000 })
  await clickText(page, name, '.exercise')
  return page
}
const heard = (page, from) => page.evaluate((i) => window.__sfx.slice(i), from)
const mark = (page) => page.evaluate(() => window.__sfx.length)
const first = (xs) => xs[0]

export async function practiceSounds(ctx) {
  console.log('\n== Practice by skill: sound effects ==')

  // Meaning (multiple choice): the sound at the moment the verdict shows.
  let page = await open(ctx, 'Meaning')
  await page.waitForSelector('.choice')
  let at = await mark(page)
  await (await page.$('.choice')).click()
  await page.waitForSelector('.verdict')
  await wait(200)
  let v = await page.$eval('.verdict', (e) => e.textContent), h = await heard(page, at)
  check('Practice > Meaning: a tap on an answer plays the right/wrong sound (chime for Correct!, soft tone for a miss)', first(h) === (/^Correct/.test(v) ? CORRECT : WRONG) && h.length >= 2, JSON.stringify([v, h]))
  await page.close()

  // Pinyin (the builder): the sound when Check answer is pressed.
  page = await open(ctx, 'Pinyin')
  await page.waitForSelector('.pb')
  at = await mark(page)
  const n = (await page.$$('.pb-slot')).length
  const labels = await page.$$eval('.pb-tile', (e) => e.map((x) => x.getAttribute('aria-label').replace('syllable ', '')))
  await buildPick(page, labels.slice(0, n).map((s) => [s, 1]))
  await page.waitForSelector('.verdict')
  // A nearly right first try ("So close!", no sound) gets one more go: the same line again is graded and makes the sound.
  if (await page.$('[data-testid=almost]')) {
    check('Practice > Pinyin (builder): "So close!" makes no sound', (await heard(page, at)).length === 0)
    await wait(200)
    await page.click('.almost-area button')
    await page.waitForFunction(() => !document.querySelector('[data-testid=almost]'))
    await buildPick(page, labels.slice(0, n).map((s) => [s, 1]))
  }
  await page.waitForSelector('.verdict:not(.almost)')
  await wait(200)
  v = await page.$eval('.verdict', (e) => e.textContent); h = await heard(page, at)
  check('Practice > Pinyin (builder): Check answer plays the right/wrong sound', first(h) === (/^Correct/.test(v) ? CORRECT : WRONG) && h.length >= 2, JSON.stringify([v, h]))
  await page.close()

  // Flashcards: Knew it -> chime, Not yet -> soft tone; finishing the session plays the fanfare.
  page = await open(ctx, 'Flashcards')
  await page.waitForSelector('button.show')
  // One miss first, then Knew it on every card until the session is done.
  const results = []
  // The streak fire on the practice session's progress bar (streak.mjs): before and after each answer.
  const bars = []
  let streak = 0
  for (let i = 0; i < 60 && !(await page.$('.review-done')); i++) {
    await clickText(page, 'Show answer', 'button.show').catch(() => {})
    await page.waitForSelector('.answer-yes', { timeout: 3000 }).catch(() => {})
    if (!(await page.$('.answer-yes'))) continue
    const yes = i > 0
    at = await mark(page)
    await page.click(yes ? '.answer-yes' : '.answer-no')
    await wait(150)
    if (i < 3) results.push([yes ? 'yes' : 'no', first(await heard(page, at))])
    streak = yes ? streak + 1 : 0
    if (!(await page.$('.review-done'))) {
      const p = await page.evaluate(streakProbe)
      bars.push({ streak, bar: p.bar && { streak: p.bar.streak, fire: p.bar.fire, chip: p.bar.chip, now: p.bar.now }, badge: p.badge && { n: p.badge.n, fire: p.badge.fire, text: p.badge.text } })
    }
  }
  check('Practice > Flashcards: "Knew it" plays the chime and "Not yet" the soft tone', results.length >= 2 && results.every(([k, f]) => f === (k === 'yes' ? CORRECT : WRONG)), JSON.stringify(results))
  const barBad = bars.filter((x) => !x.bar || x.bar.streak !== x.streak || x.bar.fire !== tierOf(x.streak) || x.bar.chip !== (tierOf(x.streak) ? String(x.streak) : null))
  const nows = bars.map((x) => x.bar?.now ?? -1)
  check('Practice > Flashcards: the session has a progress bar that fills up and burns with the streak (from 5 in a row, the count on it)',
    bars.length >= 3 && barBad.length === 0 && bars.some((x) => x.bar.fire) && nows.every((n, k) => n >= 0 && n <= 100 && (k === 0 || n >= nows[k - 1])) && nows.at(-1) > nows[0],
    JSON.stringify({ bad: barBad.slice(0, 3), nows }))
  const moments = bars.filter((x) => x.badge)
  check('Practice > Flashcards: the streak moment shows at every 5th in a row with the real count, in the bar\'s fire',
    // (a moment can still be fading out on the next card)
    moments.every((x) => x.badge.n % 5 === 0 && x.badge.n <= x.streak && x.badge.text === `${x.badge.n} in a row!` && x.badge.fire === tierOf(x.badge.n))
      && bars.filter((x) => x.streak > 0 && x.streak % 5 === 0).every((x) => x.badge?.n === x.streak && x.badge.fire === x.bar.fire),
    JSON.stringify(moments))
  await page.waitForSelector('.review-done', { timeout: 8000 }).catch(() => {})
  await wait(300)
  const all = await heard(page, 0)
  check('Practice > Flashcards: finishing the session plays the completion fanfare', all.includes(COMPLETE) && !!(await page.$('.review-done')), JSON.stringify(all.slice(-8)))
  await page.close()

  // A double tap on "Knew it" grades the card once: one review row, and the next card is not skipped.
  page = await open(ctx, 'Flashcards')
  await page.waitForSelector('button.show')
  await clickText(page, 'Show answer', 'button.show').catch(() => {})
  await page.waitForSelector('.answer-yes', { timeout: 3000 })
  const countReviews = () => page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('tctrainer')
    r.onsuccess = () => { const c = r.result.transaction('reviews').objectStore('reviews').count(); c.onsuccess = () => { res(c.result); r.result.close() } }
    r.onerror = () => res(-1)
  }))
  const before = await countReviews()
  const left = () => page.evaluate(() => document.querySelector('.review-progress, [role=progressbar]')?.textContent ?? '')
  await page.evaluate(() => { const b = document.querySelector('.answer-yes'); b.click(); b.click() })
  await wait(600)
  const after = await countReviews()
  check('Practice > Flashcards: a double tap on "Knew it" records one answer, not two', before >= 0 && after - before === 1, JSON.stringify({ before, after, progress: await left() }))
  await page.close()

  // Speaking: no microphone here, so the learner says how it went (Show answer, then Yes / Not quite). Word checking off:
  // with it on, new words come as a "Say it in Chinese" round instead of this single card (checked in speakmore.mjs).
  page = await open(ctx, 'Speaking', { settings: { voiceWordCheck: false } })
  await page.waitForSelector('button.show')
  await clickText(page, 'Show answer', 'button.show').catch(() => {})
  await page.waitForSelector('.answer-yes', { timeout: 4000 }).catch(() => {})
  at = await mark(page)
  if (await page.$('.answer-yes')) {
    await page.click('.answer-no')
    await wait(150)
    h = await heard(page, at)
    check('Practice > Speaking: saying how it went plays the matching sound ("Not quite" = soft tone)', first(h) === WRONG, JSON.stringify(h))
  } else check('Practice > Speaking: a self-rating (Yes / Not quite) is offered without a microphone', false, await page.evaluate(() => document.body.innerText.slice(0, 200)))
  await page.close()

  // The "Sound effects" setting still silences all of it.
  page = await open(ctx, 'Meaning', { settings: { soundEffects: false } })
  await page.waitForSelector('.choice')
  at = await mark(page)
  await (await page.$('.choice')).click()
  await page.waitForSelector('.verdict')
  await wait(300)
  check('Practice: with Sound effects off, an answer plays nothing', (await heard(page, at)).length === 0)
  await page.close()
}
