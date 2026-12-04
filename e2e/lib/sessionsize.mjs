// Questions per practice session (Settings -> Lessons and books, lib/sessionSize.ts): with 45 reviews due, "Review due
// words" still says 45 but a session takes 30 (the default), 10 after changing the setting, the next 10 on "Keep
// practicing", and every remaining one with "All". A Practice drill with more than 30 cards waiting takes 30 too. In
// 繁體中文 the setting and the session count are Chinese. Run from the home suite.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, check, clickText, env, exists, newPage, settingsBack, studyTab, text, wait } from './harness.mjs'

const WORDS = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
const LESSONS = ['1-1', '1-2', '1-3']
const IDS = WORDS.filter((w) => LESSONS.includes(`${w.book}-${w.lesson}`) && !w.repeatOf).map((w) => w.id)
const DUE = 45

/** 45 learned flashcards (recognition), all due since yesterday, and one finished lesson so the review panel shows. */
async function seed(page) {
  await page.evaluate((ids) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(['cards', 'lessons'], 'readwrite')
      const t0 = Date.now()
      ids.forEach((id, i) => tx.objectStore('cards').put({
        id: `${id}:recognition`, wordId: id, skill: 'recognition', introduced: '2026-10-01', due: new Date(t0 - 86400000 - i * 60000),
        stability: 5, difficulty: 5, elapsed_days: 3, scheduled_days: 3, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(t0 - 4 * 86400000),
      }))
      tx.objectStore('lessons').put({ lessonId: '99-99', completedAt: new Date(t0 - 86400000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 0, missed: {} })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), IDS.slice(0, DUE))
}

async function boot(ctx, settings, tag) {
  const page = await newPage(ctx, { tag })
  await page.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.landing', 'skipped'); if (!localStorage.getItem('tctrainer.settings')) localStorage.setItem('tctrainer.settings', s) } catch { /* ignore */ } }, JSON.stringify(settings))
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seed(page)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready] .review-panel', { timeout: 10000 })
  return page
}

const dueButton = (page) => page.evaluateHandle(() => document.querySelector('.review-panel .practice-options button'))
const count = (page) => text(page, 'section.review .review-head .count')

async function startDue(page) {
  await studyTab(page, 'today')
  await page.waitForFunction(() => !document.querySelector('.review-panel .practice-options button')?.disabled, { timeout: 8000 })
  const label = await page.evaluate(() => document.querySelector('.review-panel .practice-options button').textContent)
  await (await dueButton(page)).click()
  await page.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  return label
}

async function endSession(page) {
  await page.click('section.review .review-head button.ghost')
  await page.waitForSelector('.home[data-ready]', { timeout: 8000 })
}

/** Settings -> Lessons and books, in either language (harness openSettings knows only the English tab name). */
async function openLessonsPage(page) {
  const group = page.__zh ? '課程與課本' : 'Lessons and books'
  await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => ['Settings', '設定'].includes(b.textContent))?.click() })
  await page.waitForSelector('.settings-home', { timeout: 8000 })
  await page.waitForFunction((g) => [...document.querySelectorAll('.settings-row-title')].some((t) => t.textContent === g), { timeout: 8000 }, group)
  await page.evaluate((g) => { [...document.querySelectorAll('.settings-row')].find((r) => r.querySelector('.settings-row-title')?.textContent === g)?.click() }, group)
  await page.waitForSelector('#settings-session-size', { timeout: 8000 })
}

/** Back to the list, then the Study tab. */
async function toStudy(page) {
  await settingsBack(page)
  await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => ['Study', '學習'].includes(b.textContent))?.click() })
  await page.waitForSelector('.home[data-ready]', { timeout: 8000 })
}

async function setSize(page, value) {
  await openLessonsPage(page)
  await page.select('#settings-session-size', String(value))
  await wait(150)
  await toStudy(page)
}

/** The English meanings of the words written with these characters (a Review question shows the characters). */
const meaningsOf = (hanzi) => WORDS.filter((w) => w.hanzi === hanzi).map((w) => w.english)

/**
 * Answers one checked Review question right (Review checks the flashcard skills with a question instead of a self-mark;
 * the seeded cards are recognition: the characters, pick the meaning), then Next. False when no question is showing.
 */
async function answerRight(page) {
  if (!(await page.$('section.review [data-checked-skill] .choice'))) return false
  const hanzi = await text(page, 'section.review [data-checked-skill] .hanzi')
  const ok = meaningsOf(hanzi)
  const i = await page.$$eval('section.review .choices .choice', (bs, ok) => bs.findIndex((b) => ok.includes(b.lastElementChild?.textContent ?? '')), ok)
  await (await page.$$('section.review .choices .choice'))[Math.max(0, i)].click()
  await page.waitForSelector('section.review button.show', { timeout: 5000 })
  await page.click('section.review button.show')
  await page.waitForFunction(() => !document.querySelector('.choice.right'), { timeout: 5000 }).catch(() => {})
  return true
}

/** Answers Review questions right until the session ends (at most `max`). */
async function answerAll(page, max) {
  for (let i = 0; i < max; i++) if (!(await answerRight(page))) break
  await page.waitForSelector('section.review-done', { timeout: 8000 })
}

export async function sessionSize() {
  console.log('\n== Questions per practice session: 30 by default, adjustable, All restores every card ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await boot(ctx, { activeLessons: LESSONS, newPerDay: 50 }, 'SS')

  const label = await startDue(page)
  check(`the review button still counts every due word ("Review ${DUE} due words")`, label === `Review ${DUE} due words`, label)
  const c30 = await count(page)
  check('a review session with 45 due takes 30 at a time by default ("30 left")', c30 === '30 left', c30)
  await endSession(page)

  await openLessonsPage(page)
  const opts = await page.$$eval('#settings-session-size option', (o) => o.map((x) => [x.value, x.textContent]))
  const chosen = await page.$eval('#settings-session-size', (s) => s.value)
  const labelled = await page.evaluate(() => document.querySelector('#settings-session-size')?.closest('label')?.textContent ?? '')
  check('Settings > Lessons and books: "Questions per practice session" with 10 / 20 / 30 / 50 / All, 30 chosen',
    /Questions per practice session/.test(labelled) && JSON.stringify(opts) === JSON.stringify([['10', '10'], ['20', '20'], ['30', '30'], ['50', '50'], ['0', 'All']]) && chosen === '30', JSON.stringify({ labelled, opts, chosen }))
  await toStudy(page)

  await setSize(page, 10)
  check('the setting is stored (sessionSize 10)', await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings')).sessionSize === 10))
  await startDue(page)
  const c10 = await count(page)
  check('with 10 per session the review takes 10 ("10 left")', c10 === '10 left', c10)
  // Review is checked by the app: a flashcard skill is a question with four answers, never a "Knew it / Not yet" self-mark.
  const q = await page.evaluate(() => ({
    skill: document.querySelector('section.review [data-checked-skill]')?.getAttribute('data-checked-skill'),
    choices: document.querySelectorAll('section.review .choices .choice').length,
    prompt: document.querySelector('section.review .prompt')?.textContent,
    selfMark: !!document.querySelector('section.review .answer-yes, section.review .card.flip') || [...document.querySelectorAll('section.review button')].some((b) => /Show answer|Knew it|Not yet/.test(b.textContent)),
  }))
  check('Review: a flashcard word is a checked question (characters, pick the meaning from 4), not a self-mark', q.skill === 'recognition' && q.choices === 4 && q.prompt === 'What does this mean?' && !q.selfMark, JSON.stringify(q))
  await answerAll(page, 12)
  const more = await page.$$eval('section.review-done button', (b) => b.map((x) => x.textContent))
  check('after the batch "Keep practicing" is offered', more.includes('Keep practicing'), JSON.stringify(more))
  await clickText(page, 'Keep practicing', 'section.review-done button')
  await page.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  const next = await count(page)
  check('"Keep practicing" starts the next batch of 10 ("10 left")', next === '10 left', next)
  await endSession(page)
  await wait(300)
  const after = await startDue(page)
  check('the 10 answered are no longer due; the rest wait (35 due)', after === 'Review 35 due words', after)
  await endSession(page)

  await setSize(page, 0)
  await startDue(page)
  const all = await count(page)
  check('"All" takes every due word again ("35 left")', all === '35 left', all)
  await endSession(page)

  // A Practice drill: Meaning with 50 new words waiting (newPerDay 50) takes 30.
  await setSize(page, 30)
  await studyTab(page, 'practice')
  await page.waitForSelector('.exercise-list .exercise:not([disabled])', { timeout: 8000 })
  const row = await page.evaluate(() => [...document.querySelectorAll('.exercise-list .exercise')].map((b) => b.textContent))
  await clickText(page, 'Meaning', '.exercise-list .exercise')
  await page.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  const drill = await count(page)
  check('a Practice drill with more than 30 waiting (50 new meaning words) takes 30 ("30 left")', drill === '30 left', `${drill} ${JSON.stringify(row)}`)
  await endSession(page)
  await page.close()

  // 繁體中文: the setting and the session count.
  await ctx.close()
  const zhCtx = await env.browser.createBrowserContext() // fresh storage: the English page's settings must not carry over
  const zh = await boot(zhCtx, { uiLang: 'zh-TW', activeLessons: LESSONS }, 'SSZ')
  zh.__zh = true
  await openLessonsPage(zh)
  const zhLabel = await zh.evaluate(() => document.querySelector('#settings-session-size')?.closest('label')?.textContent ?? '')
  const zhOpts = await zh.$$eval('#settings-session-size option', (o) => o.map((x) => x.textContent))
  const zhNote = await zh.evaluate(() => document.querySelector('#settings-session-size')?.closest('label')?.nextElementSibling?.textContent ?? '')
  check('zh: the setting reads 每次練習的題數 with 全部, and its note is Chinese', /每次練習的題數/.test(zhLabel) && zhOpts.at(-1) === '全部' && /[一-鿿]/.test(zhNote) && !/[A-Za-z]{3,}/.test(zhLabel + zhNote), JSON.stringify({ zhLabel, zhOpts, zhNote }))
  await toStudy(zh)
  const zhButton = await startDue(zh)
  const zhCount = await count(zh)
  check('zh: the review button counts every due word and the session says 還有 30 個', zhButton === `複習 ${DUE} 個到期單字` && zhCount === '還有 30 個', `${zhButton} / ${zhCount}`)
  check('zh: the checked Review question asks 這是什麼意思？', (await text(zh, 'section.review [data-checked-skill] .prompt')) === '這是什麼意思？', (await text(zh, 'section.review .prompt')) ?? '')
  await zh.close()
  await zhCtx.close()

  await sessionMix()
  await weakRule()
}

// ---- The word mix: one card per word per batch, random order, words end after two right in a row ---------------------

const MIX_WORDS = WORDS.filter((w) => w.book === 1 && w.lesson === 1 && !w.repeatOf).slice(0, 6).map((w) => w.id)
const MIX_SKILLS = ['recognition', 'recall', 'listening']
const WORD_BY_ID = new Map(WORDS.map((w) => [w.id, w]))

/**
 * Six Book 1 Lesson 1 words learned in recognition, recall and listening, all due since yesterday, each missed at its last
 * review 4 days ago (lapses 1, an Again row): weak too, and still weak after being answered right on one day (today).
 */
async function seedMix(page) {
  await page.evaluate((ids, skills) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(['cards', 'lessons', 'reviews'], 'readwrite')
      const t0 = Date.now()
      // A word's skills due a minute apart (listening most overdue, then recall, then recognition), as when introduced together.
      ids.forEach((id, i) => skills.forEach((skill, k) => tx.objectStore('cards').put({
        id: `${id}:${skill}`, wordId: id, skill, introduced: '2026-10-01', due: new Date(t0 - 86400000 - (i * 3 + k) * 60000),
        stability: 5, difficulty: 5, elapsed_days: 3, scheduled_days: 3, learning_steps: 0, reps: 3, lapses: 1, state: 2, last_review: new Date(t0 - 4 * 86400000),
      })))
      ids.forEach((id) => skills.forEach((skill) => tx.objectStore('reviews').add({
        cardId: `${id}:${skill}`, rating: 1, stateBefore: 2, reviewedAt: new Date(t0 - 4 * 86400000), durationMs: 3000,
      })))
      tx.objectStore('lessons').put({ lessonId: '99-99', completedAt: new Date(t0 - 86400000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 0, missed: {} })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), MIX_WORDS, MIX_SKILLS)
}

async function bootMix(ctx, tag) {
  const page = await newPage(ctx, { tag })
  await page.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.landing', 'skipped'); if (!localStorage.getItem('tctrainer.settings')) localStorage.setItem('tctrainer.settings', s) } catch { /* ignore */ } }, JSON.stringify({ activeLessons: ['1-1'], newPerDay: 0, sessionSize: 10 }))
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seedMix(page)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready] .review-panel', { timeout: 10000 })
  return page
}

/**
 * Answers the checked Review question showing (recognition / listening: pick the meaning; recall: pick the characters),
 * right or wrong, then Next. Returns { word, skill, right }, or null when no question is showing.
 */
async function answerChecked(page, right) {
  if (!(await page.waitForSelector('section.review [data-checked-skill] .choice', { timeout: 5000 }).then(() => true, () => false))) return null
  const word = await page.$eval('section.review .card-tags', (e) => e.dataset.word)
  const skill = await page.$eval('section.review [data-checked-skill]', (e) => e.dataset.checkedSkill)
  const w = WORD_BY_ID.get(word)
  const answer = skill === 'recall' ? w.hanzi : w.english
  const i = await page.$$eval('section.review .choices .choice', (bs, a, right) => bs.findIndex((b) => ((b.lastElementChild?.textContent ?? '') === a) === right), answer, right)
  await (await page.$$('section.review .choices .choice'))[Math.max(0, i)].click()
  await page.waitForSelector('section.review button.show', { timeout: 5000 })
  await page.click('section.review button.show')
  await page.waitForFunction(() => !document.querySelector('.choice.right'), { timeout: 5000 }).catch(() => {})
  return { word, skill, right }
}

/** Answers until the session's done screen: the first question wrong when `missFirst`, every other one right. */
async function answerRun(page, missFirst) {
  const log = []
  for (let i = 0; i < 40; i++) {
    if (await exists(page, 'section.review-done')) break
    const a = await answerChecked(page, !(missFirst && i === 0))
    if (!a) break
    log.push(a)
  }
  await page.waitForSelector('section.review-done', { timeout: 8000 })
  return log
}

const adjacentRepeat = (log) => log.findIndex((a, i) => i > 0 && log[i - 1].word === a.word)
/** The first answer of a word after it was answered right twice in a row (any skills), or -1. */
function afterTwoRight(log) {
  const streak = new Map()
  for (const [i, a] of log.entries()) {
    if ((streak.get(a.word) ?? 0) >= 2) return i
    streak.set(a.word, a.right ? (streak.get(a.word) ?? 0) + 1 : 0)
  }
  return -1
}
const show = (log) => log.map((a) => `${a.word}:${a.skill}${a.right ? '' : '(x)'}`).join(' ')

/** Back to Study from the done screen. */
async function backHome(page) {
  await clickText(page, 'Back to home', 'section.review-done button')
  await page.waitForSelector('.home[data-ready]', { timeout: 8000 })
}

export async function sessionMix() {
  console.log('\n== Review mixes the words: one card per word per batch, random order, done after two right in a row ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await bootMix(ctx, 'MIX')

  const label = await startDue(page)
  check('the review button counts words, not cards (6 words with 3 due skills each: "Review 6 due words")', label === 'Review 6 due words', label)
  const c1 = await count(page)
  check('the first batch takes one card per word ("6 left" of 18 due cards, with 10 per session)', c1 === '6 left', c1)
  const run1 = await answerRun(page, true)
  check('batch 1: every word once, plus the missed one coming back (7 answers, 6 words)', run1.length === 7 && new Set(run1.map((a) => a.word)).size === 6, show(run1))
  check('batch 1: never the same word twice in a row (the missed card comes back after other words)', adjacentRepeat(run1) < 0, show(run1))
  check('batch 1: each word is asked by its most overdue skill (listening, seeded a minute before recall and two before recognition)', run1.every((a) => a.skill === 'listening'), show(run1))

  await clickText(page, 'Keep practicing', 'section.review-done button')
  await page.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  const c2 = await count(page)
  const run2 = await answerRun(page, false)
  const all = [...run1, ...run2]
  check('"Keep practicing": the next batch brings each word\'s next skill, one card per word ("6 left")', c2 === '6 left' && run2.length === 6 && new Set(run2.map((a) => a.word)).size === 6 && run2.every((a) => a.skill === 'recall'), `${c2} | ${show(run2)}`)
  check('the whole run never shows one word twice in a row', adjacentRepeat(all) < 0, show(all))
  check('a word answered right twice in a row (two different skills) is never asked again in the run', afterTwoRight(all) < 0, show(all))

  // Every word is now done for this run (right twice in a row), so the third skill waits for another session.
  await clickText(page, 'Keep practicing', 'section.review-done button')
  await page.waitForFunction(() => !!document.querySelector('section.review') || [...document.querySelectorAll('section.review-done button')].map((b) => b.textContent).join() === 'Back to home', { timeout: 8000 }).catch(() => {})
  const after = await page.evaluate(() => ({ review: !!document.querySelector('section.review'), buttons: [...document.querySelectorAll('section.review-done button')].map((b) => b.textContent), note: document.querySelector('section.review-done .note[data-no-more=finished]')?.textContent ?? '' }))
  check('with every word done, "Keep practicing" has nothing more for this run (only Back to home is left) and says why', !after.review && after.buttons.join() === 'Back to home' && /right twice in a row/.test(after.note), JSON.stringify(after))
  await backHome(page)
  const left = await startDue(page)
  check('their third skill is still due for the next session ("Review 6 due words", "6 left")', left === 'Review 6 due words' && (await count(page)) === '6 left', `${left} | ${await count(page)}`)
  await endSession(page)

  // Weak words: the same mix (every seeded card was missed 4 days ago and answered right on one day since at most, so all 18 are weak cards of 6 words).
  await studyTab(page, 'today')
  await page.waitForFunction(() => !document.querySelectorAll('.review-panel .practice-options button')[1]?.disabled, { timeout: 8000 })
  const weakLabel = await page.evaluate(() => document.querySelectorAll('.review-panel .practice-options button')[1].textContent)
  await page.evaluate(() => document.querySelectorAll('.review-panel .practice-options button')[1].click())
  await page.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  const cw = await count(page)
  const weak = await answerRun(page, false)
  check('Weak words: the button counts words; a batch is one card per word, never the same word twice in a row', weakLabel === 'Practice 6 weak words' && cw === '6 left' && weak.length === 6 && new Set(weak.map((a) => a.word)).size === 6 && adjacentRepeat(weak) < 0, `${weakLabel} | ${cw} | ${show(weak)}`)
  await backHome(page)
  await page.close()
  await ctx.close()

  // Practice by skill > Flashcards (recognition, recall, listening of each word): one card per word in a batch.
  const fctx = await env.browser.createBrowserContext()
  const fp = await bootMix(fctx, 'MIXF')
  await studyTab(fp, 'practice')
  await fp.waitForSelector('.exercise-list .exercise:not([disabled])', { timeout: 8000 })
  await clickText(fp, 'Flashcards', '.exercise-list .exercise')
  await fp.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  const cf = await count(fp)
  const seen = []
  for (let i = 0; i < 20; i++) {
    await fp.waitForSelector('section.review button.show, section.review .answer-yes, section.review-done', { timeout: 8000 })
    if (await exists(fp, 'section.review-done')) break
    seen.push(await fp.$eval('section.review .card-tags', (e) => e.dataset.word))
    if (await exists(fp, 'section.review button.show')) await fp.click('section.review button.show')
    await fp.waitForSelector('section.review .answer-yes', { timeout: 8000 })
    await fp.click('section.review .answer-yes')
    await wait(200)
  }
  check('Flashcards drill: one card per word in a batch (6 words with 3 due skills each: "6 left", 6 different words)', cf === '6 left' && seen.length === 6 && new Set(seen).size === 6, `${cf} | ${seen.join(' ')}`)
  await fp.close()
  await fctx.close()
}

// ---- Weak words are what the learner struggles with NOW (lib/weak.ts) -----------------------------------------------------
// RECOVERED: forgotten 7 times long ago, then answered right on each of the last 3 days -> not weak, no "weak word" tag.
// MISSED: forgotten 3 times, missed yesterday (then right the same day) -> weak, with the tag. Both are due today.
const RECOVERED = MIX_WORDS[0]
const MISSED = MIX_WORDS[1]

async function seedWeakRule(page) {
  await page.evaluate((recovered, missed) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(['cards', 'lessons', 'reviews'], 'readwrite')
      const t0 = Date.now()
      const DAY = 86400000
      const card = (id, lapses) => ({
        id: `${id}:recognition`, wordId: id, skill: 'recognition', introduced: '2026-10-01', due: new Date(t0 - 3600000),
        stability: 50, difficulty: 5, elapsed_days: 1, scheduled_days: 1, learning_steps: 0, reps: 12, lapses, state: 2, last_review: new Date(t0 - DAY),
      })
      tx.objectStore('cards').put(card(recovered, 7))
      tx.objectStore('cards').put(card(missed, 3))
      const add = (id, rating, ago) => tx.objectStore('reviews').add({ cardId: `${id}:recognition`, rating, stateBefore: 2, reviewedAt: new Date(t0 - ago), durationMs: 3000 })
      add(recovered, 1, 10 * DAY); add(recovered, 3, 3 * DAY); add(recovered, 2, 2 * DAY); add(recovered, 3, DAY); add(recovered, 3, DAY - 60000)
      add(missed, 3, 5 * DAY); add(missed, 1, DAY); add(missed, 3, DAY - 60000)
      tx.objectStore('lessons').put({ lessonId: '99-99', completedAt: new Date(t0 - DAY), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 0, missed: {} })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), RECOVERED, MISSED)
}

/** The card showing (its word) and its "weak word" tag text once the tag check has run (null: no tag). */
async function tagOf(page) {
  await page.waitForSelector('section.review [data-checked-skill] .choice', { timeout: 8000 })
  const word = await page.$eval('section.review .card-tags', (e) => e.dataset.word)
  const tag = await page.waitForSelector('section.review .card-tags .leech', { timeout: word === MISSED ? 5000 : 1200 }).then((h) => h.evaluate((e) => e.textContent), () => null)
  return { word, tag }
}

export async function weakRule() {
  console.log('\n== Weak words: missed lately and not yet right on enough days since; old lapses alone do not count ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'WEAK' })
  await page.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.landing', 'skipped'); if (!localStorage.getItem('tctrainer.settings')) localStorage.setItem('tctrainer.settings', s) } catch { /* ignore */ } }, JSON.stringify({ activeLessons: ['1-1'], newPerDay: 0, sessionSize: 10 }))
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seedWeakRule(page)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready] .review-panel', { timeout: 10000 })
  await studyTab(page, 'today')
  await page.waitForFunction(() => !document.querySelectorAll('.review-panel .practice-options button')[1]?.disabled, { timeout: 8000 })
  const panel = await page.evaluate(() => ({ weak: document.querySelectorAll('.review-panel .practice-options button')[1].textContent, note: [...document.querySelectorAll('.review-panel .note')].map((n) => n.textContent).join(' | ') }))
  check('Weak words: only the word missed yesterday is weak ("Practice 1 weak word"); the one right on the last 3 days is not', panel.weak === 'Practice 1 weak word', panel.weak)
  check('Weak words: the "you keep missing" note counts the one tagged card', /1 card is in your weak words that you keep missing/.test(panel.note), panel.note)

  // The weak-words session holds only the missed word, tagged "weak word".
  await page.evaluate(() => document.querySelectorAll('.review-panel .practice-options button')[1].click())
  await page.waitForSelector('section.review .review-head .count', { timeout: 8000 })
  const weakCount = await count(page)
  const inWeak = await tagOf(page)
  check('Weak words session: one word, the one missed yesterday, with the red "weak word" tag', weakCount === '1 left' && inWeak.word === MISSED && inWeak.tag === 'weak word', `${weakCount} | ${JSON.stringify(inWeak)}`)
  await endSession(page)

  // Both are due: in the review session the recovered word has no tag, the missed one has it.
  await startDue(page)
  const shown = []
  for (let i = 0; i < 2; i++) {
    shown.push(await tagOf(page))
    await answerChecked(page, true)
  }
  const rec = shown.find((s) => s.word === RECOVERED); const mis = shown.find((s) => s.word === MISSED)
  check('Review session: the word right on the last 3 days (7 old lapses) shows no "weak word" tag', !!rec && rec.tag === null, JSON.stringify(shown))
  check('Review session: the word missed yesterday shows the "weak word" tag', !!mis && mis.tag === 'weak word', JSON.stringify(shown))
  await page.close()
  await ctx.close()
}
