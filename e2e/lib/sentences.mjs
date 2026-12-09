// Full-sentence practice in the standalone Speaking exercise: word cards first, then dialogue lines from the
// ticked lessons (the guided lesson's speak-line machinery), with the fake microphone / fake recogniser of the
// lesson suite (headless Chromium has neither). Checks the wiring: the sentence follows the words, per-character
// marks and a verdict render, the day's 'speaking' answers rise by one, the line history is stored, the setting
// turns sentences off, layout at 390 and 320 in light and dark, and no console errors.
import { resolve } from 'node:path'
import { ARTIFACTS, check, clickText, dbDump, env, exists, newPage, readStep, seedReturning, skipRound, text, wait } from './harness.mjs'
import { installFakeSpeech } from './lesson.mjs'
import { checkFits } from './overflow.mjs'
import { badgePlaced, streakProbe, tierOf } from './streak.mjs'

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
 * Plays Sentences right answers (and a wrong one when `wrong`), across "Keep practicing" sets: the streak (the combo
 * count) carries on. After each answer `onSheet(page, streak, probe)` sees the sheet with the streak fire (streak.mjs).
 * Several lessons of the target's book are ticked, so the sets have enough sentences; fresh storage.
 */
async function streakRun({ width, height, scheme, tag, reduceMotion, plan, onSheet }) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { width, height, scheme, tag, reduceMotion })
  const lessons = [env.target.id, ...env.index.filter((l) => l.id !== env.target.id && l.book === env.target.book).map((l) => l.id)].slice(0, 8)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: lessons, autoplay: false })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page)
  await page.waitForSelector('.exercise-list')
  await clickText(page, 'Sentences', '.exercise')
  await page.waitForSelector('.sb .gl-step .st', { timeout: 15000 })
  let streak = 0
  const seen = []
  for (let k = 0; k < plan.length; k++) {
    if (k > 0) {
      await wait(300)
      await clickText(page, 'Continue', '.gl-sheet .gl-continue')
      await page.waitForFunction(() => document.querySelector('.sb .gl-step .st, .review-done'), { timeout: 8000 })
      if (await exists(page, '.review-done')) {
        // the set is over: the next one keeps the streak
        await wait(300)
        if (!(await exists(page, '.review-done .primary'))) break
        await clickText(page, 'Keep practicing', '.review-done .primary').catch(() => {})
        await page.waitForSelector('.sb .gl-step .st', { timeout: 8000 }).catch(() => {})
        if (!(await exists(page, '.sb .gl-step .st'))) break
      }
    }
    const s = await readStep(page)
    const order = answerOrder(s)
    const answer = plan[k] === 'wrong' ? [...order].reverse() : order
    await placeTiles(page, answer)
    await tap(page, '.gl-footer .primary')
    await page.waitForSelector('.gl-sheet', { timeout: 5000 })
    if (await exists(page, '.gl-sheet-almost')) {
      await wait(300); await page.click('.gl-sheet-almost .gl-try-again')
      await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost'), { timeout: 5000 })
      await retryLine(page, answer)
      await tap(page, '.gl-footer .primary')
    }
    await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
    const right = /Correct/.test((await text(page, '.gl-sheet-title')) ?? '')
    streak = right ? streak + 1 : 0
    const probe = await page.evaluate(streakProbe)
    seen.push({ right, streak, bar: probe.bar && `${probe.bar.streak}/${probe.bar.fire}/${probe.bar.chip}`, barOk: barRight(probe.bar, streak), badge: probe.badge?.n ?? null })
    await onSheet(page, streak, probe)
  }
  await page.close()
  await ctx.close()
  return { streak, seen, lessons }
}

/** The bar's fire matches the streak: its count, its tier (none below 5), the count on the bar. */
const barRight = (bar, streak) => !!bar && bar.streak === streak && bar.fire === tierOf(streak) && bar.chip === (tierOf(streak) ? String(streak) : null)

/**
 * The streak fire in practice. At 320 dark with reduced motion: five right sentences in a row set the bar on fire (yellow
 * from 5, nothing before) and show "5 in a row!" centred, inside the screen, taking no taps, announced, with nothing moving; a miss
 * puts the bar back to normal. At 390 dark with real motion: twenty in a row, through "Keep practicing" sets: the moment at
 * 10 says 10 (not 5) and burns red where 5 burned orange, the jet of fire and the bar pulse animate; screenshots of the
 * bar in yellow, red and blue and of the moment mid-burst.
 */
async function comboRun() {
  const R = (n) => Array.from({ length: n }, () => 'right')
  // ---- 320, reduced motion: 5 in a row, then a miss
  const at5 = {}
  const a = await streakRun({
    width: 320, height: 640, scheme: 'dark', tag: 'SB-combo', reduceMotion: true, plan: [...R(5), 'wrong'],
    onSheet: async (page, streak, p) => {
      if (streak === 5) { at5.p = p; await snap(page, 'build-dark-320-combo') }
      if (streak < 5 && p.badge) at5.early = { streak, badge: p.badge }
      if (!at5.reset && streak === 0 && at5.p) at5.reset = p
    },
  })
  const b5 = at5.p?.badge
  check('Sentences: no streak moment before five right in a row', !at5.early, JSON.stringify({ early: at5.early, seen: a.seen }))
  check('Sentences: the progress bar catches fire at the 5th right answer in a row (not before), in yellow, with the count on it',
    a.seen.length === 6 && a.seen.every((x) => x.barOk) && a.seen.filter((x) => x.streak > 0 && x.streak < 5).every((x) => !x.bar || !/yellow|orange|red|purple|blue/.test(x.bar)) && barRight(at5.p?.bar, 5) && at5.p.bar.fire === 'yellow',
    JSON.stringify({ seen: a.seen, bar: at5.p?.bar }))
  check('Sentences: five right in a row shows "5 in a row!" (announced) in the bar\'s yellow, a centred overlay inside a 320px screen that takes no taps',
    !!b5 && b5.n === 5 && b5.text === '5 in a row!' && b5.live === '5 in a row!' && b5.fire === 'yellow' && b5.fireColour === at5.p.bar.fireColour && badgePlaced(b5),
    JSON.stringify({ streak: a.streak, badge: b5, lessons: a.lessons }))
  check('Sentences: reduced motion: the bar and the streak moment do not move (no pulse, no jet or embers, no pop)',
    !!b5 && at5.p.bar.glowAnim === 'none' && !b5.jet && b5.embers === 0 && b5.titleAnim === 'none', JSON.stringify({ bar: at5.p?.bar, badge: b5 }))
  check('Sentences: a wrong answer puts the bar back to normal (no fire, no count)',
    !!at5.reset && at5.reset.bar.fire === null && at5.reset.bar.chip === null && at5.reset.bar.fireOpacity === '0' && at5.reset.bar.streak === 0, JSON.stringify(at5.reset?.bar))

  // ---- 390, real motion: 25 in a row
  const m = {}
  const b = await streakRun({
    width: 390, height: 844, scheme: 'dark', tag: 'SB-fire', reduceMotion: false, plan: R(25),
    onSheet: async (page, streak, p) => {
      if (streak % 5 === 0) m[streak] = p
      if (!barRight(p.bar, streak)) (m.barBad ??= []).push({ streak, bar: p.bar })
      if (streak === 6) {
        await snap(page, 'fire-bar-yellow-390-dark')
        m.stripes = await page.evaluate(() => {
          const el = document.querySelector('.gl-bar[data-fire] .gl-fire')
          if (!el) return null
          const cs = getComputedStyle(el, '::after')
          let kf = null
          for (const sh of document.styleSheets) {
            try { for (const r of sh.cssRules) if (r.type === CSSRule.KEYFRAMES_RULE && r.name === 'fire-slide') kf = r.cssRules[r.cssRules.length - 1].style.backgroundPositionX } catch { /* cross-origin */ }
          }
          return { anim: cs.animationName, size: cs.backgroundSize, repeat: cs.backgroundRepeat, kf }
        })
      }
      if (streak === 10) {
        await wait(200) // the jet has reached the middle: the fireball bursts and the title pops
        await snap(page, 'fire-burst-390-dark')
        await wait(1500) // the moment is over: the burning bar alone
        await snap(page, 'fire-bar-orange-390-dark')
      }
      if (streak === 25) { await wait(1700); await snap(page, 'fire-bar-blue-390-dark') }
    },
  })
  check('Sentences (real motion): twenty-five right in a row across "Keep practicing" sets keep one streak, the bar showing it all the way',
    b.streak === 25 && !m.barBad, JSON.stringify({ bad: m.barBad?.slice(0, 3), seen: b.seen }))
  const t5 = m[5]?.badge, t10 = m[10]?.badge, t20 = m[20]?.badge, t25 = m[25]?.badge
  // The bright stripes loop seamlessly: one repeated tile, and each loop moves them exactly one tile (so the last frame of a
  // loop is the first frame of the next, whatever the fill's width). Before, they jumped back at every loop.
  check('Sentences (real motion): the fire stripes loop seamlessly (a 40px tile, moved exactly one tile per loop)', m.stripes?.anim === 'fire-slide' && m.stripes.size.startsWith('40px') && m.stripes.repeat.startsWith('repeat-x') && m.stripes.kf === '40px', JSON.stringify(m.stripes))
  check('Sentences (real motion): the 10th in a row says "10 in a row!" (the real count, not 5), announced',
    !!t10 && t10.n === 10 && t10.text === '10 in a row!' && t10.live === '10 in a row!', JSON.stringify(t10))
  check('Sentences (real motion): the moment burns in the bar\'s tier: yellow at 5, orange at 10, purple at 20, blue at 25 (colours differ)',
    !!t5 && !!t10 && !!t20 && !!t25 && t5.fire === 'yellow' && t5.fire === m[5].bar.fire && t10.fire === 'orange' && t10.fire === m[10].bar.fire
      && t20.fire === 'purple' && t20.fire === m[20].bar.fire && t25.fire === 'blue' && t25.fire === m[25].bar.fire
      && t5.fireColour === m[5].bar.fireColour && t10.fireColour === m[10].bar.fireColour && new Set([t5.fireColour, t10.fireColour, t20.fireColour, t25.fireColour]).size === 4,
    JSON.stringify({ t5, t10, t20, t25 }))
  check('Sentences (real motion): a jet of fire shoots from the bar, embers fly and the title pops; the bar pulses',
    !!t10 && t10.jet && t10.jetAnim === 'combo-jet' && t10.embers > 0 && t10.titleAnim === 'combo-title' && m[10].bar.glowAnim === 'fire-pulse', JSON.stringify({ t10, bar: m[10]?.bar }))
  check('Sentences (real motion): the streak moment is a centred overlay inside a 390px screen that takes no taps', badgePlaced(t10), JSON.stringify(t10))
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

/**
 * After "So close!" -> Try again the answer line keeps that try, and Check with the very same line is not taken
 * ("You already tried this answer."). Builds `indexes` afresh; when that is exactly the line already tried, moves its first
 * word to the end (Alt+End; a one-word line gets the first free bank word added), so the second try is another line.
 */
async function retryLine(page, indexes) {
  const kept = await lineWords(page)
  while ((await lineWords(page)).length) { await tap(page, '.st-answer-row .st-tiles > .st-tile:first-child'); await wait(60) }
  await placeTiles(page, indexes)
  if (JSON.stringify(await lineWords(page)) !== JSON.stringify(kept)) return
  if (kept.length >= 2) {
    await page.focus('.st-answer-row .st-tiles > .st-tile:first-child')
    await page.keyboard.down('Alt'); await page.keyboard.press('End'); await page.keyboard.up('Alt')
  } else await tap(page, '[aria-label="Word bank"] button.st-tile:not([disabled])')
  await wait(100)
}

// ---- drag and drop in the word-order line (WordOrder.tsx, lib/lesson/tileMove.ts) ------------------------------------

/** Texts of the tiles in the answer line, in order. */
const lineWords = (page) => page.$$eval('.st-answer-row .st-tiles > .st-tile', (els) => els.map((e) => e.querySelector('.st-hanzi')?.textContent ?? ''))
/** Centre of an element in VISUAL-viewport coordinates (what page.mouse / page.touchscreen use; see tap()). */
const centreOf = (page, sel) => page.$eval(sel, (e) => { const v = window.visualViewport; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2 - v.offsetLeft, y: r.y + r.height / 2 - v.offsetTop } })
/** A point in the answer line at gap `i` (0 = before the first placed tile, n = after the last), visual-viewport coordinates. */
const gapPoint = (page, i) => page.evaluate((i) => {
  const v = window.visualViewport
  const ts = [...document.querySelectorAll('.st-answer-row .st-tiles > .st-tile')].map((e) => e.getBoundingClientRect())
  const r = i < ts.length ? ts[i] : ts[ts.length - 1]
  const x = i < ts.length ? r.left + 3 : r.right + 6 // just inside the left edge of tile i (left of its centre), or past the last tile
  return { x: x - v.offsetLeft, y: r.top + r.height / 2 - v.offsetTop }
}, i)
const bankSel = (i) => `[aria-label="Word bank"] > :nth-child(${i + 1})`
const lineSel = (i) => `.st-answer-row .st-tiles > .st-tile:nth-child(${i + 1})`

/**
 * Presses at `from`, moves in steps to `to` (calling `during` before release) and lets go: with the mouse, or as a touch
 * (page.touchscreen on a hasTouch page: Chrome turns it into pointer events of type touch).
 */
async function dragTo(page, from, to, { touch = false, during } = {}) {
  const steps = 8
  if (touch) await page.touchscreen.touchStart(from.x, from.y)
  else { await page.mouse.move(from.x, from.y); await page.mouse.down() }
  for (let k = 1; k <= steps; k++) {
    const x = from.x + ((to.x - from.x) * k) / steps, y = from.y + ((to.y - from.y) * k) / steps
    if (touch) await page.touchscreen.touchMove(x, y)
    else await page.mouse.move(x, y)
    await wait(16)
  }
  const seen = during ? await during({ move: async (p) => { if (touch) await page.touchscreen.touchMove(p.x, p.y); else await page.mouse.move(p.x, p.y) } }) : null
  if (touch) await page.touchscreen.touchEnd()
  else await page.mouse.up()
  await wait(300) // the dropped tile glides into place (150 ms)
  return seen
}

/** Hovers (still pressed) over the centre of the open gap placeholder, then lets the slide (150 ms) finish. */
async function hoverGap(page, move) {
  const g = await page.evaluate(() => { const v = window.visualViewport; const e = document.querySelector('.st-answer-row .st-wo-gap'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2 - v.offsetLeft, y: r.y + r.height / 2 - v.offsetTop } })
  if (g) await move(g)
  await wait(300)
}

/**
 * What a drag in progress looks like (Duolingo-style): the line's open gap placeholder (its index among the line's
 * children and size), the placed tiles' boxes, the floating copy (box and border colour vs a plain tile's), the lifted
 * bank slot, no layout jump.
 */
const dragState = (page) => page.evaluate(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height } }
  const group = document.querySelector('.st-answer-row .st-tiles')
  const kids = [...group.children].filter((e) => getComputedStyle(e).display !== 'none')
  const gapEl = group.querySelector('.st-wo-gap')
  const ts = kids.filter((e) => e.classList.contains('st-tile')).map(box)
  const row = document.querySelector('.st-answer-row').getBoundingClientRect()
  const bank = document.querySelector('[aria-label="Word bank"]').getBoundingClientRect()
  const f = document.querySelector('.st-wo-float')
  const plain = document.querySelector('[aria-label="Word bank"] button.st-tile:not(.st-wo-lifted)')
  // Is it solid and on top? Its background has alpha 1 (and no element opacity), and the topmost element at its centre is
  // the copy itself (it ignores the pointer, so let it take hits for this one probe).
  let floatBg = null, floatOpacity = null, floatOnTop = null
  if (f) {
    const cs = getComputedStyle(f)
    floatBg = cs.backgroundColor
    floatOpacity = cs.opacity
    const r = f.getBoundingClientRect()
    f.style.pointerEvents = 'auto'
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    f.style.pointerEvents = ''
    floatOnTop = !!hit && (hit === f || f.contains(hit))
  }
  return {
    floatBg, floatOpacity, floatOnTop,
    gap: gapEl ? { at: kids.indexOf(gapEl), ...box(gapEl) } : null, gaps: document.querySelectorAll('.st-wo-gap').length, tiles: ts,
    float: document.querySelectorAll('.st-wo-float').length, floatOut: !!document.querySelector('.st-wo-float.st-wo-float-out'),
    floatBox: f ? box(f) : null, floatBorder: f ? getComputedStyle(f).borderTopColor : null, plainBorder: plain ? getComputedStyle(plain).borderTopColor : null,
    lifted: document.querySelectorAll('.st-wo-lifted').length, rowH: row.height, bankTop: bank.top, scrollY: window.scrollY,
    caret: !!document.querySelector('[data-testid=wo-caret], .st-wo-caret'),
  }
})
/** The floating copy is opaque (background alpha 1, not transparent, opacity 1) and the topmost element at its centre. */
function floatSolid(seen) {
  if (!seen?.floatBg) return false
  const m = seen.floatBg.match(/rgba?\(([^)]+)\)/)
  const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean) : []
  const alpha = parts.length >= 4 ? Number(parts[3]) : m ? 1 : NaN
  return alpha === 1 && seen.floatBg !== 'transparent' && Number(seen.floatOpacity) === 1 && seen.floatOnTop === true
}
/** True when two boxes overlap by more than a pixel. */
const overlaps = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1
/** The placed tiles' boxes right now. */
const lineBoxes = (page) => page.$$eval('.st-answer-row .st-tiles > .st-tile', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height } }))
/**
 * The Duolingo-style hover checks: a gap of about the dragged tile's width at child index `at` between the two
 * neighbours, which moved apart (vs `before`), the floating copy over no placed tile, plain tile border, no caret.
 */
function gapOk(seen, before, at, dragged) {
  if (!seen?.gap || seen.gaps !== 1 || seen.caret) return false
  const [p, q] = [seen.tiles[at - 1], seen.tiles[at]]
  const width = Math.abs(seen.gap.w - dragged.w) <= 2
  const between = (!p || seen.gap.l >= p.r - 1) && (!q || seen.gap.r <= q.l + 1 || seen.gap.t > p?.t)
  const moved = before.some((b, i) => { const t = seen.tiles[i]; return t && Math.abs(t.l - b.l) + Math.abs(t.t - b.t) > 4 })
  const clear = !!seen.floatBox && seen.tiles.every((t) => !overlaps(t, seen.floatBox))
  return seen.gap.at === at && width && between && moved && clear && seen.floatBorder === seen.plainBorder
}
const layoutNow = (page) => page.evaluate(() => ({ rowH: document.querySelector('.st-answer-row').getBoundingClientRect().height, bankTop: document.querySelector('[aria-label="Word bank"]').getBoundingClientRect().top, scrollY: window.scrollY }))
const status = (page) => page.$eval('[data-testid=wo-status]', (e) => e.textContent)

/**
 * The one-screen fit (lib/useFit.ts) must follow every content change before anything else runs: a question shown at the
 * previous screen's level (the feedback sheet's) grows or shrinks a frame later, and a tap in between lands where no tile
 * was ever drawn (the lost first tap of a ship run). Records, after every change the app's observer sees, whether the
 * area's data-fit is the level lib/fit.ts would pick (FIT_LEVELS 5; recomputed and put back synchronously, nothing is
 * painted). Watches what the app's observer watches (FitMain's <main>) and is created after it, so it runs after it.
 */
const watchFit = (page) => page.evaluate(() => {
  window.__fitWatch = { checks: 0, stale: [] }
  const over = (el) => el.scrollHeight > el.clientHeight + 1
  new MutationObserver(() => {
    const el = document.querySelector('.guided > .gl-body')
    if (!el) return
    const had = el.dataset.fit
    let level = 0
    el.dataset.fit = '0'
    while (over(el) && level < 5) { level++; el.dataset.fit = String(level) }
    el.dataset.fit = had
    window.__fitWatch.checks++
    if (String(level) !== had && window.__fitWatch.stale.length < 5) window.__fitWatch.stale.push({ had, want: level, step: document.querySelector('.gl-step')?.dataset.stepId ?? '' })
  }).observe(document.querySelector('main.guided-app'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] })
})
const fitWatch = (page) => page.evaluate(() => window.__fitWatch)
/** Adds (then removes) a tall block in the fitted area and reads data-fit in the next microtask, before any frame. */
const fitFollows = (page) => page.evaluate(async () => {
  const body = document.querySelector('.guided > .gl-body')
  const before = body.dataset.fit
  const tall = document.createElement('div')
  tall.style.height = '3000px'
  tall.style.flex = 'none' // the area is a flex column: a shrinkable child would not make it overflow
  body.appendChild(tall)
  await Promise.resolve()
  const grown = body.dataset.fit
  tall.remove()
  await Promise.resolve()
  return { before, grown, after: body.dataset.fit }
})
/** Taps bank tiles one after another, `gap` ms apart, each where it is drawn now (like a quick tapper looking at them). */
async function quickTaps(page, indexes, gap, touch) {
  for (const i of indexes) {
    const c = await centreOf(page, bankSel(i))
    if (touch) await page.touchscreen.tap(c.x, c.y)
    else await page.mouse.click(c.x, c.y)
    await wait(gap)
  }
  await wait(300)
}

/** Opens Practice by skill -> Sentences on a fresh page and moves on until a sentence of 3+ answer tiles with distinct texts. */
async function openBuild(ctx, { width, scheme, tag, touch = false, motion = false }) {
  const page = await newPage(ctx, { width, scheme, tag, ...(motion ? { reduceMotion: false } : {}) })
  if (touch) await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true })
  const lessons = [env.target.id, ...env.index.filter((l) => l.id !== env.target.id && l.book === env.target.book).map((l) => l.id)].slice(0, 4)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: lessons, autoplay: false })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page)
  await page.waitForSelector('.exercise-list')
  await clickText(page, 'Sentences', '.exercise')
  await page.waitForSelector('.sb .gl-step .st', { timeout: 15000 })
  await watchFit(page)
  for (let k = 0; k < 8; k++) {
    const s = await readStep(page)
    const texts = s?.answer.map((a) => a.h) ?? []
    if (texts.length >= 3 && new Set(texts).size === texts.length) return { page, step: s }
    await placeTiles(page, answerOrder(s))
    await tap(page, '.gl-footer .primary')
    await page.waitForSelector('.gl-sheet', { timeout: 5000 })
    // Wait for the result sheet to be GONE as well: the old question stays on screen for a moment after Continue, and
    // moving on then taps a locked question and finds no Check button (a flake on the 320 touch run).
    if (await exists(page, '.gl-sheet-almost')) {
      await wait(300); await page.click('.gl-sheet-almost .gl-try-again')
      await page.waitForFunction(() => !document.querySelector('.gl-sheet') && document.querySelector('.gl-footer .primary'), { timeout: 8000 })
      await retryLine(page, answerOrder(s))
      await tap(page, '.gl-footer .primary')
      await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
    }
    await wait(300)
    await clickText(page, 'Continue', '.gl-sheet .gl-continue')
    await page.waitForFunction(() => document.querySelector('.review-done') || (!document.querySelector('.gl-sheet') && document.querySelector('.sb .gl-step .st') && document.querySelector('.gl-footer .primary')), { timeout: 8000 })
    if (await exists(page, '.review-done')) break
  }
  return { page, step: null }
}

async function dragDrop(ctx) {
  console.log('\n== Sentences: drag and drop between words, reorder, back to the bank, keyboard moves ==')
  // ---- mouse, 390 light ---------------------------------------------------------------------------------------------
  {
    const { page, step } = await openBuild(ctx, { width: 390, scheme: 'light', tag: 'SB-drag' })
    check('Sentences drag: found a sentence of 3+ distinct words to drag', !!step)
    if (step) {
      const [a0, a1, a2] = answerOrder(step)
      const w = (i) => step.bank[i].h
      await placeTiles(page, [a0, a2])
      check('Sentences drag: taps still add to the end of the line', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0), w(a2)]))
      // A quick double tap (two words 50 ms apart) places both, in order.
      while ((await lineWords(page)).length) { await page.keyboard.press('Backspace'); await wait(60) }
      await quickTaps(page, [a2, a0], 50, false)
      check('Sentences quick taps (mouse): two words clicked 50 ms apart are both added, in order', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a2), w(a0)]), JSON.stringify(await lineWords(page)))
      while ((await lineWords(page)).length) { await page.keyboard.press('Backspace'); await wait(60) }
      await placeTiles(page, [a0, a2])
      // A press that barely moves is still a tap.
      const c = await centreOf(page, lineSel(1))
      await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + 2, c.y + 1); await page.mouse.up()
      await wait(150)
      check('Sentences drag: a press that moves 2px is still a tap (removes the placed word)', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0)]))
      await placeTiles(page, [a2])
      // Bank -> between the two placed words.
      const before = await layoutNow(page)
      const placed = await lineBoxes(page)
      const dragged = await page.$eval(bankSel(a1), (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height } })
      const mid = await page.evaluate(() => { const v = window.visualViewport; const [p, q] = [...document.querySelectorAll('.st-answer-row .st-tiles > .st-tile')].map((e) => e.getBoundingClientRect()); return { x: (p.right + q.left) / 2 - v.offsetLeft, y: p.top + p.height / 2 - v.offsetTop } })
      const seen = await dragTo(page, await centreOf(page, bankSel(a1)), mid, { during: async ({ move }) => { await hoverGap(page, move); const s = await dragState(page); await snap(page, 'build-light-390-dragging'); return s } })
      check('Sentences drag: hovering between two placed words opens a gap of the word\'s width there (the words move apart), the floating copy covers no word and looks like a plain tile, no caret',
        gapOk(seen, placed, 1, dragged), JSON.stringify({ placed, dragged, seen }))
      check('Sentences drag (light): the floating copy is solid (opaque background) and drawn on top of everything', floatSolid(seen), JSON.stringify(seen))
      check('Sentences drag: a floating copy follows and the bank tile leaves a placeholder', !!seen && seen.float === 1 && seen.lifted === 1 && !seen.floatOut, JSON.stringify(seen))
      check('Sentences drag: no layout jump while dragging (line height, bank position and scroll unchanged)',
        !!seen && seen.rowH === before.rowH && seen.bankTop === before.bankTop && seen.scrollY === before.scrollY, JSON.stringify([before, seen]))
      const after = await lineWords(page)
      check('Sentences drag: dropping a bank word between two placed words inserts it there', JSON.stringify(after) === JSON.stringify([w(a0), w(a1), w(a2)]), JSON.stringify(after))
      check('Sentences drag: the insert is announced', (await status(page)) === `Added ${w(a1)} at place 2 of 3.`, await status(page))
      const clean = await page.evaluate(() => ({ float: document.querySelectorAll('.st-wo-float').length, lifted: document.querySelectorAll('.st-wo-lifted').length, gap: document.querySelectorAll('.st-wo-gap').length, used: document.querySelectorAll('[aria-label="Word bank"] .st-ghost').length, moving: [...document.querySelectorAll('.st-answer-row .st-tile')].filter((e) => e.style.transform).length }))
      check('Sentences drag: after the drop the floating copy and the gap are gone, the word has settled and the bank shows it as used', clean.float === 0 && clean.lifted === 0 && clean.gap === 0 && clean.moving === 0 && clean.used === 3, JSON.stringify(clean))
      await snap(page, 'build-light-390-dragged')
      // Reorder: the last placed word to the start. Its slot leaves the line at once; the gap follows the pointer.
      const reo = await dragTo(page, await centreOf(page, lineSel(2)), await gapPoint(page, 0), { during: async ({ move }) => { await hoverGap(page, move); return dragState(page) } })
      check('Sentences drag: a placed word being dragged leaves the line and the gap opens at the start',
        !!reo?.gap && reo.gap.at === 0 && reo.tiles.length === 2 && reo.gaps === 1 && !!reo.floatBox && reo.tiles.every((t) => !overlaps(t, reo.floatBox)), JSON.stringify(reo))
      check('Sentences drag: dragging a placed word to the start reorders the line', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a2), w(a0), w(a1)]), JSON.stringify(await lineWords(page)))
      check('Sentences drag: the move is announced', (await status(page)) === `Moved ${w(a2)} to place 1 of 3.`, await status(page))
      // Back to the bank.
      const out = await dragTo(page, await centreOf(page, lineSel(0)), await centreOf(page, '[aria-label="Word bank"]'), { during: () => dragState(page) })
      check('Sentences drag: over the bank the floating copy shows it will go back (the line closes up, no gap)', !!out && out.floatOut && !out.gap && out.gaps === 0 && out.tiles.length === 2, JSON.stringify(out))
      check('Sentences drag: over the bank tiles the floating copy is still solid and on top of them', floatSolid(out), JSON.stringify(out))
      const back = await page.evaluate(() => ({ free: document.querySelectorAll('[aria-label="Word bank"] button.st-tile:not([disabled])').length, all: document.querySelectorAll('[aria-label="Word bank"] > *').length }))
      check('Sentences drag: dragging a placed word to the bank returns it there', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0), w(a1)]) && back.free === back.all - 2, JSON.stringify([await lineWords(page), back]))
      check('Sentences drag: the removal is announced', (await status(page)) === `Removed ${w(a2)}.`, await status(page))
      // Keyboard: Alt+arrows move the focused placed word, focus follows it.
      await page.$eval(lineSel(1), (e) => e.focus())
      await page.keyboard.down('Alt'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Alt')
      await wait(100)
      const kb = await page.evaluate(() => ({ focused: document.activeElement?.querySelector('.st-hanzi')?.textContent ?? '', inLine: !!document.activeElement?.closest('.st-answer-row'), url: location.href, desc: document.getElementById(document.activeElement?.getAttribute('aria-describedby') ?? '')?.textContent ?? '' }))
      check('Sentences keyboard: Alt+Left moves the focused placed word one place left and keeps focus on it (not Back)',
        JSON.stringify(await lineWords(page)) === JSON.stringify([w(a1), w(a0)]) && kb.focused === w(a1) && kb.inLine && (await exists(page, '.sb .gl-step')), JSON.stringify([await lineWords(page), kb]))
      check('Sentences keyboard: the move is announced and the tile describes the shortcut', (await status(page)) === `Moved ${w(a1)} to place 1 of 2.` && /Alt/.test(kb.desc), JSON.stringify([await status(page), kb.desc]))
      await page.keyboard.down('Alt'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Alt')
      await wait(100)
      check('Sentences keyboard: Alt+Left on the first word says it is already first', (await status(page)) === `${w(a1)} is already first.`, await status(page))
      await page.keyboard.down('Alt'); await page.keyboard.press('End'); await page.keyboard.up('Alt')
      await wait(100)
      check('Sentences keyboard: Alt+End moves it to the end', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0), w(a1)]), JSON.stringify(await lineWords(page)))
      // Grading sees the line order: build the whole answer with one word dragged into the middle, then Check.
      while ((await lineWords(page)).length) { await tap(page, lineSel(0)); await wait(60) }
      const order = answerOrder(step)
      await placeTiles(page, order.filter((_, i) => i !== 1))
      await dragTo(page, await centreOf(page, bankSel(order[1])), await gapPoint(page, 1))
      check('Sentences drag: the whole sentence built with a drag reads in answer order', JSON.stringify(await lineWords(page)) === JSON.stringify(step.answer.map((a) => a.h)), JSON.stringify(await lineWords(page)))
      await tap(page, '.gl-footer .primary')
      await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
      check('Sentences drag: a sentence put in order by dragging is graded Correct', /Correct/.test((await text(page, '.gl-sheet-title')) ?? ''), (await text(page, '.gl-sheet-title')) ?? '')
      const locked = await page.evaluate(() => [...document.querySelectorAll('.st-answer-row .st-tile')].every((b) => b.disabled))
      const words = await lineWords(page)
      if (locked) await dragTo(page, await centreOf(page, lineSel(0)), await centreOf(page, '[aria-label="Word bank"]'))
      check('Sentences drag: after Check the line cannot be dragged', locked && JSON.stringify(await lineWords(page)) === JSON.stringify(words) && !(await exists(page, '.st-wo-float')))
    }
    await page.close()
  }
  // ---- touch, 320 dark --------------------------------------------------------------------------------------------
  {
    const { page, step } = await openBuild(ctx, { width: 320, scheme: 'dark', tag: 'SB-touch', touch: true })
    check('Sentences touch: found a sentence of 3+ distinct words to drag', !!step)
    if (step) {
      const [a0, a1, a2] = answerOrder(step)
      const w = (i) => step.bank[i].h
      // A touch tap is still a tap.
      for (const i of [a0, a2]) { const c = await centreOf(page, bankSel(i)); await page.touchscreen.tap(c.x, c.y); await wait(120) }
      check('Sentences touch: tapping words adds them to the end', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0), w(a2)]), JSON.stringify(await lineWords(page)))
      const before = await layoutNow(page)
      const placed = await lineBoxes(page)
      const dragged = await page.$eval(bankSel(a1), (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height } })
      const seen = await dragTo(page, await centreOf(page, bankSel(a1)), await gapPoint(page, 1), { touch: true, during: async ({ move }) => { await hoverGap(page, move); const s = await dragState(page); await snap(page, 'build-dark-320-touch-dragging'); return s } })
      check('Sentences touch: a finger drag opens a gap between the two words (they move apart), the copy covers no word and looks like a plain tile',
        gapOk(seen, placed, 1, dragged), JSON.stringify({ placed, dragged, seen }))
      check('Sentences touch (dark): the floating copy is solid (opaque background) and drawn on top of everything', floatSolid(seen), JSON.stringify(seen))
      check('Sentences touch: a finger drag does not scroll the page', !!seen && seen.float === 1 && seen.scrollY === before.scrollY && seen.bankTop === before.bankTop, JSON.stringify([before, seen]))
      check('Sentences touch: a finger drag inserts the word between the two placed words', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0), w(a1), w(a2)]), JSON.stringify(await lineWords(page)))
      await dragTo(page, await centreOf(page, lineSel(0)), await gapPoint(page, 3), { touch: true })
      check('Sentences touch: a finger drag reorders (first word to the end)', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a1), w(a2), w(a0)]), JSON.stringify(await lineWords(page)))
      await checkFits(check, 'Sentences touch: the question still fits at 320 after dragging', page)
      await snap(page, 'build-dark-320-touch-dragged')
      // Chrome makes no click from a tap that comes right after a finger drag (any page, not this one), so give it a moment.
      await wait(800)
      const c = await centreOf(page, lineSel(1)); await page.touchscreen.tap(c.x, c.y); await wait(150)
      check('Sentences touch: tapping a placed word still removes it', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a1), w(a0)]), JSON.stringify(await lineWords(page)))
      // A quick tapper on a slow phone: three words tapped 60 ms apart with the CPU slowed 6x are all placed, in order.
      while ((await lineWords(page)).length) { await page.keyboard.press('Backspace'); await wait(60) }
      const cdp = await page.createCDPSession()
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
      try { await quickTaps(page, [a0, a1, a2], 60, true) } finally { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await cdp.detach() }
      check('Sentences quick taps (touch, CPU 6x slower): three words tapped 60 ms apart are all added, in order', JSON.stringify(await lineWords(page)) === JSON.stringify([w(a0), w(a1), w(a2)]), JSON.stringify(await lineWords(page)))
      const follows = await fitFollows(page)
      check('Sentences touch: the one-screen fit follows a content change at once (before the next frame, so a tap never hits an unfitted layout)',
        follows.grown === '5' && follows.after === follows.before, JSON.stringify(follows))
      const fw = await fitWatch(page)
      check('Sentences touch: after every change in the session (questions, sheets, taps, drags) the fit level was already right',
        !!fw && fw.checks > 0 && fw.stale.length === 0, JSON.stringify(fw))
    }
    await page.close()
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
    // New words come as a "Say it in Chinese" round (speech recognition is on): skip through its cards, then Next.
    if (await exists(page, '.review .sw-summary')) { await clickText(page, 'Next', '.next-area button'); await wait(250); continue }
    if (await exists(page, '.review .sw')) {
      // Skip every card (each goes to the back of the stack once, then counts as missed) until the summary.
      words += await page.$$eval('.review .sw', () => 1)
      await skipRound(page)
      continue
    }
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
    mic: document.querySelector('.sl-record.mic-btn')?.getAttribute('aria-label') ?? '',
  }))
  check('sentence shows hanzi, English, normal + slow audio, Record and Skip', shown.hanzi.length >= 4 && shown.english.length > 0 && shown.play === 2 && shown.skip && shown.record, JSON.stringify(shown))
  check('sentence: the shared microphone button, labelled "Record"', shown.mic === 'Record', JSON.stringify(shown))
  await checkFits(check, 'sentence screen fits at 390', page)
  await snap(page, 'light-390-ready')

  const before = await speakingAnswers(page)
  const total = await speak(page)
  const marks = await page.evaluate(() => ({
    ch: document.querySelectorAll('.sp-ch').length, heard: document.querySelectorAll('.sp-ch.sp-heard').length,
    markers: [...document.querySelectorAll('.sp-ch')].filter((e) => e.querySelector('.sp-mark')?.textContent.trim()).length,
    // A perfect score shows the Perfect! badge instead of the "Score N · band" line (owner, 2026-12: no duplicate).
    verdict: document.querySelector('.sp-message')?.textContent ?? (document.querySelector('.ls-perfect') ? 'Perfect!' : ''), parts: document.querySelector('.sp-parts')?.textContent ?? '',
    live: document.querySelector('.sp-score[role=status] .sp-sr')?.textContent ?? '', tones: !!document.querySelector('.sl-review svg, .sl-review canvas, .sl-review .tone-chart'),
  }))
  check('per-character marks render for every character', marks.ch === total && marks.markers === total && marks.heard === total, JSON.stringify(marks))
  check('combined verdict text renders', marks.verdict.length > 0, JSON.stringify(marks))
  check('the score renders as "Score N · Pass | Almost there | Keep practising" with "Words N · Tones N" and a spoken version',
    (marks.verdict === 'Perfect!' || /^Score \d{1,3} · (Pass|Almost there|Keep practising)$/.test(marks.verdict)) && /^Words \d{1,3} · Tones \d{1,3}$/.test(marks.parts) && /^Score \d{1,3} out of 100\./.test(marks.live), JSON.stringify(marks))
  // One tap (owner, 2026-12): the judged line's only primary button is "Next →" under the card; it grades and moves on.
  const submitLabel = await text(page, '.next-area .sl-submit')
  check('the judged line has one "Next →" under the card (no Done / Keep going step)', submitLabel === 'Next →' && !(await exists(page, '.sentence-card .sl-submit')), `${submitLabel} / ${marks.verdict}`)
  await checkFits(check, 'review fits at 390', page)
  await snap(page, 'light-390-review')

  await tap(page, '.next-area .sl-submit')
  await wait(900)
  check('one press of Next moved on from the judged line', !(await exists(page, '.sentence-card .sl-review')))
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
      // Try again keeps the submitted line (same words, same order; the rest in the bank) so only a few words need moving.
      const want = nearly.map((i) => step.bank[i].h)
      // The footer's Check is re-armed by an effect once the question is live again: let it settle (the check below still requires it).
      await page.waitForFunction(() => !document.querySelector('.gl-footer .primary')?.disabled, { timeout: 3000 }).catch(() => {})
      const kept =await page.evaluate(() => ({ free: document.querySelectorAll('[aria-label="Word bank"] button.st-tile:not([disabled])').length, all: document.querySelectorAll('[aria-label="Word bank"] .st-tile').length, repeat: document.querySelector('[data-testid=wo-repeat]')?.textContent ?? null, ready: !document.querySelector('.gl-footer .primary')?.disabled }))
      const line0 = await lineWords(page)
      check('Sentences: Try again (Enter) asks the same sentence with the submitted words still in the answer line, in order (the rest in the bank)',
        JSON.stringify(line0) === JSON.stringify(want) && kept.free === kept.all - want.length && kept.ready && kept.repeat === '' && (await readStep(page))?.id === step.id, JSON.stringify([line0, want, kept]))
      // Check with the very same line: not taken, a polite note instead (no sheet, no sound, nothing recorded).
      const sfxSame = await page.evaluate(() => window.__sfx.length)
      await tap(page, '.gl-footer .primary')
      await wait(400)
      const same = await page.evaluate(() => ({ note: document.querySelector('[data-testid=wo-repeat]')?.textContent ?? '', role: document.querySelector('[data-testid=wo-repeat]')?.getAttribute('role'), sheet: !!document.querySelector('.gl-sheet'), check: !!document.querySelector('.gl-footer .primary:not(:disabled)'), sfx: window.__sfx.length }))
      const answersSame = ((await dbDump(page)).days ?? []).reduce((n, d) => n + (d.answers?.lesson ?? 0), 0)
      check('Sentences: Check with the same line again is not graded: "You already tried this answer. Move some words first." (status), no sheet, no sound, nothing recorded, still on the question',
        same.note === 'You already tried this answer. Move some words first.' && same.role === 'status' && !same.sheet && same.check && same.sfx === sfxSame && answersSame === answersBefore && JSON.stringify(await lineWords(page)) === JSON.stringify(want), JSON.stringify([same, sfxSame, answersBefore, answersSame]))
      await snap(page, `build-${scheme}-${width}-same-answer`)
      // Change the line (the last word back to the bank): the note goes, and Check grades the new line.
      await tap(page, '.st-answer-row .st-tiles > .st-tile:last-child')
      await wait(250)
      const changed = await page.evaluate(() => document.querySelector('[data-testid=wo-repeat]')?.textContent ?? null)
      check('Sentences: changing the line clears the "already tried" note', changed === '' && (await lineWords(page)).length === want.length - 1, JSON.stringify(changed))
      // A different line after "So close!" counts as usual: wrong here (the checks below see the "Not quite" sheet and its sound).
      await tap(page, '.gl-footer .primary')
      await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
      check('Sentences: the changed second try is graded wrong ("Not quite")', /Not quite/.test((await text(page, '.gl-sheet-title')) ?? ''))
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
        // The line keeps that try, and the same line is not taken twice: move its first word to the end, then Check.
        await tap(page, '.st-answer-row .st-tiles > .st-tile:first-child')
        await wait(150)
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
  await dragDrop(ctx)
  await tapGlide(ctx)
  await freeOrderRun(ctx)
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

  // 繁體中文: the row (with and without a ticked lesson) and the session around the question (exit, progress, count, tags, Check).
  const englishIn = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].flatMap((e) => {
    const c = e.cloneNode(true)
    c.querySelectorAll('[lang]').forEach((x) => x.remove())
    const attrs = [c, ...c.querySelectorAll('*')].flatMap((x) => ['aria-label', 'title'].map((a) => x.getAttribute(a) ?? ''))
    return `${c.textContent} ${attrs.join(' ')}`.match(/[A-Za-z]{3,}/g) ?? []
  }), sel)
  const zh = await newPage(ctx, { tag: 'SB-zh', width: 320, height: 640 })
  await zh.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await zh.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: [], uiLang: 'zh-TW' })
  await zh.reload({ waitUntil: 'networkidle0' })
  await zh.waitForSelector('.home[data-ready]')
  await seedReturning(zh)
  await zh.waitForSelector('.exercise-list')
  const row = await zh.evaluate(() => [...document.querySelectorAll('.exercise')].find((b) => b.querySelector('strong')?.textContent === '句子')?.textContent)
  check('zh: with no ticked lesson the Sentences row says 句子 … 請勾選一課', /句子/.test(row ?? '') && /請勾選一課/.test(row ?? ''), row ?? '')
  await zh.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: [env.target.id], autoplay: false, uiLang: 'zh-TW' })
  await zh.reload({ waitUntil: 'networkidle0' })
  await zh.waitForSelector('.exercise-list')
  await zh.waitForFunction(() => [...document.querySelectorAll('.exercise')].some((b) => b.querySelector('strong')?.textContent === '句子' && !b.disabled), { timeout: 15000 })
  await zh.evaluate(() => [...document.querySelectorAll('.exercise')].find((b) => b.querySelector('strong')?.textContent === '句子').click())
  await zh.waitForSelector('.sb .st-tile', { timeout: 15000 })
  const left = await englishIn(zh, '.sb .gl-top, .sb .card-tags, .sb .gl-footer')
  const tags = (await text(zh, '.sb .card-tags')) ?? ''
  check('zh: the Sentences session is Chinese around the question (還有 N 個, 句子, 第 N 冊 · 第 M 課, 檢查)', left.length === 0 && /句子/.test(tags) && /第 \d+ 冊 · 第 \d+ 課/.test(tags) && /還有 \d+ 個/.test((await text(zh, '.sb-count')) ?? '') && (await text(zh, '.gl-footer .primary')) === '檢查', `${tags} | ${left.join(' ')}`)
  check('zh 320px: no horizontal overflow in the Sentences session', await zh.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await snap(zh, 'build-zh-320')
  await zh.close()
}

/** The lesson whose line "我不喜歡運動。我喜歡唱歌、聽音樂和跳舞。" accepts its three hobbies in any order (lesson-overrides/word-order.json). */
const FREE_LESSON = '1-6'

/** Bank indexes for `step.answer` with the first two items of its first free group swapped (null without a group). */
function swappedOrder(step) {
  const g = step.free?.[0]
  if (!g) return null
  const [[a0, a1], [b0, b1]] = g.items
  const tiles = [...step.answer.slice(0, a0), ...step.answer.slice(b0, b1), ...step.answer.slice(a1, b0), ...step.answer.slice(a0, a1), ...step.answer.slice(b1)]
  return answerOrder({ answer: tiles, bank: step.bank })
}
/** Bank indexes for `step.answer` with its first two neighbouring words of different text swapped (null if none). */
function neighbourSwap(step) {
  const words = step.answer.map((s, i) => ({ s, i })).filter(({ s }) => s.p !== '')
  for (let k = 0; k + 1 < words.length; k++) {
    const [x, y] = [words[k], words[k + 1]]
    if (y.i === x.i + 1 && x.s.h !== y.s.h) {
      const tiles = [...step.answer]
      ;[tiles[x.i], tiles[y.i]] = [tiles[y.i], tiles[x.i]]
      return answerOrder({ answer: tiles, bank: step.bank })
    }
  }
  return null
}

/**
 * Word orders that mean the same are accepted: in a set from lesson 1-6, the line with a free list ("唱歌、聽音樂和跳舞")
 * built with two hobbies swapped is graded Correct at once (no "So close!"), while a line without one, built with two
 * neighbouring words swapped, still gets "So close!" and then "Not quite" when the same order is tried again.
 */
async function freeOrderRun(ctx) {
  const page = await newPage(ctx, { width: 390, scheme: 'light', tag: 'SB-free' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), { activeLessons: [FREE_LESSON], autoplay: false })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await seedReturning(page)
  await page.waitForSelector('.exercise-list')
  await clickText(page, 'Sentences', '.exercise')
  await page.waitForSelector('.sb .gl-step .st', { timeout: 15000 })
  const sheet = () => page.evaluate(() => ({ almost: !!document.querySelector('.gl-sheet-almost'), title: document.querySelector('.gl-sheet-title')?.textContent ?? '' }))
  const check1 = async () => { await tap(page, '.gl-footer .primary'); await page.waitForSelector('.gl-sheet', { timeout: 5000 }); await wait(300); return sheet() }
  let free = null, fixed = null
  for (let k = 0; k < 20 && (!free || !fixed); k++) {
    if (k > 0) {
      await clickText(page, 'Continue', '.gl-sheet .gl-continue')
      await page.waitForFunction(() => document.querySelector('.sb .gl-step .st, .review-done'), { timeout: 8000 })
      if (await exists(page, '.review-done')) {
        if (!(await exists(page, '.review-done .primary'))) break
        await clickText(page, 'Keep practicing', '.review-done .primary').catch(() => {})
        await page.waitForSelector('.sb .gl-step .st', { timeout: 8000 }).catch(() => {})
        if (!(await exists(page, '.sb .gl-step .st'))) break
      }
    }
    const step = await readStep(page)
    const swap = !free ? swappedOrder(step) : null
    const shuffle = !fixed && !step.free ? neighbourSwap(step) : null
    if (swap) {
      await placeTiles(page, swap)
      const placed = (await lineWords(page)).join('')
      free = { hanzi: step.answer.map((s) => s.h).join(''), placed, ...(await check1()) }
      if (free.almost) { await page.click('.gl-sheet-almost .gl-try-again'); await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost')); await retryLine(page, answerOrder(step)); await check1() }
      await snap(page, 'build-free-order')
    } else if (shuffle) {
      await placeTiles(page, shuffle)
      const first = await check1()
      let second = null
      if (first.almost) {
        await page.click('.gl-sheet-almost .gl-try-again')
        await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost'), { timeout: 5000 })
        await retryLine(page, shuffle) // the same swap again is refused: another wrong line
        second = await check1()
      }
      fixed = { hanzi: step.answer.map((s) => s.h).join(''), placed: '', first, second }
    } else {
      await placeTiles(page, answerOrder(step))
      const v = await check1()
      if (v.almost) { await page.click('.gl-sheet-almost .gl-try-again'); await page.waitForFunction(() => !document.querySelector('.gl-sheet-almost')); await retryLine(page, answerOrder(step)); await check1() }
    }
  }
  check('Sentences: a list in another order that means the same (two hobbies swapped) is graded Correct at once, with no "So close!"',
    !!free && free.placed !== free.hanzi && !free.almost && /Correct/.test(free.title), JSON.stringify(free))
  check('Sentences: a line without such a list, two words swapped, still gets "So close!" first and then "Not quite"',
    !!fixed && fixed.first.almost && !!fixed.second && !fixed.second.almost && /Not quite/.test(fixed.second.title), JSON.stringify(fixed))
  await page.close()
}

/**
 * Taps glide like Duolingo (motion allowed): a tapped bank word slides from its bank place into the answer line, a tapped
 * answer word slides back to its bank place, and both settle (no transform left). Under reduced motion taps snap.
 */
async function tapGlide(ctx) {
  const { page, step } = await openBuild(ctx, { width: 390, scheme: 'light', tag: 'SB-tapglide', motion: true })
  if (!step) { check('Sentences tap glide: found a sentence to build', false); await page.close(); return }
  // The live (transitioning) transform: 'none' once settled. The inline style is cleared at the start of the transition.
  const inFlight = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const t = getComputedStyle(e).transform; return t === 'none' ? '' : t }, sel)
  const from = await centreOf(page, bankSel(0))
  await page.click(bankSel(0))
  await wait(30)
  const going = await inFlight(lineSel(0))
  const box = await page.$eval(lineSel(0), (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
  check('Sentences tap glide: a tapped word starts at its bank place and slides into the answer line', !!going && /matrix/.test(going) && Math.abs(box.y - from.y) > 10, JSON.stringify({ going, box, from }))
  await wait(400)
  check('Sentences tap glide: it settles in the line (no transform left), and the line has the word', (await inFlight(lineSel(0))) === '' && (await lineWords(page)).length === 1)
  await page.click(lineSel(0))
  await wait(30)
  const back = await inFlight(bankSel(0))
  check('Sentences tap glide: tapping it in the line slides it back to its bank place', !!back && /matrix/.test(back), JSON.stringify({ back }))
  await wait(400)
  check('Sentences tap glide: it settles in the bank and the line is empty', (await inFlight(bankSel(0))) === '' && (await lineWords(page)).length === 0)
  await page.close()
}
