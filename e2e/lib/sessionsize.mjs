// Questions per practice session (Settings -> Lessons and books, lib/sessionSize.ts): with 45 reviews due, "Review due
// words" still says 45 but a session takes 30 (the default), 10 after changing the setting, the next 10 on "Keep
// practicing", and every remaining one with "All". A Practice drill with more than 30 cards waiting takes 30 too. In
// 繁體中文 the setting and the session count are Chinese. Run from the home suite.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, check, clickText, env, newPage, settingsBack, studyTab, text, wait } from './harness.mjs'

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
}
