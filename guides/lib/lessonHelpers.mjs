// Helpers for storyboards that go through a guided lesson. They reuse the e2e harness (readStep reads the current exercise from
// the React fiber, playRun plays a whole lesson), so they track whatever the real app does.
import { ownOption, playRun, readStep } from '../../e2e/lib/harness.mjs'
import { sleep } from './stage.mjs'

/** True when the lesson is on an exercise question (not a teaching card). */
export const onQuestion = (page) => page.evaluate(() => !!document.querySelector('.gl-step .st-choices .choice, .gl-step .pp-opt'))

/** Taps Continue through teaching cards (silently, no caption) until the first multiple-choice question is up. */
export async function reachQuestion(h) {
  const { page } = h
  for (let guard = 0; guard < 60; guard++) {
    if (await onQuestion(page)) return
    if (await page.$('.gl-sheet')) { await page.click('.gl-sheet .gl-continue').catch(() => {}); await sleep(350); continue }
    const b = await page.$('.gl-teach-wrap .gl-continue:not([disabled])')
    if (b) { await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b.click(); await sleep(350); continue }
    // vocab cards: tap each word's play button so Continue unlocks
    const hears = await page.$$('.gl-vocab-card .gl-hear')
    for (const x of hears) { await x.evaluate((e) => e.scrollIntoView({ block: 'center' })); await x.click(); await sleep(120) }
    // some other kind of exercise (word order, matching, speaking, writing): answer it for the learner, leave its feedback sheet up
    if (await page.$('.gl-step')) {
      page.__fast = true
      await playRun(page, { prefix: 'guide', decide: () => 'correct', overflow: false, shots: false, stopAfter: 1 })
      continue
    }
    await sleep(250)
  }
  throw new Error('no question reached: ' + (await page.evaluate(() => document.querySelector('.guided')?.innerText.slice(0, 200))))
}

/** A tap target for the right or a wrong choice of the question on screen. */
export async function choice(h, how) {
  const step = await readStep(h.page)
  if (!step?.options) throw new Error('current step has no options: ' + step?.type)
  const t = step.type
  const n = step.options.length
  // Pinyin answers (tone buttons): the tap is on the sound; the storyboards that use this only show the question.
  if (step.pick === 'tone') return { text: '', sel: '.gl-step .pp-opt', nth: how === 'wrong' ? (ownOption(step) + 1) % n : ownOption(step) }
  const ai = t === 'vocab-choice' || t === 'translate-choice' ? step.options.indexOf(step.answer)
    : t === 'cloze' ? step.options.indexOf(step.segs[step.blank].h) : step.answerIndex
  const idx = how === 'wrong' ? (ai + 1) % n : ai
  return { text: '', sel: '.gl-step .st-choices .choice', nth: idx }
}

/** Plays the rest of the lesson with correct answers, up to the Summary screen. Meant to run inside h.skip(). */
export async function playToSummary(h) {
  h.page.__fast = true
  await playRun(h.page, { prefix: 'guide', decide: () => 'correct', overflow: false, shots: false })
  await h.page.waitForSelector('.gl-summary', { timeout: 20000 })
}

/** Closes the "day complete" card if it shows, so the Summary is clear. */
export async function closeCelebration(h) {
  await h.page.waitForSelector('.celebration-continue', { timeout: 1800 }).then(() => h.page.click('.celebration-continue')).catch(() => {})
  await sleep(400)
}
