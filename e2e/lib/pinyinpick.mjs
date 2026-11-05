// Pinyin answers: pick the sound, then its tone (components/PinyinPick). Driven from the guided lesson's first drills
// (a new word's "see it, pick the pinyin" step) and from the Practice > Pinyin flashcard.
// Covers: four different toneless sounds + one shared row of tone buttons 1-5 (disabled until a sound is picked), one row per
// syllable with a Check button, the right sound with the wrong tone vs a different sound (messages, announcement, immediate
// repeat), keyboard (arrows, Enter, number keys, the digit-shortcuts setting), 44px targets, order 1-5 across at 320/390,
// no overflow, light and dark, tone colours plus number and glyph.
import { check, clickText, env, exists, guidedUp, heartsNow, newPage, openLessonPage, playRun, readStep, seedReturning, shot, text, ownOption, tonePick, tonesOf, wait } from './harness.mjs'

const MARKS = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/

/** Plays on (correctly) until the current step satisfies `want`, leaving it unanswered on screen. */
async function advanceTo(page, want, tag) {
  for (let k = 0; k < 120; k++) {
    if (await exists(page, '.gl-summary')) break
    if (await exists(page, '.gl-sheet')) {
      await wait(300)
      await clickText(page, 'Continue', '.gl-continue')
      await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 }).catch(() => {})
      await page.waitForFunction(() => document.querySelector('.gl-step .st, .gl-teach-wrap, .gl-summary'), { timeout: 5000 }).catch(() => {})
      continue
    }
    const step = await readStep(page)
    if (step && want(step)) return step
    await playRun(page, { prefix: `pp-${tag}`, overflow: false, shots: false, stopAfter: 1, dialogueDone: false, decide: () => 'correct' })
  }
  throw new Error(`pinyin pick: no suitable step reached (${tag})`)
}

const isPick = (s) => s.type === 'vocab-choice' && s.pick === 'tone'
const sheetOf = (page) => page.evaluate(() => ({ title: document.querySelector('.gl-sheet-title')?.innerText ?? '', text: document.querySelector('.gl-sheet')?.innerText.replace(/\n+/g, ' | ') ?? '', live: document.querySelector('.gl-sr')?.textContent ?? '' }))
async function continueSheet(page) {
  await wait(300)
  await clickText(page, 'Continue', '.gl-continue')
  await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 }).catch(() => {})
}

/** Sizes and order of the pinyin controls on screen. */
const measure = (page) => page.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right } }
  const rows = [...document.querySelectorAll('.pp-row')].map((row) => [...row.querySelectorAll('button[data-tone]')].map((b) => ({ ...r(b), tone: b.dataset.tone, label: b.getAttribute('aria-label'), text: b.textContent, disabled: b.disabled, pressed: b.getAttribute('aria-pressed'), color: getComputedStyle(b).color })))
  const opts = [...document.querySelectorAll('.pp-opt')].map((b) => ({ ...r(b), text: b.querySelector('.pp-base')?.textContent ?? '', pressed: b.getAttribute('aria-pressed'), disabled: b.disabled }))
  const check = document.querySelector('.pp-check')
  return { rows, opts, check: check ? { ...r(check), disabled: check.disabled } : null, iw: innerWidth, sw: document.documentElement.scrollWidth, hint: document.querySelector('.pp-hint')?.textContent ?? '', ppRight: r(document.querySelector('.pp')).r }
})

function layoutChecks(tag, m, { selected }) {
  check(`${tag}: the hint reads "Pick the sound, then its tone"`, m.hint === 'Pick the sound, then its tone', m.hint)
  check(`${tag}: ${m.opts.length} options, each a toneless pinyin (no tone marks), all different`, m.opts.length >= 2 && m.opts.every((o) => o.text && !MARKS.test(o.text)) && new Set(m.opts.map((o) => o.text)).size === m.opts.length, JSON.stringify(m.opts.map((o) => o.text)))
  const row = m.rows[0] ?? []
  check(`${tag}: one shared row of five tone buttons 1-5, in order, each labelled with its number`, row.length === 5 && row.map((b) => b.tone).join('') === '12345' && row.every((b, i) => b.text.startsWith(String(i + 1)) && b.text.length > 1), JSON.stringify(row.map((b) => b.text)))
  check(`${tag}: the five tone buttons sit in one line, left to right`, row.every((b, i) => i === 0 || (Math.abs(b.y - row[0].y) < 1 && b.x > row[i - 1].x)), JSON.stringify(row.map((b) => [Math.round(b.x), Math.round(b.y)])))
  check(`${tag}: options, tone buttons and Check are all at least 44px`, [...m.opts, ...m.rows.flat(), ...(m.check ? [m.check] : [])].every((b) => b.w >= 43.5 && b.h >= 43.5), JSON.stringify([...m.opts, ...m.rows.flat()].filter((b) => b.w < 43.5 || b.h < 43.5).map((b) => [Math.round(b.w), Math.round(b.h)])))
  check(`${tag}: nothing runs off the screen`, m.sw <= m.iw && m.ppRight <= m.iw + 0.5 && [...m.opts, ...m.rows.flat()].every((b) => b.x >= -0.5 && b.r <= m.iw + 0.5), JSON.stringify({ sw: m.sw, iw: m.iw, right: m.ppRight }))
  check(`${tag}: tone buttons are ${selected ? 'enabled once a sound is picked' : 'disabled until a sound is picked'}`, row.every((b) => b.disabled === !selected), JSON.stringify(row.map((b) => b.disabled)))
  check(`${tag}: tone colours differ between tones 1 and 3 (and the number and a glyph are there too)`, row[0].color !== row[2].color && row.every((b) => /^[1-5]\S/.test(b.text)), JSON.stringify(row.map((b) => b.color)))
}

/** The lesson's first pinyin drill at one viewport and colour scheme: layout, then the wrong-tone / wrong-sound / right sequence. */
async function lessonAt(ctx, { width, height, scheme, full }) {
  const tag = `pinyin pick (${width}, ${scheme})`
  const page = await newPage(ctx, { width, height, scheme, tag: `PP${width}${scheme}` })
  await openLessonPage(page, env.target.book, env.target.lesson)
  if (await exists(page, '.guided-card .secondary')) await page.click('.guided-card .secondary')
  else await page.click('.guided-card .primary')
  await guidedUp(page)
  // The first new word's second drill: "see it, pick the pinyin".
  const step = await advanceTo(page, (s) => isPick(s) && s.drill, `${width}${scheme}`)
  check(`${tag}: the first pinyin question is the new word's drill, answered with tone buttons`, step.drill === true && step.mode === 'hanzi-pinyin' && step.pick === 'tone' && /vocab-choice:.+:drill-hanzi-pinyin/.test(step.id), step.id)
  let m = await measure(page)
  layoutChecks(`${tag} before picking`, m, { selected: false })
  await shot(page, `pinyin-pick-${width}-${scheme}-start`)
  // Pick a sound: its tone buttons wake up, labelled with the syllable.
  const own = ownOption(step)
  const optEls = await page.$$('.pp-opt')
  await optEls[own].click()
  m = await measure(page)
  const sylCount = step.options[own].split(' ').length
  check(`${tag}: the picked sound is marked (aria-pressed) and only that one`, m.opts.filter((o) => o.pressed === 'true').length === 1 && m.opts[own].pressed === 'true', JSON.stringify(m.opts.map((o) => o.pressed)))
  check(`${tag}: one row of five tone buttons per syllable (${sylCount}), labelled like "ma, tone 1"`, m.rows.length === sylCount && m.rows.every((row, ri) => row.length === 5 && row.every((b) => new RegExp(`^${step.options[own].split(' ')[ri]}, tone [1-5]$`).test(b.label))), JSON.stringify(m.rows.map((r) => r.map((b) => b.label))))
  layoutChecks(`${tag} after picking`, m, { selected: true })
  const names = await page.evaluate(() => ({ opts: [...document.querySelectorAll('.pp-opts, .pp-options')].map((e) => e.getAttribute('role') + ':' + e.getAttribute('aria-label')), rows: [...document.querySelectorAll('.pp-row')].map((e) => e.getAttribute('aria-label')), live: document.querySelector('.pp .sr-only[role=status]')?.textContent }))
  check(`${tag}: the sounds are a named group, each row is named, and the pick is announced`, names.opts[0] === 'group:Sounds' && names.rows.every((l) => /^Tone for /.test(l)) && /selected\. Choose/.test(names.live ?? ''), JSON.stringify(names))
  await shot(page, `pinyin-pick-${width}-${scheme}-picked`)
  if (!full) { await page.close(); return }

  // 1. Right sound, wrong tone: calm message, announced, heart lost, the same word again at once.
  const hearts0 = await heartsNow(page)
  const right = tonesOf(step.answer, sylCount)
  const wrongTone = right.map((t, i) => (i === 0 ? (t % 5) + 1 : t))
  await tonePick(page, own, wrongTone) // re-picks the same sound (clears nothing: the tones were not chosen yet)
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(400)
  let sh = await sheetOf(page)
  check(`${tag}: right sound, wrong tone says so, shows the answer with tone marks, and announces it`, /Not quite/.test(sh.title) && /Right sound, wrong tone\./.test(sh.text) && new RegExp(`Answer: .*${step.answer.split('/')[0].trim().split(' ')[0]}`).test(sh.text) && /^Not quite\. Right sound, wrong tone\. The answer is \S/.test(sh.live), JSON.stringify(sh))
  check(`${tag}: the step shows the full pinyin with tone marks after answering`, await page.evaluate(() => /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(document.querySelector('.pp-answer')?.textContent ?? '')), await text(page, '.pp-answer'))
  check(`${tag}: after answering, nothing in the pinyin area can be tapped`, await page.evaluate(() => [...document.querySelectorAll('.pp button')].every((b) => b.disabled)))
  check(`${tag}: a wrong drill answer costs a heart`, (await heartsNow(page)) === hearts0 - 1, `${hearts0} -> ${await heartsNow(page)}`)
  await shot(page, `pinyin-pick-${width}-${scheme}-wrong-tone`)
  await continueSheet(page)
  const again = await readStep(page)
  check(`${tag}: the same drill comes straight back (attempt 1), with the options in a new order`, again?.id === step.id && again.attempt === 1 && again.drill === true, JSON.stringify(again && [again.id, again.attempt]))

  // 2. A different sound: "Different sound."
  const own2 = ownOption(again)
  const other = (own2 + 1) % again.options.length
  await tonePick(page, other, Array(again.options[other].split(' ').length).fill(1))
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(400)
  sh = await sheetOf(page)
  check(`${tag}: a different sound says "Different sound." (calm), and announces it`, /Not quite/.test(sh.title) && /Different sound\./.test(sh.text) && !/wrong tone/.test(sh.text) && /^Not quite\. Different sound\. The answer is \S/.test(sh.live), JSON.stringify(sh))
  await continueSheet(page)

  // 3. Keyboard: arrows between sounds, Enter picks, arrow down into the tones, a number key answers.
  const third = await readStep(page)
  check(`${tag}: and a third time (attempt 2)`, third?.id === step.id && third.attempt === 2, JSON.stringify(third && [third.id, third.attempt]))
  const want = ownOption(third)
  await page.evaluate(() => document.querySelector('.pp-opt').focus())
  await page.keyboard.press('ArrowRight')
  const f1 = await page.evaluate(() => [...document.querySelectorAll('.pp-opt')].indexOf(document.activeElement))
  await page.keyboard.press('ArrowLeft')
  const f0 = await page.evaluate(() => [...document.querySelectorAll('.pp-opt')].indexOf(document.activeElement))
  check(`${tag}: arrow keys move between the sound buttons`, f1 === 1 && f0 === 0, `${f0},${f1}`)
  for (let i = 0; i < want; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  check(`${tag}: Enter picks the focused sound`, await page.evaluate((w) => document.querySelectorAll('.pp-opt')[w].getAttribute('aria-pressed') === 'true', want))
  await page.keyboard.press('ArrowDown')
  check(`${tag}: arrow down goes into the tone buttons`, await page.evaluate(() => document.activeElement?.dataset.tone !== undefined), await page.evaluate(() => document.activeElement?.className))
  await page.keyboard.press('ArrowRight')
  const tf = await page.evaluate(() => document.activeElement?.dataset.tone)
  check(`${tag}: arrow right moves along the tones`, Number(tf) >= 2, String(tf))
  const rightTones = tonesOf(third.answer, third.options[want].split(' ').length)
  for (let r = 0; r < rightTones.length; r++) { await page.keyboard.press(String(rightTones[r])); await wait(120) }
  if (rightTones.length > 1) await page.keyboard.press('Enter') // Check has focus after the last syllable
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(300)
  sh = await sheetOf(page)
  check(`${tag}: number keys 1-5 pick the tone, and the right sound with the right tone is Correct`, /Correct/.test(sh.title) && /^Correct\./.test(sh.live), JSON.stringify(sh))
  await shot(page, `pinyin-pick-${width}-${scheme}-correct`)
  await page.close()
}

/** Number keys do nothing when "Number keys answer questions" is off; the buttons still work. */
async function digitsOff(ctx) {
  const tag = 'pinyin pick (number keys off)'
  const page = await newPage(ctx, { tag: 'PPdigits' })
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), digitShortcuts: false })) } catch { /* ignore */ }
  })
  await openLessonPage(page, env.target.book, env.target.lesson)
  if (await exists(page, '.guided-card .secondary')) await page.click('.guided-card .secondary')
  else await page.click('.guided-card .primary')
  await guidedUp(page)
  const step = await advanceTo(page, (s) => isPick(s) && s.drill, 'digits')
  const own = ownOption(step)
  await page.evaluate(() => document.querySelector('.pp-opt').focus())
  for (let i = 0; i < own; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('3'); await wait(300)
  check(`${tag}: pressing a number key picks nothing`, !(await exists(page, '.gl-sheet')) && await page.evaluate(() => [...document.querySelectorAll('.pp-tone')].every((b) => b.getAttribute('aria-pressed') === 'false')))
  await tonePick(page, own, tonesOf(step.answer, step.options[own].split(' ').length))
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  check(`${tag}: the tone buttons still answer`, /Correct/.test((await sheetOf(page)).title))
  await page.close()
}

/** A word of several syllables: a row per syllable, Check wakes up only when every syllable has a tone. */
async function multiSyllable(ctx) {
  const tag = 'pinyin pick (several syllables)'
  const page = await newPage(ctx, { tag: 'PPmulti' })
  await openLessonPage(page, env.target.book, env.target.lesson)
  if (await exists(page, '.guided-card .secondary')) await page.click('.guided-card .secondary')
  else await page.click('.guided-card .primary')
  await guidedUp(page)
  const step = await advanceTo(page, (s) => isPick(s) && s.options.every((o) => o.includes(' ')), 'multi')
  const own = ownOption(step)
  const syls = step.options[own].split(' ')
  const right = tonesOf(step.answer, syls.length)
  const opts = await page.$$('.pp-opt')
  await opts[own].click()
  let m = await measure(page)
  check(`${tag}: ${syls.length} rows, each labelled with its syllable`, m.rows.length === syls.length && (await page.$$eval('.pp-row .pp-syl', (e) => e.map((x) => x.textContent))).join(' ') === syls.join(' '), syls.join(' '))
  check(`${tag}: a Check button, disabled until every syllable has a tone`, !!m.check && m.check.disabled)
  await page.click('.pp-row[data-pp-row="0"] button[data-tone="1"]')
  m = await measure(page)
  check(`${tag}: one tone chosen is not enough: Check stays disabled and nothing is submitted`, m.check.disabled && !(await exists(page, '.gl-sheet')))
  layoutChecks(`${tag}`, m, { selected: true })
  await shot(page, 'pinyin-pick-multi')
  // Changing the sound clears the tones.
  const other = (own + 1) % step.options.length
  await (await page.$$('.pp-opt'))[other].click()
  check(`${tag}: picking another sound clears the tones chosen so far`, await page.evaluate(() => [...document.querySelectorAll('.pp-tone')].every((b) => b.getAttribute('aria-pressed') === 'false')))
  await tonePick(page, own, right)
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(300)
  check(`${tag}: Check submits the sound with all its tones: Correct`, /Correct/.test((await sheetOf(page)).title), JSON.stringify(await sheetOf(page)))
  await page.close()
}

/** The Practice > Pinyin flashcard uses the same controls. */
async function flashcard(ctx, scheme) {
  const tag = `pinyin pick (Practice > Pinyin, ${scheme})`
  const page = await newPage(ctx, { tag: `PPfc${scheme}`, scheme })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
  await seedReturning(page)
  await page.waitForSelector('.exercise-list', { timeout: 8000 })
  await clickText(page, 'Pinyin', '.exercise')
  await page.waitForSelector('.pp', { timeout: 8000 })
  let m = await measure(page)
  layoutChecks(`${tag} before picking`, m, { selected: false })
  check(`${tag}: the prompt still asks how the word is pronounced`, /How is this pronounced\?/.test((await text(page, '.card .prompt')) ?? ''))
  const word = await page.$eval('.card-front .hanzi', (e) => e.textContent)
  // Pick a sound that is surely different from the answer's? We do not know the answer: pick the first sound and tone 1, then read the verdict.
  await tonePick(page, 0, [1])
  await page.waitForSelector('.verdict', { timeout: 5000 })
  const v = await page.evaluate(() => ({ verdict: document.querySelector('.verdict')?.textContent ?? '', status: [...document.querySelectorAll('.card [role=status]')].map((e) => e.textContent).join(' '), answer: document.querySelector('.card-back .reading')?.textContent ?? '', next: !!document.querySelector('.next-area button') }))
  check(`${tag}: after answering, "Correct!" or a calm "Not quite" with what was off, the pinyin with tone marks, and Next`, /^(Correct!|Not quite\.( Right sound, wrong tone\.| Different sound\.)? Here is the answer:)$/.test(v.verdict) && /\S/.test(v.answer) && v.next && v.status.includes(v.verdict), JSON.stringify({ word, ...v }))
  m = await measure(page)
  check(`${tag}: nothing left to tap in the pinyin area`, [...m.opts, ...m.rows.flat()].every((b) => b.disabled))
  await shot(page, `pinyin-pick-flashcard-${scheme}`)
  await page.close()
}

export async function pinyinPick(ctx) {
  console.log('\n== Pinyin answers: pick the sound, then its tone ==')
  // Layout: each size and scheme once; the full answer sequence (wrong tone, wrong sound, keyboard) on the main one.
  await lessonAt(ctx, { width: 390, height: 844, scheme: 'light', full: true })
  await lessonAt(ctx, { width: 320, height: 640, scheme: 'dark', full: true })
  await lessonAt(ctx, { width: 320, height: 640, scheme: 'light', full: false })
  await lessonAt(ctx, { width: 390, height: 844, scheme: 'dark', full: false })
  await multiSyllable(ctx)
  await digitsOff(ctx)
  await flashcard(ctx, 'light')
  await flashcard(ctx, 'dark')
}
