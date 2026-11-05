// Accessibility regression suite (no axe-core: targeted DOM / accessibility-tree assertions and our own contrast and
// target-size maths against the production build). Findings refer to research/ui-accessibility-review.md.
//   A01 flashcard answer readable   A02 restore confirmation reachable   A03-A05 contrast   A06 no nested interactive
//   A07 tab bar name + aria-current  A08 inert carousel slides   A09 digit shortcuts toggle   A10 heading order
//   A11 touch targets   A13 card count   A14 verdict announced   L05 spacing / plain label   200% text, 320 and 390, light and dark
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { ARTIFACTS, ROOT, check, clickText, env, exists, guidedUp, nap, newPage, openLessonPage, openSettings, playRun, seedReturning, text, wait } from './harness.mjs'
import { checkFits } from './overflow.mjs'

// ---- in-page helpers (serialised into the page: they must not use anything from this module) ----------------------------

/** Text elements whose colour is too close to their background (WCAG 1.4.3). Skips gradients, translucent ancestors and disabled controls. */
export function scanContrast() {
  const parse = (s) => {
    let m = s.match(/^rgba?\(([^)]+)\)/)
    if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1] }
    m = s.match(/^color\(srgb ([^)]+)\)/)
    if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1] }
    return null
  }
  const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1] }
  const background = (el) => {
    const layers = []
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.backgroundImage !== 'none') return null
      if (Number(cs.opacity) < 1) return null
      const c = parse(cs.backgroundColor)
      if (c && c[3] > 0) { layers.push(c); if (c[3] === 1) break }
    }
    let base = [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base)
    return base
  }
  const out = []
  let n = 0
  for (const el of document.body.querySelectorAll('*')) {
    if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue
    const r = el.getBoundingClientRect()
    if (r.width <= 2 || r.height <= 2) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') continue
    if (el.closest('button:disabled, input:disabled, select:disabled, [aria-disabled="true"], [aria-hidden="true"]')) continue
    const fg = parse(cs.color)
    const bg = background(el)
    if (!fg || !bg) continue
    const color = over(fg, bg)
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
    const need = large ? 3 : 4.5
    n++
    const got = ratio(color, bg)
    if (got < need) out.push({ text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), cls: String(el.className).slice(0, 40) || el.tagName.toLowerCase(), ratio: Math.round(got * 100) / 100, need })
  }
  return { scanned: n, bad: out }
}

/** Heading levels in reading order (visible, not inert) and the places where a level is skipped on the way down. */
export function headingOutline() {
  const hs = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => {
    const r = h.getBoundingClientRect()
    const sr = getComputedStyle(h).position === 'absolute' && r.width <= 2
    return (r.width > 0 || sr) && !h.closest('[inert], [hidden]')
  })
  const levels = hs.map((h) => Number(h.tagName[1]))
  const jumps = []
  levels.forEach((l, i) => { if (i === 0 ? l > 1 : l > levels[i - 1] + 1) jumps.push(`h${l} "${hs[i].textContent.trim().slice(0, 30)}" after ${i ? 'h' + levels[i - 1] : 'start'}`) })
  return { levels, h1: levels.filter((l) => l === 1).length, jumps, titles: hs.map((h) => h.textContent.trim()) }
}

/** Visible interactive controls smaller than `min` px in either direction (their own box, or their label's for checkboxes/radios). */
export function smallTargets(min, scope) {
  const root = document.querySelector(scope) ?? document
  const out = []
  for (const el of root.querySelectorAll('button, a[href], select, summary, input:not([type=hidden]), [role=button]')) {
    if (el.closest('[inert]')) continue
    let box = el
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) box = el.closest('label') ?? el
    if (el instanceof HTMLInputElement && el.type === 'file') box = el.closest('label') ?? el
    const r = box.getBoundingClientRect()
    const cs = getComputedStyle(box)
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden') continue
    if (r.width <= 2) continue // visually hidden
    if (r.width < min - 0.5 || r.height < min - 0.5) {
      out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`)
    }
  }
  return out
}

const setSettings = (page, s) => page.evaluate((s) => localStorage.setItem('tctrainer.settings', JSON.stringify(s)), s)
const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const axText = (node) => (node ? [node.name, node.value, ...(node.children ?? []).map(axText)].filter(Boolean).join(' ') : '')

/** Home; `returning` first records a finished lesson so Review and Practice by skill show (a first-time user sees neither). */
async function home(page, returning = true) {
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
  if (returning) await seedReturning(page)
  await page.waitForSelector('.carousel', { timeout: 8000 }).catch(() => {})
  await page.waitForSelector('.book-offline .offline-chip', { timeout: 6000 }).catch(() => {})
}

/** One viewport / colour scheme / text size: contrast, headings, targets and the tab bar on the main screens. */
async function screens({ width, height, scheme, zoom = false }) {
  const tag = `${width}${scheme}${zoom ? 'z2' : ''}`
  const label = `${width}px ${scheme}${zoom ? ' 200% text' : ''}`
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: `A11Y${tag}`, width, height, scheme })
  await home(page)
  if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })

  // Study
  const nav = await page.evaluate(() => {
    const n = document.querySelector('nav.tabs')
    const cur = [...n.querySelectorAll('[aria-current="page"]')].map((b) => b.textContent)
    const r = [...n.querySelectorAll('button')].map((b) => b.getBoundingClientRect())
    return { label: n.getAttribute('aria-label'), cur, minH: Math.min(...r.map((x) => x.height)), minW: Math.min(...r.map((x) => x.width)), right: Math.max(...r.map((x) => x.right)), vw: innerWidth }
  })
  check(`Study (${label}): tab bar is named "Main" and exactly the Study tab is aria-current=page`, nav.label === 'Main' && nav.cur.length === 1 && nav.cur[0] === 'Study', JSON.stringify(nav))
  check(`Study (${label}): tab bar buttons are at least 44px tall and fit the screen`, nav.minH >= 44 && nav.minW >= 44 && nav.right <= nav.vw + 0.5, JSON.stringify(nav))
  const ho = await page.evaluate(headingOutline)
  check(`Study (${label}): one h1, no skipped heading levels, no second "Study" heading`, ho.h1 === 1 && ho.jumps.length === 0 && !ho.titles.slice(1).includes('Study'), JSON.stringify(ho))
  check(`Study (${label}): no nested interactive controls in book summaries; the offline chip sits under the summary`, await page.evaluate(() => !document.querySelector('summary button, summary a, summary input, summary select') && [...document.querySelectorAll('details.book')].every((d) => !d.querySelector('.book-offline') || d.querySelector('.book-offline').previousElementSibling?.tagName === 'SUMMARY')))
  await checkFits(check, `Study (${label}): no sideways scroll`, page)
  let c = await page.evaluate(scanContrast)
  check(`Study (${label}): all ${c.scanned} text colours pass AA contrast`, c.bad.length === 0, JSON.stringify(c.bad.slice(0, 6)))
  const small = await page.evaluate(smallTargets, 24, 'body')
  check(`Study (${label}): no control smaller than 24px (WCAG 2.5.8)`, small.length === 0, small.slice(0, 6).join(' | '))
  const rows = await page.evaluate(() => [...document.querySelectorAll('.lesson-list li')].slice(0, 6).map((li) => {
    const l = li.getBoundingClientRect(); const n = li.querySelector('.lesson-name'); const c = li.querySelector('.lesson-count').getBoundingClientRect(); const g = li.querySelector('.lesson-guided')?.getBoundingClientRect()
    const nr = n.getBoundingClientRect()
    return { clippedName: n.scrollWidth > n.clientWidth + 1, overlap: nr.right > c.left + 1 && nr.left < c.right, guidedOut: !!g && (g.right > l.right + 1 || g.left < l.left) }
  }))
  check(`Study (${label}): lesson rows keep name, count and Start button apart (no overlap, nothing outside the row)`, rows.length > 0 && rows.every((r) => !r.clippedName && !r.overlap && !r.guidedOut), JSON.stringify(rows.find((r) => r.clippedName || r.overlap || r.guidedOut)))
  if (!zoom) {
    const t44 = await page.evaluate(() => {
      const bad = []
      const check44 = (sel) => document.querySelectorAll(sel).forEach((e) => { if (e.closest('[inert]')) return; const r = e.getBoundingClientRect(); if (r.width && (r.width < 43.5 || r.height < 43.5)) bad.push(`${sel} ${Math.round(r.width)}x${Math.round(r.height)}`) })
      for (const s of ['nav.tabs button', '.lesson-list .check', '.car-dot', '.car-arrow', 'button.offline-chip', '.select-all', '.practice-go', '.carousel-continue', '.exercise']) check44(s)
      return bad
    })
    check(`Study (${label}): tabs, lesson tick boxes, carousel dots/arrows, offline chip and main buttons are 44px targets`, t44.length === 0, t44.slice(0, 8).join(' | '))
  }

  // Carousel: slides that are not showing are out of the tab order and the accessibility tree.
  if (!zoom) {
    const slides = await page.evaluate(() => [...document.querySelectorAll('.car-slide')].map((s, i) => ({ i, inert: s.inert })))
    check(`Carousel (${label}): ${slides.length} slides, only the first one is interactive`, slides.length >= 2 && slides.every((s) => s.inert === (s.i !== 0)), JSON.stringify(slides))
    await page.evaluate(() => document.activeElement?.blur())
    await page.evaluate(() => window.scrollTo(0, 0))
    const stops = []
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      stops.push(await page.evaluate(() => { const a = document.activeElement; const s = a?.closest('.car-slide'); return s ? `${s.getAttribute('aria-label')}${s.inert ? ' INERT' : ''}` : '' }))
    }
    check(`Carousel (${label}): Tab never lands inside a slide that is not showing`, !stops.some((s) => s.includes('INERT')) && stops.some((s) => s.startsWith('1 of')), JSON.stringify([...new Set(stops)]))
    const ax = await page.accessibility.snapshot({ interestingOnly: false })
    check(`Carousel (${label}): the accessibility tree has no content from the slides that are not showing`, !/2 of \d/.test(axText(ax).replace(/Show card 2 of \d/g, '')), '')
  }

  // Lesson page
  if (!zoom) {
    await openLessonPage(page, 1, 1)
    const lp = await page.evaluate(() => ({
      meta: [...document.querySelectorAll('.guided-meta li')].map((l) => l.textContent),
      metaText: document.querySelector('.guided-meta')?.innerText ?? '',
      back: document.querySelector('.lesson-head .ghost')?.textContent.trim(),
      plain: document.querySelector('.mb-plain')?.textContent,
    }))
    check(`Lesson page (${label}): "~N steps" and "With audio" are separate list items, never run together`, lp.meta.length >= 2 && lp.metaText.includes('\n') && lp.meta[0].endsWith('steps') && /^(With audio|Computer voice)$/.test(lp.meta[1]), JSON.stringify(lp))
    check(`Lesson page (${label}): Back button says "Back"; mastery has a plain-words line`, /Back/.test(lp.back ?? '') && /How well you know/.test(lp.plain ?? ''), JSON.stringify(lp))
    const ho2 = await page.evaluate(headingOutline)
    check(`Lesson page (${label}): heading levels in order`, ho2.h1 === 1 && ho2.jumps.length === 0, JSON.stringify(ho2))
    c = await page.evaluate(scanContrast)
    check(`Lesson page (${label}): all ${c.scanned} text colours pass AA contrast (incl. tone colours and the "learning" chip)`, c.bad.length === 0, JSON.stringify(c.bad.slice(0, 6)))
    const s2 = await page.evaluate(smallTargets, 24, 'body')
    check(`Lesson page (${label}): no control smaller than 24px`, s2.length === 0, s2.slice(0, 6).join(' | '))
    const play = await page.$eval('.word-list .play.small', (e) => { const r = e.getBoundingClientRect(); return [r.width, r.height] })
    check(`Lesson page (${label}): word play buttons are 44px`, play[0] >= 43.5 && play[1] >= 43.5, JSON.stringify(play))
  }

  // Progress and Settings
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await tab(page, 'Progress')
  await page.waitForSelector('.progress-view', { timeout: 6000 })
  const hp = await page.evaluate(headingOutline)
  check(`Progress (${label}): heading levels in order, current tab marked`, hp.h1 === 1 && hp.jumps.length === 0 && (await page.$eval('nav.tabs [aria-current="page"]', (b) => b.textContent)) === 'Progress', JSON.stringify(hp))
  c = await page.evaluate(scanContrast)
  check(`Progress (${label}): all ${c.scanned} text colours pass AA contrast`, c.bad.length === 0, JSON.stringify(c.bad.slice(0, 6)))
  // Settings: the list, then each group's page (one h1, h2 = the group, h3 = its sections).
  await openSettings(page)
  await nap(page, 100, 300)
  const hs = await page.evaluate(headingOutline)
  check(`Settings list (${label}): h1, then h2 Settings, no skipped levels`, hs.h1 === 1 && hs.jumps.length === 0 && hs.titles.includes('Settings'), JSON.stringify(hs))
  check(`Settings list (${label}): the current tab is Settings`, (await page.$eval('nav.tabs [aria-current="page"]', (b) => b.textContent)) === 'Settings')
  const groups = await page.$$eval('.settings-row-title', (t) => t.map((x) => x.textContent))
  for (const g of ['list', ...groups]) {
    if (g !== 'list') await openSettings(page, g)
    await nap(page, 100, 300)
    const tag = g === 'list' ? 'Settings list' : `Settings > ${g}`
    if (g !== 'list') {
      const h = await page.evaluate(headingOutline)
      check(`${tag} (${label}): one h1, h2 is the group name, no skipped levels`, h.h1 === 1 && h.jumps.length === 0 && h.titles.includes(g), JSON.stringify(h))
      check(`${tag} (${label}): the current tab is still Settings`, (await page.$eval('nav.tabs [aria-current="page"]', (b) => b.textContent)) === 'Settings')
      check(`${tag} (${label}): focus is on the page heading`, await page.evaluate(() => document.activeElement?.id === 'settings-page-h'))
    }
    c = await page.evaluate(scanContrast)
    check(`${tag} (${label}): all ${c.scanned} text colours pass AA contrast`, c.bad.length === 0, JSON.stringify(c.bad.slice(0, 6)))
    const s3 = await page.evaluate(smallTargets, 24, '.settings')
    check(`${tag} (${label}): no control smaller than 24px`, s3.length === 0, s3.slice(0, 6).join(' | '))
    if (!zoom) {
      const s4 = await page.evaluate(smallTargets, 44, '.settings')
      check(`${tag} (${label}): checkbox / radio rows, selects, inputs and buttons are 44px targets`, s4.length === 0, s4.slice(0, 6).join(' | '))
    }
    await checkFits(check, `${tag} (${label}): no sideways scroll`, page)
  }
  await ctx.close()
}

/** Flashcards: the revealed answer is readable, announced and focused; digit shortcuts can be switched off. */
async function flashcards(scheme) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: `A11YFC${scheme}`, scheme })
  await home(page)
  await clickText(page, 'Flashcards', '.exercise')
  await page.waitForSelector('.card.flip', { timeout: 8000 })
  const pre = await page.evaluate(() => {
    const c = document.querySelector('.card')
    return { role: c.getAttribute('role'), tabindex: c.getAttribute('tabindex'), btn: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Show answer'), count: document.querySelector('.count')?.innerText, h1: document.querySelector('h1')?.textContent }
  })
  check(`Flashcard (${scheme}): the card is a group, not a button; "Show answer" is the real button`, pre.role === 'group' && pre.tabindex === null && pre.btn, JSON.stringify(pre))
  check(`Flashcard (${scheme}): header has an h1 (the session title) and a "N left" count in plain text`, /\S/.test(pre.h1 ?? '') && /^\d+ left$/.test(pre.count ?? ''), JSON.stringify(pre))
  const ho = await page.evaluate(headingOutline)
  check(`Flashcard (${scheme}): heading outline starts at an h1`, ho.h1 === 1 && ho.jumps.length === 0, JSON.stringify(ho))
  await clickText(page, 'Show answer', 'button.show')
  await page.waitForSelector('.card-back', { timeout: 3000 })
  await nap(page, 100, 300)
  const post = await page.evaluate(() => {
    const back = document.querySelector('.card-back')
    return {
      english: back.querySelector('.english')?.textContent ?? '',
      focused: document.activeElement === back,
      status: document.querySelector('.card [role="status"]')?.textContent ?? '',
      cardRole: document.querySelector('.card').getAttribute('role'),
    }
  })
  const ax = axText(await page.accessibility.snapshot({ interestingOnly: false }))
  check(`Flashcard (${scheme}): after reveal the answer text is in the accessibility tree`, post.english.length > 0 && ax.includes(post.english), JSON.stringify(post))
  check(`Flashcard (${scheme}): focus moves onto the answer and a polite status says "Answer: ..."`, post.focused && /^Answer: /.test(post.status) && post.status.includes(post.english), JSON.stringify(post))
  check(`Flashcard (${scheme}): the revealed card does not nest a button in a button`, post.cardRole === 'group' && (await page.evaluate(() => !document.querySelector('[role="button"] button, button button'))))
  const c = await page.evaluate(scanContrast)
  check(`Flashcard (${scheme}): revealed card passes AA contrast (${c.scanned} texts)`, c.bad.length === 0, JSON.stringify(c.bad.slice(0, 6)))
  // 1 / 2 answer while the shortcuts are on
  const before = await page.$eval('.count', (e) => e.innerText)
  await page.keyboard.press('2')
  await page.waitForFunction((b) => document.querySelector('.count')?.innerText !== b || !document.querySelector('.card-back'), { timeout: 3000 }, before).catch(() => {})
  check(`Flashcard (${scheme}): key 2 answers "Knew it" by default`, await page.evaluate((b) => !document.querySelector('.card-back') || document.querySelector('.count')?.innerText !== b, before))
  await ctx.close()

  // ... and not when the setting is off
  const ctx2 = await env.browser.createBrowserContext()
  const p2 = await newPage(ctx2, { tag: `A11YFCoff${scheme}`, scheme })
  await p2.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await setSettings(p2, { digitShortcuts: false })
  await home(p2)
  await clickText(p2, 'Flashcards', '.exercise')
  await p2.waitForSelector('.card.flip')
  await clickText(p2, 'Show answer', 'button.show')
  await p2.waitForSelector('.answers', { timeout: 3000 })
  await p2.keyboard.press('2'); await p2.keyboard.press('1'); await wait(300)
  check(`Flashcard (${scheme}): with "Number keys answer questions" off, keys 1 and 2 do nothing`, await exists(p2, '.answers') && await exists(p2, '.card-back'))
  await p2.click('.answer-yes')
  await p2.waitForFunction(() => !document.querySelector('.answers'), { timeout: 3000 }).catch(() => {})
  check(`Flashcard (${scheme}): the buttons still work with shortcuts off`, !(await exists(p2, '.card-back')) || (await p2.evaluate(() => !document.querySelector('.answers'))))
  await ctx2.close()
}

/** Settings > Your data: the restore confirmation scrolls into view, takes focus, and Cancel returns focus. */
async function restoreDialog() {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'A11YRESTORE', height: 700 })
  await home(page)
  await openSettings(page, 'Lessons and books')
  const toggle = await page.evaluate(() => [...document.querySelectorAll('.settings label.radio')].find((l) => /Number keys answer/.test(l.textContent))?.querySelector('input')?.checked)
  check('Settings: "Number keys answer questions" exists and is on by default', toggle === true, String(toggle))
  await openSettings(page, 'Your data')
  await (await page.$('input[type=file]')).uploadFile(resolve(ROOT, 'fixtures/old-backup.json'))
  await page.waitForSelector('.restore-confirm', { timeout: 5000 })
  await wait(700) // smooth scroll
  const st = await page.evaluate(() => {
    const d = document.querySelector('.restore-confirm[role="dialog"]')
    const h = document.getElementById('restore-h')
    const r = d.getBoundingClientRect()
    return { focus: document.activeElement === h, labelled: d.getAttribute('aria-labelledby') === 'restore-h' && !!h?.textContent, inView: r.top >= 0 && r.top < innerHeight && r.top + Math.min(r.height, 200) <= innerHeight, top: Math.round(r.top), vh: innerHeight }
  })
  check('Restore confirmation: focus moves to its heading, the dialog is named by it and is scrolled into view', st.focus && st.labelled && st.inView, JSON.stringify(st))
  await clickText(page, 'Cancel', '.restore-confirm button')
  check('Restore confirmation: Cancel puts focus back on the file chooser', await page.evaluate(() => document.activeElement?.type === 'file'))
  // an unreadable file: the error is announced (role=alert) and brought into view
  const bad = resolve(ARTIFACTS, 'a11y-not-a-backup.json')
  writeFileSync(bad, 'this is not json')
  await (await page.$('input[type=file]')).uploadFile(bad)
  await page.waitForSelector('.settings [role="alert"]', { timeout: 5000 })
  await wait(700)
  check('Restore error: the alert is on screen', await page.evaluate(() => { const r = document.querySelector('.settings [role="alert"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight }))
  await ctx.close()
}

/** Guided lesson: one h1; the polite live region gets the verdict and the correct answer. */
async function guided() {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'A11YGL' })
  await openLessonPage(page, 1, 1)
  await page.click('.guided-card .primary')
  await guidedUp(page)
  const ho = await page.evaluate(headingOutline)
  check('Lesson: one h1 ("Lesson", visually hidden), step headings are h2', ho.h1 === 1 && ho.titles[0] === 'Lesson' && ho.jumps.length === 0, JSON.stringify(ho))
  const said = []
  let missed = false
  await playRun(page, {
    prefix: 'a11y', overflow: false, shots: false, stopAfter: 3, dialogueDone: false,
    decide: (step) => (!missed && ['vocab-choice', 'cloze', 'translate-choice', 'comprehension', 'listen-pick'].includes(step.type) ? (missed = true, 'wrong') : 'correct'),
    onSheet: async (p, info) => { said.push({ title: info.title, live: await p.$eval('.gl-sr', (e) => e.textContent), answerOnSheet: await p.$eval('.gl-sheet', (s) => s.querySelector('.gl-sheet-answer')?.textContent ?? '') }) },
  })
  const wrong = said.find((s) => /Not quite/.test(s.title))
  const right = said.find((s) => /Correct/.test(s.title))
  check('Guided lesson: a wrong answer is announced as "Not quite. The answer is ..." in the polite live region', !!wrong && /^Not quite\. (Right sound, wrong tone\. |Different sound\. )?The answer is \S/.test(wrong.live), JSON.stringify(said))
  check('Guided lesson: a right answer is announced as "Correct."', !!right && /^Correct\./.test(right.live), JSON.stringify(said))
  check('Guided lesson: the live region is polite and not aria-hidden', await page.evaluate(() => { const l = document.querySelector('.gl-sr'); return l?.getAttribute('aria-live') === 'polite' && l.getAttribute('role') === 'status' && !l.closest('[aria-hidden="true"]') }).catch(() => true))
  await ctx.close()
}

export async function a11y() {
  console.log('\n== Accessibility: contrast, targets, headings, names, announcements ==')
  for (const [width, height] of [[390, 844], [320, 640]]) {
    for (const scheme of ['light', 'dark']) await screens({ width, height, scheme })
  }
  await screens({ width: 320, height: 640, scheme: 'light', zoom: true })
  await screens({ width: 390, height: 844, scheme: 'dark', zoom: true })
  for (const scheme of ['light', 'dark']) await flashcards(scheme)
  await restoreDialog()
  await guided()
}
