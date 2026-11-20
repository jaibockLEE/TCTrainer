// Pinyin answers: build the answer from syllable tiles and tones (components/PinyinBuild), like the sentence builder.
// Driven from the guided lesson's first drills (a new word's "see it, pick the pinyin" step) and the Practice > Pinyin flashcard.
// Covers: the answer line (one slot per syllable), the tile bank, ONE shared tone row 1-5, a tone before a tile (ignored, with a
// hint), Undo, tapping a placed syllable, Check answer gating (no auto-submit), single and several syllables, "Right sound,
// wrong tone" with per-slot marks and text, "Different sound", the immediate repeat, 44px, one line of 1-5 at 320/390 in
// light and dark, no overflow, tone colours plus number and glyph. There is deliberately NO keyboard shortcut to test: every
// control is a real button (the owner's choice).
import { answerSyllables, buildPick, check, clickText, env, exists, guidedUp, heartsNow, newPage, openLessonPage, playRun, readStep, seedReturning, shot, text, tonesOf, tryAgain, wait } from './harness.mjs'

const MARKS = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/

/** Plays on (correctly) until the current step satisfies `want`, leaving it unanswered on screen. */
async function advanceTo(page, want, tag) {
  for (let k = 0; k < 160; k++) {
    if (await exists(page, '.gl-summary')) break
    if (await exists(page, '.gl-sheet')) {
      await wait(300)
      await clickText(page, 'Continue', '.gl-continue')
      await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 }).catch(() => {})
      await page.waitForFunction(() => document.querySelector('.gl-step .st, .gl-teach-wrap, .gl-summary'), { timeout: 5000 }).catch(() => {})
      continue
    }
    if (await exists(page, '.gl-fix-intro')) {
      // The card that opens the "Fix your mistakes" section: past it here, so the step after it can be the one wanted.
      await clickText(page, 'Continue', '.gl-continue')
      await page.waitForFunction(() => !document.querySelector('.gl-fix-intro'), { timeout: 5000 }).catch(() => {})
      await page.waitForFunction(() => document.querySelector('.gl-step .st, .gl-teach-wrap, .gl-summary'), { timeout: 5000 }).catch(() => {})
      continue
    }
    const step = await readStep(page)
    if (step && want(step)) return step
    await playRun(page, { prefix: `pp-${tag}`, overflow: false, shots: false, stopAfter: 1, dialogueDone: false, decide: () => 'correct' })
  }
  throw new Error(`pinyin build: no suitable step reached (${tag})`)
}

const isPick = (s) => s.type === 'vocab-choice' && s.pick === 'tiles'
const sheetOf = (page) => page.evaluate(() => ({ title: document.querySelector('.gl-sheet-title')?.innerText ?? '', text: document.querySelector('.gl-sheet')?.innerText.replace(/\n+/g, ' | ') ?? '', live: document.querySelector('.gl-sr')?.textContent ?? '' }))
async function continueSheet(page) {
  await wait(300)
  await clickText(page, 'Continue', '.gl-continue')
  await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 }).catch(() => {})
}
/** Opens the lesson and starts it fresh (Start over when a run is saved), retrying once if the lesson screen does not come up. */
export const startLesson = async (page) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    await openLessonPage(page, env.target.book, env.target.lesson)
    await page.waitForSelector('.guided-card .primary', { timeout: 8000 })
    await wait(400) // Resume / Start over settle once the saved run has been read
    if (await exists(page, '.guided-card .secondary')) await page.click('.guided-card .secondary')
    else await page.click('.guided-card .primary')
    try { await guidedUp(page, 15000); return } catch (e) { if (attempt) throw e }
  }
}

/** Sizes and order of the pinyin controls on screen. */
const measure = (page) => page.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right } }
  const tones = [...document.querySelectorAll('.pb-tone')].map((b) => ({ ...r(b), tone: b.dataset.tone, label: b.getAttribute('aria-label'), text: b.textContent, disabled: b.disabled, color: getComputedStyle(b).color, tag: b.tagName, shape: (() => { const v = b.querySelector('svg'); const r2 = v?.getBoundingClientRect(); return v ? [r2.width, r2.height] : null })(), numSize: b.querySelector('.pb-n') ? parseFloat(getComputedStyle(b.querySelector('.pb-n')).fontSize) : null }))
  const tiles = [...document.querySelectorAll('.pb-tile')].map((b) => ({ ...r(b), tag: b.tagName, label: b.getAttribute('aria-label'), text: b.textContent, pressed: b.getAttribute('aria-pressed'), disabled: b.disabled, ghost: b.classList.contains('pb-ghost') }))
  const slots = [...document.querySelectorAll('.pb-slot')].map((b) => ({ ...r(b), tag: b.tagName, text: b.textContent, label: b.getAttribute('aria-label'), empty: b.classList.contains('pb-empty'), state: b.dataset.slotState ?? null }))
  const q = (s) => { const b = document.querySelector(s); return b ? { ...r(b), disabled: b.disabled, label: b.getAttribute('aria-label'), text: b.textContent.trim(), tag: b.tagName } : null }
  return { tones, tiles, slots, undo: q('.pb-undo'), check: q('[data-pb-check]'), hint: document.querySelector('.pb-hint')?.textContent ?? '', live: document.querySelector('.pb .sr-only[role=status]')?.textContent ?? '', iw: innerWidth, sw: document.documentElement.scrollWidth, pbRight: r(document.querySelector('.pb')).r }
})

function layoutChecks(tag, m, step) {
  const syl = answerSyllables(step).length
  check(`${tag}: the hint reads "Pick the sound, then its tone"`, m.hint === 'Pick the sound, then its tone', m.hint)
  check(`${tag}: an answer line with ${syl} slot(s) (one per syllable), all empty to start`, m.slots.length === syl && m.slots.every((s) => s.empty && /^Slot \d of \d, empty$/.test(s.label)), JSON.stringify(m.slots.map((s) => s.label)))
  const free = m.tiles.filter((t) => !t.ghost)
  check(`${tag}: a bank of ${free.length} toneless syllable tiles (4 per syllable, at most 16) named "syllable x", no tone marks`, free.length === step.options.length && free.length === Math.min(16, 4 * syl) && free.every((t) => /^syllable [a-zü]+$/.test(t.label) && !MARKS.test(t.text)), JSON.stringify(free.map((t) => t.label)))
  check(`${tag}: the tiles are real buttons`, free.every((t) => t.tag === 'BUTTON') && m.tones.every((t) => t.tag === 'BUTTON') && m.undo?.tag === 'BUTTON' && m.check?.tag === 'BUTTON')
  check(`${tag}: one shared row of five tone buttons in order, named "tone 1" to "tone 4" and "neutral tone"; the tone shape is the big label, the number a small corner label, and the neutral tone shows a dot with no 5`, m.tones.length === 5 && m.tones.every((b, i) => b.tone === String(i + 1) && b.label === (i === 4 ? 'neutral tone' : `tone ${i + 1}`) && b.shape && b.shape[0] >= 26 && (i === 4 ? b.text === '' && b.numSize === null : b.text === String(i + 1) && b.numSize <= 11)), JSON.stringify(m.tones.map((b) => [b.label, b.text, b.shape, b.numSize])))
  check(`${tag}: the five tone buttons sit in one line, left to right`, m.tones.every((b, i) => i === 0 || (Math.abs(b.y - m.tones[0].y) < 1 && b.x > m.tones[i - 1].x)), JSON.stringify(m.tones.map((b) => [Math.round(b.x), Math.round(b.y)])))
  check(`${tag}: Undo ("Undo last syllable", with a glyph) and Check answer are there, both disabled while the line is empty`, m.undo && m.check && m.undo.disabled && m.check.disabled && m.undo.label === 'Undo last syllable' && /⌫/.test(m.undo.text) && m.check.text === 'Check answer', JSON.stringify([m.undo, m.check]))
  const all = [...free, ...m.tones, ...m.slots, m.undo, m.check]
  check(`${tag}: tiles, tone buttons, slots, Undo and Check are all at least 44px`, all.every((b) => b.w >= 43.5 && b.h >= 43.5), JSON.stringify(all.filter((b) => b.w < 43.5 || b.h < 43.5).map((b) => [Math.round(b.w), Math.round(b.h)])))
  check(`${tag}: nothing runs off the screen`, m.sw <= m.iw && m.pbRight <= m.iw + 0.5 && all.every((b) => b.x >= -0.5 && b.r <= m.iw + 0.5), JSON.stringify({ sw: m.sw, iw: m.iw, right: m.pbRight }))
  check(`${tag}: tone colours differ between tones 1 and 3`, m.tones[0].color !== m.tones[2].color, JSON.stringify(m.tones.map((b) => b.color)))
}

/** The lesson's first pinyin drill at one viewport and colour scheme: layout, the builder's moves, then wrong tone / wrong sound / right. */
async function lessonAt(ctx, { width, height, scheme, full }) {
  const tag = `pinyin build (${width}, ${scheme})`
  const page = await newPage(ctx, { width, height, scheme, tag: `PP${width}${scheme}` })
  await startLesson(page)
  const step = await advanceTo(page, (s) => isPick(s) && s.drill, `${width}${scheme}`)
  check(`${tag}: the first pinyin question is the new word's drill, built from tiles`, step.drill === true && step.mode === 'hanzi-pinyin' && step.pick === 'tiles' && /vocab-choice:.+:drill-hanzi-pinyin/.test(step.id), step.id)
  const syls = answerSyllables(step)
  const tones = tonesOf(step.answer, syls.length)
  let m = await measure(page)
  layoutChecks(`${tag} at the start`, m, step)
  await shot(page, `pinyin-build-${width}-${scheme}-start`)
  if (!full) { await page.close(); return }

  // A tone before a tile is ignored, with a gentle hint.
  await page.click('.pb-tone[data-tone="1"]')
  m = await measure(page)
  check(`${tag}: a tone tapped before a syllable places nothing and says "Pick the sound first, then its tone"`, m.slots.every((s) => s.empty) && m.hint === 'Pick the sound first, then its tone' && /Pick the sound first/.test(m.live), JSON.stringify([m.hint, m.live]))
  // Select a tile (marked), then a tone: the toned syllable goes on the line and the tile is used up.
  const tileEls = await page.$$('.pb-tile:not(:disabled)')
  const labels = await Promise.all(tileEls.map((t) => t.evaluate((e) => e.getAttribute('aria-label'))))
  const first = labels.indexOf(`syllable ${syls[0]}`)
  await tileEls[first].click()
  m = await measure(page)
  check(`${tag}: a tapped tile is marked selected (aria-pressed), and only that one`, m.tiles.filter((t) => t.pressed === 'true').length === 1 && m.tiles[first].pressed === 'true', JSON.stringify(m.tiles.map((t) => t.pressed)))
  await page.click(`.pb-tone[data-tone="${tones[0]}"]`)
  m = await measure(page)
  check(`${tag}: the toned syllable (with its tone mark) is on the line and its tile is used up`, !m.slots[0].empty && (tones[0] === 5 || MARKS.test(m.slots[0].text)) && m.tiles.filter((t) => t.ghost).length === 1 && m.tiles.filter((t) => !t.ghost).length === step.options.length - 1, JSON.stringify([m.slots[0].text, m.tiles.length]))
  check(`${tag}: the placement is announced ("Placed ... in slot 1 of ${syls.length}")`, new RegExp(`^Placed \\S+ in slot 1 of ${syls.length}$`).test(m.live), m.live)
  check(`${tag}: Undo is now enabled`, m.undo.disabled === false)
  if (syls.length > 1) check(`${tag}: Check answer stays disabled until every slot is filled`, m.check.disabled === true)
  // Undo returns the tile.
  await page.click('.pb-undo')
  m = await measure(page)
  check(`${tag}: Undo takes the last syllable off, returns its tile, announces it, and is disabled on an empty line`, m.slots.every((s) => s.empty) && m.tiles.every((t) => !t.ghost) && /^Removed /.test(m.live) && m.undo.disabled === true, JSON.stringify([m.live, m.tiles.length]))
  if (syls.length > 1) {
    // Tapping a placed syllable removes it and the ones after it.
    await buildPick(page, syls.map((s, i) => [s, tones[i]]), { check: false })
    m = await measure(page)
    check(`${tag}: with every slot filled, Check answer is enabled but nothing is submitted by itself`, m.check.disabled === false && !(await exists(page, '.gl-sheet')))
    await wait(500)
    check(`${tag}: still no answer after waiting (no auto-submit)`, !(await exists(page, '.gl-sheet')))
    await page.click('.pb-slot.pb-filled')
    m = await measure(page)
    check(`${tag}: tapping the first placed syllable removes it and everything after it`, m.slots.every((s) => s.empty) && m.tiles.every((t) => !t.ghost) && m.check.disabled === true)
  }

  // 1. Right sounds, the first tone wrong. The first time: "So close!", no heart lost, nothing given away, Try again.
  const hearts0 = await heartsNow(page)
  const offByOne = syls.map((s, i) => [s, i === 0 ? (tones[0] % 5) + 1 : tones[i]])
  const sfx0 = await page.evaluate(() => window.__sfx.length)
  await buildPick(page, offByOne)
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(400)
  let sh = await sheetOf(page)
  m = await measure(page)
  const close = await page.evaluate(() => ({
    almost: !!document.querySelector('.gl-sheet-almost'), button: document.querySelector('.gl-sheet-almost .gl-try-again')?.textContent ?? '',
    focused: document.activeElement?.classList.contains('gl-try-again') ?? false, inert: document.querySelector('.gl-step')?.hasAttribute('inert') ?? false,
    answer: !!document.querySelector('.pb-answer, .gl-sheet-answer'), sfx: window.__sfx.length,
  }))
  check(`${tag}: one tone off, the first time: "So close!" with "The words are right. Check one or two tones." and a focused Try again`,
    close.almost && /So close!/.test(sh.title) && /The words are right\. Check one or two tones\./.test(sh.text) && close.button === 'Try again' && close.focused, JSON.stringify([sh, close]))
  check(`${tag}: "So close!" is announced, gives nothing away (no answer, no slot marks) and holds the question`,
    /^So close! The words are right\. Check one or two tones\.$/.test(sh.live) && !close.answer && m.slots.every((s) => s.state === null) && close.inert, JSON.stringify([sh.live, m.slots.map((s) => s.state), close]))
  check(`${tag}: "So close!" costs no heart and makes no wrong sound`, (await heartsNow(page)) === hearts0 && close.sfx === sfx0, `${hearts0} -> ${await heartsNow(page)}, sfx ${sfx0} -> ${close.sfx}`)
  await shot(page, `pinyin-build-${width}-${scheme}-so-close`)
  await tryAgain(page, { key: true })
  m = await measure(page)
  const same = await readStep(page)
  check(`${tag}: Enter (Try again) asks the same question afresh: same step and attempt, an empty line, every tile free`,
    same?.id === step.id && same.attempt === 0 && m.slots.length === syls.length && m.slots.every((s) => s.empty) && m.tiles.every((t) => !t.ghost && !t.disabled) && m.check.disabled === true, JSON.stringify([same?.id, same?.attempt, m.slots.map((s) => s.empty)]))
  // The second try, nearly right again: now it counts as wrong, as before (calm message, marks, a heart, straight back).
  await buildPick(page, offByOne)
  await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
  await wait(400)
  sh = await sheetOf(page)
  m = await measure(page)
  check(`${tag}: right sound, wrong tone says so, shows the full pinyin with tone marks, and announces it`, /Not quite/.test(sh.title) && /Right sound, wrong tone\./.test(sh.text) && /^Not quite\. Right sound, wrong tone\. The answer is \S/.test(sh.live), JSON.stringify(sh))
  check(`${tag}: the first slot is marked "right sound, wrong tone" (≈ and words), the others right (✓)`, m.slots[0].state === 'tone' && /≈/.test(m.slots[0].text) && /right sound, wrong tone/.test(m.slots[0].label) && m.slots.slice(1).every((s) => s.state === 'right' && /✓/.test(s.text)), JSON.stringify(m.slots.map((s) => [s.state, s.text, s.label])))
  check(`${tag}: the slots are coloured by result (yellow for the tone)`, await page.evaluate(() => { const s = document.querySelectorAll('.pb-slot'); return getComputedStyle(s[0]).backgroundColor !== getComputedStyle(document.querySelector('.pb-ghost') ?? s[0]).backgroundColor }))
  check(`${tag}: the step shows the full answer with tone marks, and nothing can be tapped any more`, /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test((await text(page, '.pb-answer')) ?? '') && await page.evaluate(() => [...document.querySelectorAll('.pb button')].every((b) => b.disabled)))
  check(`${tag}: the second nearly right try is a wrong drill answer and costs a heart`, (await heartsNow(page)) === hearts0 - 1, `${hearts0} -> ${await heartsNow(page)}`)
  await shot(page, `pinyin-build-${width}-${scheme}-wrong-tone`)
  await continueSheet(page)
  const again = await readStep(page)
  check(`${tag}: the same drill comes straight back (attempt 1), with the tiles in a new order`, again?.id === step.id && again.attempt === 1 && again.drill === true, JSON.stringify(again && [again.id, again.attempt]))

  // 2. A different sound.
  await buildPick(page, [[again.options.find((o) => !answerSyllables(again).includes(o)), 1], ...answerSyllables(again).slice(1).map((s, i) => [s, tonesOf(again.answer, syls.length)[i + 1]])])
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(400)
  sh = await sheetOf(page)
  m = await measure(page)
  check(`${tag}: a different sound says "Different sound." (calm), marks the slot ✗, and announces it`, /Not quite/.test(sh.title) && /Different sound\./.test(sh.text) && !/wrong tone/.test(sh.text) && m.slots[0].state === 'sound' && /✗/.test(m.slots[0].text) && /^Not quite\. Different sound\. The answer is \S/.test(sh.live), JSON.stringify([sh, m.slots.map((s) => s.state)]))
  await continueSheet(page)

  // 3. Right: every slot right in sound and tone. A drill repeats at once only after its first miss: the third showing is
  // in the "Fix your mistakes" section at the end of the lesson (the regular steps answered right on the way there).
  const next = await readStep(page)
  check(`${tag}: after the second miss the lesson moves on (the word waits for the Fix your mistakes section)`, !!next && !(next.id === step.id && next.attempt === 2), JSON.stringify(next && [next.id, next.attempt]))
  const third = await advanceTo(page, (s) => s.id === step.id && s.attempt === 2, `${tag}-third`)
  const chip = await text(page, '.gl-fix-chip')
  check(`${tag}: and a third time (attempt 2), in the Fix your mistakes section, marked "Mistake N of M"`, third?.id === step.id && third.attempt === 2 && !!third.fix && /^↻ Mistake \d+ of \d+$/.test(chip ?? ''), JSON.stringify(third && [third.id, third.attempt, third.fix, chip]))
  await buildPick(page, answerSyllables(third).map((s, i) => [s, tonesOf(third.answer, syls.length)[i]]))
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await wait(300)
  sh = await sheetOf(page)
  m = await measure(page)
  check(`${tag}: every slot right in sound and tone is Correct (all slots ✓)`, /Correct/.test(sh.title) && /^Correct\./.test(sh.live) && m.slots.every((s) => s.state === 'right'), JSON.stringify([sh.title, m.slots.map((s) => s.state)]))
  await shot(page, `pinyin-build-${width}-${scheme}-correct`)
  await page.close()
}

/** A one-syllable word: a single slot; Check answer enables after one tile and one tone, and still waits to be pressed. */
async function singleSyllable(ctx) {
  const tag = 'pinyin build (one syllable)'
  const page = await newPage(ctx, { tag: 'PPsingle' })
  await startLesson(page)
  const step = await advanceTo(page, (s) => isPick(s) && answerSyllables(s).length === 1, 'single')
  const [syl] = answerSyllables(step)
  const [tone] = tonesOf(step.answer, 1)
  let m = await measure(page)
  check(`${tag}: one slot`, m.slots.length === 1 && m.slots[0].empty)
  layoutChecks(tag, m, step)
  await buildPick(page, [[syl, tone]], { check: false })
  m = await measure(page)
  check(`${tag}: one tile and one tone fill the line; Check answer is enabled and nothing is submitted yet`, !m.slots[0].empty && m.check.disabled === false && !(await exists(page, '.gl-sheet')))
  await page.click('[data-pb-check]')
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  check(`${tag}: Check answer submits: Correct`, /Correct/.test((await sheetOf(page)).title))
  await page.close()
}

/** The Practice > Pinyin flashcard uses the same builder. */
async function flashcard(ctx, scheme) {
  const tag = `pinyin build (Practice > Pinyin, ${scheme})`
  const page = await newPage(ctx, { tag: `PPfc${scheme}`, scheme })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
  await seedReturning(page)
  await page.waitForSelector('.exercise-list', { timeout: 8000 })
  await clickText(page, 'Pinyin', '.exercise')
  await page.waitForSelector('.pb', { timeout: 8000 })
  const fake = { options: await page.$$eval('.pb-tile', (e) => e.map((x) => x.textContent)), answer: '' }
  let m = await measure(page)
  check(`${tag}: the builder is there: ${m.slots.length} slot(s), ${fake.options.length} tiles, five tone buttons, Undo and Check answer`, m.slots.length >= 1 && fake.options.length >= 4 && m.tones.length === 5 && !!m.undo && !!m.check && m.check.disabled)
  check(`${tag}: controls are 44px, in one line of 1-5, and fit the screen`, [...m.tiles, ...m.tones, ...m.slots, m.undo, m.check].every((b) => b.w >= 43.5 && b.h >= 43.5 && b.r <= m.iw + 0.5) && m.sw <= m.iw && m.tones.every((b, i) => i === 0 || Math.abs(b.y - m.tones[0].y) < 1))
  check(`${tag}: the prompt still asks how the word is pronounced`, /How is this pronounced\?/.test((await text(page, '.card .prompt')) ?? ''))
  const n = m.slots.length
  const labels = await page.$$eval('.pb-tile', (e) => e.map((x) => x.getAttribute('aria-label').replace('syllable ', '')))
  if (scheme === 'light') {
    // "So close!" in practice: the right sounds with one tone off, read from the builder's own props.
    const answer = await page.evaluate(() => {
      const el = document.querySelector('.pb'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'))
      for (let f = el[k]; f; f = f.return) if (f.memoizedProps?.answer !== undefined && f.memoizedProps?.tiles) return f.memoizedProps.answer
      return null
    })
    const syls = answerSyllables({ answer, options: labels })
    const tones = tonesOf(answer, syls.length)
    const off = syls.map((s, i) => [s, i === 0 ? (tones[0] % 5) + 1 : tones[i]])
    check(`${tag}: the word's syllables are found in the tiles`, syls.length === n, JSON.stringify([answer, labels]))
    const sfx0 = await page.evaluate(() => window.__sfx.length)
    await buildPick(page, off)
    await page.waitForSelector('[data-testid=almost]', { timeout: 5000 })
    const close = await page.evaluate(() => ({
      text: document.querySelector('[data-testid=almost]')?.textContent.trim() ?? '', button: document.querySelector('.almost-area button')?.textContent ?? '',
      focused: document.activeElement?.closest('.almost-area') !== null && document.activeElement?.tagName === 'BUTTON',
      answer: !!document.querySelector('.card-back, .pb-answer, .next-area'), marks: [...document.querySelectorAll('.pb-slot')].some((s) => s.dataset.slotState), sfx: window.__sfx.length,
    }))
    check(`${tag}: one tone off, the first time: "So close! The words are right. Check one or two tones." and a focused Try again, no answer, no marks, no sound`,
      /So close! The words are right\. Check one or two tones\./.test(close.text) && close.button === 'Try again' && close.focused && !close.answer && !close.marks && close.sfx === sfx0, JSON.stringify(close))
    await shot(page, `pinyin-build-flashcard-${scheme}-so-close`)
    await wait(200)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !document.querySelector('[data-testid=almost]'), { timeout: 5000 })
    m = await measure(page)
    check(`${tag}: Try again (Enter) gives a fresh line with every tile free`, m.slots.every((s) => s.empty) && m.tiles.every((t) => !t.ghost && !t.disabled) && m.check?.disabled === true, JSON.stringify(m.slots))
    // Nearly right again: now graded as a miss, as before.
    await buildPick(page, off)
  } else {
    // Fill the line with the first tiles and tone 1 (right or wrong; we only read the verdict). A nearly right first try
    // ("So close!") gets one more go: the same line again is then graded.
    const parts = labels.slice(0, n).map((s) => [s, 1])
    await buildPick(page, parts)
    await page.waitForSelector('.verdict', { timeout: 5000 })
    if (await exists(page, '[data-testid=almost]')) {
      await wait(200)
      await page.click('.almost-area button')
      await page.waitForFunction(() => !document.querySelector('[data-testid=almost]'), { timeout: 5000 })
      await buildPick(page, parts)
    }
  }
  await page.waitForSelector('.verdict:not(.almost)', { timeout: 5000 })
  const v = await page.evaluate(() => ({ verdict: document.querySelector('.verdict')?.textContent ?? '', status: [...document.querySelectorAll('.card [role=status]')].map((e) => e.textContent).join(' '), answer: document.querySelector('.card-back .reading')?.textContent ?? '', next: !!document.querySelector('.next-area button') }))
  check(`${tag}: after Check answer: "Correct!" or a calm "Not quite" with what was off, the pinyin with tone marks, and Next`, /^(Correct!|Not quite\.( Right sound, wrong tone\.| Different sound\.)? Here is the answer:)$/.test(v.verdict) && /\S/.test(v.answer) && v.next && v.status.includes(v.verdict), JSON.stringify(v))
  if (scheme === 'light') check(`${tag}: the second nearly right try counts as a miss: "Not quite. Right sound, wrong tone."`, v.verdict === 'Not quite. Right sound, wrong tone. Here is the answer:', v.verdict)
  m = await measure(page)
  check(`${tag}: slots show how each did (mark and words), nothing left to tap`, m.slots.every((s) => ['right', 'tone', 'sound'].includes(s.state) && /[✓≈✗]/.test(s.text) && s.label) && [...m.tiles.filter((t) => !t.ghost), ...m.tones].every((b) => b.disabled), JSON.stringify(m.slots.map((s) => [s.state, s.text])))
  await shot(page, `pinyin-build-flashcard-${scheme}`)
  await page.close()
}

export async function pinyinPick(ctx) {
  console.log('\n== Pinyin answers: build the line from syllable tiles and tones ==')
  // Layout: each size and scheme once; the full sequence (builder moves, wrong tone, wrong sound, right) on the two main ones.
  // The full sequences play on to the "Fix your mistakes" section at the end of the lesson, answering every word right on
  // the way, which makes the words known (no drill next time): each gets a browser profile of its own, so the runs after it
  // still start with new words.
  for (const at of [{ width: 390, height: 844, scheme: 'light' }, { width: 320, height: 640, scheme: 'dark' }]) {
    const own = await env.browser.createBrowserContext()
    try { await lessonAt(own, { ...at, full: true }) } finally { await own.close().catch(() => {}) }
  }
  await lessonAt(ctx, { width: 320, height: 640, scheme: 'light', full: false })
  await lessonAt(ctx, { width: 390, height: 844, scheme: 'dark', full: false })
  await singleSyllable(ctx)
  await flashcard(ctx, 'light')
  await flashcard(ctx, 'dark')
}
