// Home screen entry to guided lessons, and guided-lesson time counting toward the day.
import { resolve } from 'node:path'
import { ARTIFACTS, check, clickText, dbDump, env, errors, exists, newPage, seedReturning, text, wait, studyTab } from './harness.mjs'
import { installFake } from './board.mjs'
import { goalSlide } from './homegoal.mjs'
import { homeLayout } from './homelayout.mjs'

export async function homeGuided() {
  console.log('\n== Home: strip entry to guided lessons, review controls, lesson time ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HG' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.home[data-ready]')
  await page.waitForSelector('.carousel-continue', { timeout: 5000 }).catch(() => {})
  check('Home has no "Guided lessons" panel any more (no panel, no heading, no picker)', await page.evaluate(() => !document.querySelector('.guided-panel, .guided-picker, .guided-continue') && ![...document.querySelectorAll('.home h2, .home h3, .home summary')].some((h) => /Guided lessons|Choose another lesson/.test(h.textContent))))
  const label = await text(page, '.continue-slide')
  check('the continue slide names the lesson and has a progress hint', /Book \d+ · Lesson \d+/.test(label ?? '') && /of \d+ in Book \d+, \d+ completed overall/.test(label ?? ''), label ?? '')
  check('the continue slide has a Continue/Start button', await exists(page, '.carousel-continue'))
  check('lesson list rows have a Start / Do again button', await exists(page, '.lesson-guided'))
  // Study is three sub-tabs (Today | Practice | Lessons), each one screen. A brand-new user (no finished lesson, no reviewed
  // card) has no Practice tab yet: Today holds the XP box and the strip, Lessons the book list; no empty gaps, no hidden-but-focusable leftovers.
  const tabsOf = () => page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.study-tabs [role="tab"]')].map((b) => b.textContent),
    selected: document.querySelector('.study-tabs [aria-selected="true"]')?.textContent,
    wired: [...document.querySelectorAll('.study-tabs [role="tab"]')].every((b) => document.getElementById(b.getAttribute('aria-controls'))?.getAttribute('aria-labelledby') === b.id),
  }))
  const kidsOf = (id) => page.evaluate((id) => {
    const kids = [...document.getElementById(id).children].filter((k) => k.getBoundingClientRect().height > 0)
    return {
      kids: kids.map((k) => (String(k.className).match(/xp-card|carousel|review-panel|today/) ?? ['panel'])[0]),
      gaps: kids.slice(1).map((k, i) => Math.round(k.getBoundingClientRect().top - kids[i].getBoundingClientRect().bottom)),
    }
  }, id)
  let tabs = await tabsOf()
  check('Study has sub-tabs; a brand-new user sees Today and Lessons (no Practice yet), Today open, each tab wired to its panel', tabs.tabs.join('|') === 'Today|Lessons' && tabs.selected === 'Today' && tabs.wired, JSON.stringify(tabs))
  const fresh = await kidsOf('study-panel-today')
  const freshExtra = await page.evaluate(() => ({
    start: document.querySelector('.carousel-continue')?.textContent?.trim(),
    noReview: !document.querySelector('.review-panel, .today, .exercise, .exercise-list, #home-review-h, #home-practice-h'),
    lessonsHead: [...document.querySelectorAll('#study-panel-lessons h2')].map((h) => h.textContent).join('|'),
  }))
  check('brand-new user: Today is the XP box and the strip (no Review, no Practice by skill); Lessons is headed Lessons', JSON.stringify(fresh.kids) === '["xp-card","carousel"]' && freshExtra.noReview && freshExtra.lessonsHead === 'Lessons' && /^(Start|Continue)/.test(freshExtra.start ?? ''), JSON.stringify({ fresh, freshExtra }))
  check('brand-new user: no empty gap between the cards (same spacing everywhere)', fresh.gaps.length === 1 && fresh.gaps.every((g) => g >= 0 && g <= 24), JSON.stringify(fresh.gaps))
  check('Study fits one screen: the page does not scroll', await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1))
  await seedReturning(page)
  const practice = await page.evaluate(() => [...document.querySelectorAll('.review-panel button')].map((b) => b.textContent ?? ''))
  check('the review controls offer Review N due words (or Nothing due) and Practice weak words', practice.some((t) => /^(Review \d+ due words?|Nothing due)$/.test(t.trim())) && practice.some((t) => /^Practice weak words/.test(t.trim())), practice.join(' | '))
  tabs = await tabsOf()
  check('returning user: the sub-tabs are Today, Practice and Lessons', tabs.tabs.join('|') === 'Today|Practice|Lessons' && tabs.wired, JSON.stringify(tabs))
  const today = await kidsOf('study-panel-today')
  const order = await page.evaluate(() => {
    const strip = document.querySelector('.carousel'); const rev = document.querySelector('.review-panel'); const ex = document.querySelector('.today')
    const sr = strip.getBoundingClientRect(); const rr = rev.getBoundingClientRect()
    return {
      adjacent: strip.nextElementSibling === rev,
      stacked: sr.bottom <= rr.top + 1,
      inExercises: !!ex.querySelector('.practice-options, button.secondary.wide'),
      exOnPractice: !!ex.closest('#study-panel-practice'),
      btns: [...rev.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().height)),
      exName: ex.querySelector('h2')?.textContent,
      heads: ['today', 'practice', 'lessons'].map((t) => [...document.querySelectorAll(`#study-panel-${t} h2`)].filter((h) => !h.closest('.carousel')).map((h) => h.textContent).join('+')).join('|'),
      labelled: [...document.querySelectorAll('.review-panel, .today')].every((g) => g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby'))?.textContent),
    }
  })
  check('Today: XP box, strip, then the Due words / Weak words controls right below the strip', JSON.stringify(today.kids) === '["xp-card","carousel","review-panel"]' && order.adjacent && order.stacked && order.btns.length === 2 && order.btns.every((h) => h >= 43.5), JSON.stringify({ today, order }))
  check('Practice: the exercises by skill (not the review controls); one h2 per group, groups named by their headings', order.exOnPractice && !order.inExercises && order.exName === 'Practice by skill' && order.heads === 'Review|Practice by skill|Lessons' && order.labelled, JSON.stringify(order))
  check('the level/XP bar is the first thing on Today, once', await page.evaluate(() => document.getElementById('study-panel-today')?.firstElementChild?.classList.contains('xp-card') && document.querySelectorAll('.xp-card').length === 1))
  // Arrow keys move between the tabs (and open them); the part shown is kept when you come back to Study.
  await page.focus('#study-tab-today')
  await page.keyboard.press('ArrowRight')
  check('Study tabs: the right arrow opens and focuses Practice', await page.evaluate(() => document.activeElement?.id === 'study-tab-practice' && !document.getElementById('study-panel-practice').hidden && document.getElementById('study-panel-today').hidden))
  await page.keyboard.press('End')
  check('Study tabs: End opens Lessons, whose list scrolls inside (the page does not)', await page.evaluate(() => {
    const p = document.getElementById('study-panel-lessons')
    return document.activeElement?.id === 'study-tab-lessons' && !p.hidden && document.documentElement.scrollHeight <= window.innerHeight + 1
  }))
  await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Progress')?.click() })
  await page.waitForSelector('.progress-view', { timeout: 5000 }).catch(() => {})
  await page.evaluate(() => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === 'Study')?.click() })
  await page.waitForSelector('.home[data-ready]', { timeout: 5000 })
  check('Study tabs: the open part is kept after visiting another tab', await page.evaluate(() => document.querySelector('.study-tabs [aria-selected="true"]')?.textContent === 'Lessons'))
  await studyTab(page, 'today')
  check('no horizontal overflow at 390px', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  check('Today\'s goal is a slide in the strip (not a separate card on Home): one "Today\'s goal" heading, inside the carousel', await page.evaluate(() => !document.querySelector('.daily-goal') && [...document.querySelectorAll('.home h2, .home h3')].filter((h) => /Today.s goal/.test(h.textContent)).every((h) => !!h.closest('.carousel [data-slide="goal"]')) && document.querySelectorAll('.car-slide[data-slide="goal"] h2').length === 1))
  check('the level is a number in a ring (progressbar) in the one XP box, with the weekly bar to its right', await page.evaluate(() => {
    const ring = document.querySelector('.xp-card .xp-ring'); const w = document.querySelector('.xp-card .xp-week [role="progressbar"]')
    return !!ring && ring.getAttribute('role') === 'progressbar' && /^\d+$/.test(ring.textContent.trim()) && !!ring.getAttribute('aria-valuetext') && !!w && w.getBoundingClientRect().left >= ring.getBoundingClientRect().right - 1
  }))
  const head = await page.evaluate(() => {
    const h1 = document.querySelector('header.top h1').getBoundingClientRect(); const s = document.querySelector('header.top .streak-chip')
    const r = s?.getBoundingClientRect()
    return { label: s?.getAttribute('aria-label') ?? null, sameRow: !!r && r.top < h1.bottom && r.bottom > h1.top && r.left >= h1.right, h: Math.round(r?.height ?? 0), onlyOne: document.querySelectorAll('.streak-chip').length === 1 }
  })
  check('the streak counter sits in the header row beside the "TC Trainer" brand, with an accessible label', head.sameRow && head.onlyOne && /^(\d+ day streak.*|No streak yet)$/.test(head.label ?? ''), JSON.stringify(head))
  const carousel = await page.evaluate(() => ({ slides: document.querySelector('.carousel')?.getAttribute('data-slides'), dots: document.querySelectorAll('.car-dot').length, kind: document.querySelector('.car-slide')?.getAttribute('data-slide'), kinds: [...document.querySelectorAll('.car-slide')].map((e) => e.getAttribute('data-slide')).join(), h: document.querySelector('.carousel-continue')?.getBoundingClientRect().height }))
  check('signed out, no focus, nothing finished: the strip holds the continue slide then the goal slide (2 dots), with a 44px button', carousel.slides === '2' && carousel.dots === 2 && carousel.kind === 'continue' && carousel.kinds === 'continue,goal' && carousel.h >= 43.5, JSON.stringify(carousel))

  // On a phone the button can sit under the fixed tab bar until scrolled; a student scrolls it clear first.
  await page.$eval('.carousel-continue', (b) => b.scrollIntoView({ block: 'center' }))
  await wait(200)
  await page.click('.carousel-continue')
  await page.waitForSelector('.guided-app', { timeout: 10000 })
  check('tapping Continue opens a guided lesson', await exists(page, '.guided-app'))

  // Interact for a few seconds, then wait for the 30 s flush (or leave: the unmount flush saves it).
  for (let i = 0; i < 6; i++) { await page.mouse.move(40 + i * 10, 200); await wait(1000) }
  // The student switches away: the page turns hidden, which flushes the measured time.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await wait(800)
  const d = await dbDump(page)
  const day = (d.days ?? []).find((x) => x.lessonMs > 0)
  check('day record has lessonMs > 0 after time in a lesson', !!day && day.lessonMs >= 3000, JSON.stringify(day ?? d.days))
  await ctx.close()
  await expandedOnLoad()
  await nextInSequence()
  await carouselChecks()
  await goalSlide()
  await homeLayout()
  await homeChinese()
  await (await import('./sessionsize.mjs')).sessionSize()
}

/**
 * English words (3+ letters) left in a part of the screen, in its text and labels. Lesson content (anything with a lang,
 * pinyin, English lesson titles and word meanings in `drop`) and the names in `allow` are removed first; "XP" stays XP.
 */
const leftoverEnglish = (page, sel, { drop = '', allow = [] } = {}) => page.evaluate((sel, drop, allow) => {
  const roots = [...document.querySelectorAll(sel)]
  if (!roots.length) return [`(nothing matches ${sel})`]
  const out = []
  for (const root of roots) {
    const c = root.cloneNode(true)
    c.querySelectorAll(`[lang], .reading, .pinyin${drop ? `, ${drop}` : ''}`).forEach((e) => e.remove())
    const attrs = [...c.querySelectorAll('*'), c].flatMap((e) => ['aria-label', 'title', 'aria-valuetext', 'placeholder', 'alt'].map((a) => e.getAttribute(a) ?? ''))
    let all = `${c.textContent} ${attrs.join(' ')}`.replace(/\bXP\b|TC Trainer/g, ' ')
    for (const t of allow) all = all.split(t).join(' ')
    out.push(...(all.match(/[A-Za-z]{3,}/g) ?? []))
  }
  return [...new Set(out)]
}, sel, drop, [...allow, ...env.index.map((e) => e.title?.en).filter(Boolean)].sort((a, b) => b.length - a.length))

/** 繁體中文: the Study strip (this week's lessons, continue, practice), Practice, Lessons, a lesson page and a flashcard session. */
async function homeChinese() {
  console.log('\n== Home: the Study tab in 繁體中文 ==')
  const ctx = await env.browser.createBrowserContext()
  const zh = { uiLang: 'zh-TW', activeLessons: ['1-1', '1-2'] }

  // The strip with a group's weekly lessons (the fake board server), and finished lessons for the practice slide.
  const p = await newPage(ctx, { tag: 'HZ', width: 320, height: 640 })
  await p.setBypassServiceWorker(true)
  await p.setRequestInterception(true)
  await p.evaluateOnNewDocument((s) => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}'); localStorage.setItem('tctrainer.settings', s) } catch { /* ignore */ } }, JSON.stringify(zh))
  installFake(p, { role: 'user', focus: ['2-3', '2-4'], joined: true })
  await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await p.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await p.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seedLessons(p, [['1-1', 600], ['1-2', 500], ['1-3', 400], ['1-4', 300]])
  await p.reload({ waitUntil: 'networkidle0' })
  await p.waitForSelector('.carousel[data-slides="4"]', { timeout: 10000 })
  await p.waitForSelector('.car-slide[data-slide="focus"] .lb-practise', { timeout: 8000 }).catch(() => {})
  const focus = await p.$eval('.car-slide[data-slide="focus"]', (e) => e.textContent)
  check('zh: the weekly lessons card names lessons as 第 2 冊 · 第 3 課 and says "Class 3B正在學這些課程"', /第 2 冊 · 第 3 課/.test(focus) && /第 2 冊 · 第 4 課/.test(focus) && /Class 3B正在學這些課程/.test(focus), focus)
  check('zh: the continue card says 第 1 冊 · 第 5 課', /第 1 冊 · 第 5 課/.test((await text(p, '.continue-slide .continue-where')) ?? ''), (await text(p, '.continue-slide')) ?? '')
  const strip = await leftoverEnglish(p, '#study-panel-today', { allow: ['Class 3B'] })
  check('zh: no English left on Study > Today (XP box, every strip card, the review panel)', strip.length === 0, strip.join(' '))
  check('zh 320px: no horizontal overflow on Study > Today', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await p.screenshot({ path: resolve(ARTIFACTS, 'home-zh-today-320.png') })
  await p.close()

  // A returning learner: Practice, Lessons, a lesson page and a flashcard session.
  const q = await newPage(ctx, { tag: 'HZ2', width: 320, height: 640 })
  await q.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await q.evaluate((s) => localStorage.setItem('tctrainer.settings', s), JSON.stringify(zh))
  await q.reload({ waitUntil: 'networkidle0' })
  await q.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await seedReturning(q)
  const tabs = await q.$$eval('.study-tabs [role="tab"]', (b) => b.map((x) => x.textContent))
  check('zh: the Study sub-tabs are 今天 | 練習 | 課程', tabs.join('|') === '今天|練習|課程', tabs.join('|'))
  await studyTab(q, 'practice')
  await q.waitForSelector('.exercise-list .exercise:not([disabled])', { timeout: 8000 })
  const practice = await leftoverEnglish(q, '#study-panel-practice')
  check('zh: no English left on Study > Practice (skill names, descriptions, counts)', practice.length === 0, practice.join(' '))
  check('zh 320px: no horizontal overflow on Study > Practice', await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await q.screenshot({ path: resolve(ARTIFACTS, 'home-zh-practice-320.png') })
  await studyTab(q, 'lessons')
  await wait(300)
  const lessons = await leftoverEnglish(q, '#study-panel-lessons')
  check('zh: no English left on Study > Lessons (第 N 冊, N 課, legend, offline chips)', lessons.length === 0, lessons.join(' '))
  check('zh: the book list says 第 1 冊 and 第 1 課', await q.evaluate(() => document.querySelector('details.book .book-name')?.textContent === '第 1 冊' && document.querySelector('.lesson-name')?.textContent === '第 1 課'))
  await q.screenshot({ path: resolve(ARTIFACTS, 'home-zh-lessons-320.png') })
  await q.click('details.book[open] .lesson-open')
  await q.waitForSelector('section.lesson .word-list li', { timeout: 8000 })
  await wait(500)
  const page1 = await leftoverEnglish(q, 'section.lesson', { drop: '.word-english, .guided-title' })
  check('zh: no English left on a lesson page (header, lesson card, practice buttons, word status and levels)', page1.length === 0, page1.join(' '))
  check('zh: the lesson page title is 第 1 冊 · 第 1 課', (await text(q, 'section.lesson h2')) === '第 1 冊 · 第 1 課', (await text(q, 'section.lesson h2')) ?? '')
  check('zh 320px: no horizontal overflow on the lesson page', await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await q.screenshot({ path: resolve(ARTIFACTS, 'home-zh-lesson-320.png') })
  // Flashcards from the lesson page: the question, the answer and the session around them.
  await clickText(q, '字卡', '.lesson-exercise')
  await q.waitForSelector('section.review button.show', { timeout: 8000 })
  const front = await leftoverEnglish(q, 'section.review', { drop: '.english' })
  check('zh: no English left on a flashcard (prompt, tags, count, Show answer)', front.length === 0, front.join(' '))
  await q.click('section.review button.show')
  await q.waitForSelector('.answer-yes', { timeout: 5000 })
  const back = await leftoverEnglish(q, 'section.review', { drop: '.english, .card.flip > .sr-only' }) // the spoken answer repeats the word's English meaning
  check('zh: no English left on the revealed flashcard (answer buttons, Listen)', back.length === 0, back.join(' '))
  check('zh 320px: no horizontal overflow on a flashcard', await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await q.screenshot({ path: resolve(ARTIFACTS, 'home-zh-flashcard-320.png') })
  await q.close()
  await ctx.close()
}

/** The focus / continue strip against the fake board server: swipe, arrows, dots, no dismiss control, offline, flags, 320px. */
async function carouselChecks() {
  console.log('\n== Home: this week\'s focus and continue carousel ==')
  const ctx = await env.browser.createBrowserContext()
  const FOCUS = ['2-3', '2-4']
  const slides = (p) => p.$eval('.carousel', (e) => e.getAttribute('data-slides')).catch(() => null)
  const open = async (p, opts) => {
    await p.setBypassServiceWorker(true)
    await p.setRequestInterception(true)
    await p.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
    const f = installFake(p, opts)
    await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await p.waitForSelector('.home[data-ready]', { timeout: 10000 })
    return f
  }

  // ---- with a focus: two slides, focus first ------------------------------------------------
  const p = await newPage(ctx, { tag: 'HC' })
  const f = await open(p, { role: 'user', focus: FOCUS, joined: true })
  await p.waitForSelector('.carousel[data-slides="3"]', { timeout: 10000 })
  await p.waitForFunction(() => /The Braised Fish Is Very Delicious/.test(document.querySelector('.car-slide')?.textContent ?? ''), { timeout: 8000 }).catch(() => {})
  const first = await p.$eval('.car-slide[data-slide="focus"]', (e) => e.innerText.replace(/\s+/g, ' '))
  check('slide 1 is "This week\'s lessons" with both lessons as Book · Lesson', /This week's lessons/.test(first) && /Book 2 · Lesson 3/.test(first) && /Book 2 · Lesson 4/.test(first), first)
  check('the carousel sits right under the XP box', await p.evaluate(() => document.querySelector('.xp-card')?.nextElementSibling?.classList.contains('carousel')))
  check('only one fetch of /api/board/me, and only because the learner is signed in with Friends on', f.calls.filter((c) => c.path === '/api/board/me').length === 1)
  const ui = await p.evaluate(() => ({
    dots: [...document.querySelectorAll('.car-dot')].map((d) => ({ cur: d.getAttribute('aria-current'), w: d.getBoundingClientRect().width, h: d.getBoundingClientRect().height })),
    arrows: [...document.querySelectorAll('.car-arrow')].map((a) => ({ label: a.getAttribute('aria-label'), dis: a.disabled, w: a.getBoundingClientRect().width, h: a.getBoundingClientRect().height })),
    noX: !document.querySelector('.slide-x, [aria-label*="Hide this week"]'), region: document.querySelector('.carousel')?.getAttribute('aria-roledescription'),
    practice: [...document.querySelectorAll('.car-slide[data-slide="focus"] .lb-practise')].map((b) => ({ t: b.textContent, h: b.getBoundingClientRect().height, l: b.getAttribute('aria-label') })),
  }))
  check('three dots (focus, continue, goal; the first current) and prev/next arrows (prev disabled), all at least 44px tall', ui.dots.length === 3 && ui.dots[0].cur === 'true' && ui.dots[1].cur === null && ui.dots[2].cur === null && ui.arrows.length === 2 && ui.arrows[0].dis && !ui.arrows[1].dis && [...ui.dots, ...ui.arrows].every((b) => b.h >= 43.5) && ui.arrows.every((a) => a.w >= 43.5), JSON.stringify(ui))
  check('the carousel is announced as a carousel and the focus slide has no dismiss (x) control', ui.region === 'carousel' && ui.noX)
  check('one "Practice this lesson" button per lesson, 44px tall, each named for its lesson', ui.practice.length === 2 && ui.practice.every((b) => b.t === 'Practice this lesson' && b.h >= 43.5) && /Book 2 lesson 3/.test(ui.practice[0].l), JSON.stringify(ui.practice))
  await p.screenshot({ path: resolve(ARTIFACTS, 'home-carousel-focus-390.png') })
  // next arrow moves to the continue slide, the dot follows
  await p.click('.car-arrow[aria-label="Next card"]')
  await p.waitForFunction(() => { const t = document.querySelector('.car-track'); return Math.abs(t.scrollLeft - t.clientWidth) <= 2 }, { timeout: 4000 }).catch(() => {})
  const second = await p.evaluate(() => ({ cur: document.querySelector('.car-dot:nth-child(2)')?.getAttribute('aria-current'), left: Math.round(document.querySelector('.car-track').scrollLeft), w: Math.round(document.querySelector('.car-track').clientWidth), text: document.querySelector('.car-slide[data-slide="continue"]')?.innerText.replace(/\s+/g, ' ') }))
  check('next arrow scrolls to slide 2, "Start here" / "Book 1 · Lesson 1" with Start', second.cur === 'true' && Math.abs(second.left - second.w) <= 2 && /Start here/.test(second.text) && /Book 1 · Lesson 1/.test(second.text), JSON.stringify(second))
  await p.screenshot({ path: resolve(ARTIFACTS, 'home-carousel-continue-390.png') })
  // keyboard: focus the track, ArrowLeft goes back
  await p.focus('.car-track')
  await p.keyboard.press('ArrowLeft')
  await p.waitForFunction(() => document.querySelector('.car-track').scrollLeft <= 2, { timeout: 4000 }).catch(() => {})
  await wait(200)
  const kb = await p.evaluate(() => ({ cur: document.querySelector('.car-dot:nth-child(1)')?.getAttribute('aria-current'), left: document.querySelector('.car-track').scrollLeft, active: document.activeElement?.className }))
  check('keyboard: ArrowLeft on the strip returns to slide 1', kb.cur === 'true' && kb.left <= 2, JSON.stringify(kb))
  // a swipe is a native scroll: scroll the track by hand and the dot follows
  await p.$eval('.car-track', (t) => { t.style.scrollBehavior = 'auto'; t.scrollLeft = t.clientWidth })
  await p.waitForFunction(() => document.querySelector('.car-dot:nth-child(2)')?.getAttribute('aria-current') === 'true', { timeout: 4000 }).catch(() => {})
  check('swiping (scrolling) to slide 2 moves the dot, and the track snaps (scroll-snap)', (await p.$eval('.car-dot:nth-child(2)', (d) => d.getAttribute('aria-current'))) === 'true' && (await p.$eval('.car-track', (t) => getComputedStyle(t).scrollSnapType)).startsWith('x'))
  // Continue launches the guided lesson
  await p.$eval('.carousel-continue', (b) => b.click())
  await p.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('Start/Continue on slide 2 opens the guided lesson', await exists(p, '.guided-app'))
  await p.close()

  // ---- Practice this lesson opens that lesson; the focus cannot be hidden -----------
  const q = await newPage(ctx, { tag: 'HC2' })
  const f2 = await open(q, { role: 'user', focus: FOCUS, joined: true })
  await q.waitForSelector('.carousel[data-slides="3"]', { timeout: 10000 })
  await q.waitForSelector('.car-slide[data-slide="focus"] .lb-practise', { timeout: 8000 })
  check('the focus slide shows without any dismiss control, and nothing about hiding is stored', await q.evaluate(() => !document.querySelector('.slide-x') && !localStorage.getItem('tct.focusHidden')))
  await q.evaluate(() => localStorage.setItem('tct.focusHidden', '2000-01-03')) // a leftover key from the old dismiss feature must change nothing
  await q.reload({ waitUntil: 'networkidle0' })
  await q.waitForSelector('.carousel[data-slides="3"]', { timeout: 10000 }).catch(() => {})
  check('after a reload the focus slide is still there (3 slides): it is not hideable', (await slides(q)) === '3' && (await exists(q, '[data-slide="focus"]')))
  // offline: the last /me answer is cached, so the focus slide still shows
  const before = errors.length
  f2.offline = true
  await q.reload({ waitUntil: 'networkidle0' })
  await q.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await wait(800)
  check('offline: the focus slide still shows from the cached answer, and Home still renders', (await slides(q)) === '3')
  errors.length = before // the failed fetches above are the point of the test
  await q.evaluate(() => { document.querySelector('.car-slide[data-slide="focus"] .lb-practise')?.scrollIntoView({ block: 'center' }) })
  await q.click('.car-slide[data-slide="focus"] .lb-practise').catch(() => {})
  await q.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('"Practice this lesson" opens that guided lesson (Book 2 Lesson 3) from the Study tab', await exists(q, '.guided-app'))
  await q.close()

  // ---- focus + finished lessons: three slides, focus first, then continue, then practice --------------
  const t = await newPage(ctx, { tag: 'HC6' })
  await open(t, { role: 'user', focus: FOCUS, joined: true })
  await t.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seedLessons(t, [['1-1', 600], ['1-2', 500], ['1-3', 400], ['1-4', 300], ['1-5', 200], ['1-6', 100]])
  await t.reload({ waitUntil: 'networkidle0' })
  await t.waitForSelector('.carousel[data-slides="4"]', { timeout: 10000 })
  const three = await t.evaluate(() => ({
    kinds: [...document.querySelectorAll('.car-slide')].map((e) => e.getAttribute('data-slide')),
    dots: document.querySelectorAll('.car-dot').length,
    rows: [...document.querySelectorAll('.practice-list li')].map((li) => ({ id: li.getAttribute('data-lesson'), go: li.querySelector('.practice-go')?.getBoundingClientRect().height, t: li.querySelector('.practice-go')?.textContent.replace(/\s+/g, ' ').trim(), pct: li.querySelector('.practice-pct')?.textContent })),
    all: document.querySelector('.practice-all')?.textContent,
  }))
  check('focus + finished lessons: four slides in the order focus, continue, goal, practice, with four dots', three.kinds.join() === 'focus,continue,goal,practice' && three.dots === 4, JSON.stringify(three))
  check('practice slide: at most 3 rows, each with a 44px Practice button and a mastery percent, plus "See all 6 finished lessons"', three.rows.length === 3 && three.rows.every((r) => r.go >= 43.5 && /^Practice/.test(r.t) && /^\d+%$/.test(r.pct)) && /See all 6/.test(three.all ?? ''), JSON.stringify(three))
  await t.click('.car-arrow[aria-label="Next card"]')
  await t.waitForFunction(() => document.querySelector('.car-dot:nth-child(2)')?.getAttribute('aria-current') === 'true', { timeout: 4000 })
  await t.click('.car-arrow[aria-label="Next card"]')
  await t.waitForFunction(() => document.querySelector('.car-dot:nth-child(3)')?.getAttribute('aria-current') === 'true', { timeout: 4000 })
  check('the third slide is Today\'s goal', await t.$eval('.car-track', (tr) => Math.abs(tr.scrollLeft - 2 * tr.clientWidth) <= 2) && /Today's goal/.test((await text(t, '.car-slide[data-slide="goal"]')) ?? ''))
  await t.click('.car-arrow[aria-label="Next card"]')
  await t.waitForFunction(() => { const tr = document.querySelector('.car-track'); return document.querySelector('.car-dot:nth-child(4)')?.getAttribute('aria-current') === 'true' && Math.abs(tr.scrollLeft - 3 * tr.clientWidth) <= 2 }, { timeout: 4000 })
  check('Next reaches the practice slide; the Next arrow is then disabled', await t.$eval('.car-arrow[aria-label="Next card"]', (b) => b.disabled))
  await t.screenshot({ path: resolve(ARTIFACTS, 'home-carousel-practice-390.png') })
  await t.focus('.car-track')
  await t.keyboard.press('ArrowLeft')
  await t.waitForFunction(() => document.querySelector('.car-dot:nth-child(3)')?.getAttribute('aria-current') === 'true', { timeout: 4000 })
  check('keyboard ArrowLeft from the practice slide goes back to the goal slide', await t.evaluate(() => document.querySelector('.car-dot:nth-child(3)').getAttribute('aria-current') === 'true'))
  await t.click('.car-dot:nth-child(4)')
  await t.waitForFunction(() => document.querySelector('.car-dot:nth-child(4)')?.getAttribute('aria-current') === 'true', { timeout: 4000 })
  await t.click('.practice-all')
  await t.waitForFunction(() => { const r = document.querySelector('#home-lessons').getBoundingClientRect(); return r.top < 120 }, { timeout: 4000 }).catch(() => {})
  check('"See all" opens the Lessons tab with the lesson list in view', await t.evaluate(() => document.querySelector('.study-tabs [aria-selected="true"]')?.textContent === 'Lessons' && document.querySelector('#home-lessons').getBoundingClientRect().top < 200))
  await studyTab(t, 'today')
  await t.click('.practice-list li:first-child .practice-go')
  await t.waitForSelector('.guided-app', { timeout: 10000 }).catch(() => {})
  check('Practice on a finished lesson starts that guided lesson again', await exists(t, '.guided-app'))
  await seedLessons(t, []) // the browser context is shared with the checks below
  await t.close()

  // ---- no focus / flag off / signed out: nothing fetched or shown ------------------------------
  const n = await newPage(ctx, { tag: 'HC3' })
  const f3 = await open(n, { role: 'user', joined: true })
  await wait(600)
  check('a group without a focus: continue and goal slides only (2 dots)', (await slides(n)) === '2' && (await n.$$('.car-dot')).length === 2 && !(await exists(n, '[data-slide="focus"]')))
  await n.close()
  const o = await newPage(ctx, { tag: 'HC4' })
  const f4 = await open(o, { role: 'user', focus: FOCUS, joined: true, leaderboard: false })
  await wait(600)
  check('Friends off on the server: no board request at all and no focus slide', !f4.calls.some((c) => c.path.startsWith('/api/board')) && (await slides(o)) === '2' && !(await exists(o, '[data-slide="focus"]')))
  await o.close()
  const g = await newPage(ctx, { tag: 'HC5' })
  const before5 = errors.length
  const f5 = await open(g, { role: 'user', focus: FOCUS, joined: true, signedIn: false })
  await wait(600)
  errors.length = before5 // the browser logs the signed-out 401 of /api/account/me; that is the expected answer here
  check('signed out: no board request and no focus slide', !f5.calls.some((c) => c.path.startsWith('/api/board')) && (await slides(g)) === '2' && !(await exists(g, '[data-slide="focus"]')))
  await g.close()
  void f3

  // ---- 320px, light and dark, reduced motion -------------------------------------------------------
  for (const scheme of ['light', 'dark']) {
    const w = await newPage(ctx, { tag: `HC320${scheme}`, width: 320, height: 640, scheme })
    await w.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }])
    await open(w, { role: 'user', focus: FOCUS, joined: true })
    await w.waitForSelector('.carousel[data-slides="3"]', { timeout: 10000 })
    await w.waitForSelector('.car-slide[data-slide="focus"] .lb-practise', { timeout: 8000 })
    await wait(500)
    check(`no horizontal overflow at 320px (${scheme}, focus carousel)`, await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check(`320px (${scheme}): slides fit the track, buttons fit inside the card`, await w.evaluate(() => { const c = document.querySelector('.car-slide[data-slide="focus"]').getBoundingClientRect(); return [...document.querySelectorAll('.car-slide[data-slide="focus"] button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right + 1 }) }))
    check(`reduced motion (${scheme}): the strip does not animate its scrolling`, (await w.$eval('.car-track', (t) => getComputedStyle(t).scrollBehavior)) === 'auto')
    await w.screenshot({ path: resolve(ARTIFACTS, `home-carousel-${scheme}-320.png`) })
    await w.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
    await seedLessons(w, [['1-1', 600], ['1-2', 500], ['1-3', 400], ['1-4', 300], ['1-5', 200]])
    await w.reload({ waitUntil: 'networkidle0' })
    await w.waitForSelector('.carousel[data-slides="4"]', { timeout: 10000 })
    await w.$eval('.car-track', (t) => { t.scrollLeft = 3 * t.clientWidth })
    await wait(400)
    check(`no horizontal overflow at 320px (${scheme}, practice slide)`, await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check(`320px (${scheme}): practice rows and buttons fit inside the slide, no clipped text`, await w.evaluate(() => {
      const c = document.querySelector('.car-slide[data-slide="practice"] section').getBoundingClientRect()
      return [...document.querySelectorAll('.practice-list li, .practice-list button, .practice-all')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1 }) && [...document.querySelectorAll('.practice-text')].every((e) => e.scrollWidth <= e.clientWidth + 1)
    }))
    await w.screenshot({ path: resolve(ARTIFACTS, `home-carousel-practice-${scheme}-320.png`) })
    await seedLessons(w, [])
    await w.close()
  }
  await ctx.close()
}

/** Writes finished guided lessons into the app's database: rows are [lessonId, minutesAgo]. */
async function seedLessons(page, rows) {
  await page.evaluate((rows) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction('lessons', 'readwrite')
      const st = tx.objectStore('lessons')
      st.clear()
      for (const [lessonId, ago] of rows) st.put({ lessonId, completedAt: new Date(Date.now() - ago * 60000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 10, missed: {} })
      tx.oncomplete = () => { db.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), rows)
}

async function suggested(page) {
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.continue-slide .continue-where', { timeout: 8000 })
  return text(page, '.continue-slide .continue-where')
}

async function nextInSequence() {
  console.log('\n== Home: next guided lesson follows the last completed one ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HN' })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ dailyGoal: 40, activeLessons: ['1-1', '1-2'] })))
  await page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 10000 })
  await seedLessons(page, [['1-1', 500], ['1-2', 400], ['2-1', 20], ['2-2', 10]])
  check('B2L2 finished, only Book 1 ticked: Home suggests Book 2 Lesson 3', (await suggested(page)) === 'Book 2 · Lesson 3', await text(page, '.continue-slide'))
  const strip = await page.evaluate(() => ({ slides: document.querySelector('.carousel')?.getAttribute('data-slides'), kinds: [...document.querySelectorAll('.car-slide')].map((e) => e.getAttribute('data-slide')), dots: document.querySelectorAll('.car-dot').length, rows: [...document.querySelectorAll('.practice-list li')].map((li) => li.getAttribute('data-lesson')) }))
  check('with finished lessons the strip has continue, goal, then practice slides (3 dots)', strip.slides === '3' && strip.kinds.join() === 'continue,goal,practice' && strip.dots === 3 && strip.rows.length === 3, JSON.stringify(strip))
  await seedLessons(page, [['1-1', 500], ['1-2', 400], ['2-3', 20], ['2-4', 10]])
  check('latest completed is B2L4: suggests Book 2 Lesson 5 (not the ticked Book 1)', (await suggested(page)) === 'Book 2 · Lesson 5')
  await seedLessons(page, [['1-9', 20], ['1-10', 10]])
  check('last lesson of Book 1 done: suggests Book 2 Lesson 1', (await suggested(page)) === 'Book 2 · Lesson 1')
  await seedLessons(page, [['1-2', 30], ['1-3', 20], ['1-1', 10]])
  check('completed lessons are skipped: after B1L1 comes Book 1 Lesson 4', (await suggested(page)) === 'Book 1 · Lesson 4')
  await seedLessons(page, [])
  check('no history: first lesson of the first ticked book (Book 1 Lesson 1)', (await suggested(page)) === 'Book 1 · Lesson 1')
  check('no finished lessons: no practice slide (continue and goal only, 2 dots)', await page.evaluate(() => document.querySelector('.carousel')?.getAttribute('data-slides') === '2' && !document.querySelector('[data-slide="practice"]') && document.querySelectorAll('.car-dot').length === 2))
  await ctx.close()
}

/** Books with a ticked lesson open when Home loads; the rest are collapsed; a manual toggle survives re-renders. */
async function expandedOnLoad() {
  console.log('\n== Home: books with ticked lessons start expanded ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HB' })
  const open = () => page.evaluate(() => [...document.querySelectorAll('details.book')].map((d) => d.open))
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: ['2-1', '3-2'] })))
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('details.book')
  const o = await open()
  check('ticked lessons in Books 2 and 3 only: those two are expanded, the others collapsed', o.length >= 3 && o[0] === false && o[1] === true && o[2] === true && o.slice(3).every((x) => !x), JSON.stringify(o))
  // The learner opens Book 1 and closes Book 2; ticking a lesson (a re-render) must not undo either.
  await page.$eval('details.book:nth-of-type(1) summary', (s) => s.click())
  await page.$eval('details.book:nth-of-type(2) summary', (s) => s.click())
  await wait(200)
  await page.$eval('details.book:nth-of-type(1) .lesson-list input[type=checkbox]', (c) => c.click())
  await wait(300)
  const o2 = await open()
  check('manual toggles are kept after a selection change', o2[0] === true && o2[1] === false && o2[2] === true, JSON.stringify(o2))
  check('the toggles were saved on this device', await page.evaluate(() => { try { const v = JSON.parse(localStorage.getItem('tct.booksOpen')); return v['1'] === true && v['2'] === false } catch { return false } }))
  await page.evaluate(() => { localStorage.removeItem('tct.booksOpen'); localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: [] })) })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('details.book')
  const o3 = await open()
  check('nothing ticked anywhere and nothing saved: only the first book is expanded', o3[0] === true && o3.slice(1).every((x) => !x), JSON.stringify(o3))
  await ctx.close()
  await booksPersist()
}

/** The learner's expanded/collapsed choices survive a reload and beat the default-ticked starter lesson and later ticks. */
async function booksPersist() {
  console.log('\n== Home: book menus remember open/closed across launches ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HP' })
  const open = () => page.evaluate(() => [...document.querySelectorAll('details.book')].map((d) => d.open))
  const reload = async () => { await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('details.book') }
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('details.book')
  const ticked = await page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings') ?? '{}').activeLessons ?? null)
  const o0 = await open()
  check('first launch: Book 1 is open because it holds the default-ticked lesson 1-1, the rest are closed', o0[0] === true && o0.slice(1).every((x) => !x), JSON.stringify({ o0, ticked }))
  // A learner who never toggles anything: nothing is saved, on first load, after ticks arrive and after reloads.
  const saved = () => page.evaluate(() => localStorage.getItem('tct.booksOpen'))
  check('nothing is saved for a first launch where the learner toggled nothing', (await saved()) === null)
  await reload()
  await page.evaluate(() => { localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: ['2-1', '3-2'] })) })
  await reload()
  const oR = await open()
  check('without saved state only the ticked books open (2 and 3), on every reload, and still nothing is saved', oR[0] === false && oR[1] === true && oR[2] === true && oR.slice(3).every((x) => !x) && (await saved()) === null, JSON.stringify({ oR, saved: await saved() }))
  await page.evaluate(() => { localStorage.removeItem('tctrainer.settings') })
  await reload()
  // close Book 1 and open Book 3, then relaunch
  await page.$eval('details.book:nth-of-type(1) summary', (s) => s.click())
  await page.$eval('details.book:nth-of-type(3) summary', (s) => s.click())
  await wait(200)
  await reload()
  const o1 = await open()
  check('after a reload Book 1 stays closed (the default tick does not force it open) and Book 3 stays open', o1[0] === false && o1[2] === true && o1.filter(Boolean).length === 1, JSON.stringify(o1))
  // a tick arriving later (as a sync would deliver) does not reopen the closed Book 1
  await page.$eval('details.book:nth-of-type(1) .lesson-list input[type=checkbox]', (c) => c.click())
  await wait(300)
  await page.$eval('details.book:nth-of-type(1) .lesson-list li:nth-child(2) input[type=checkbox]', (c) => c.click())
  await wait(300)
  const o2 = await open()
  check('ticking lessons in the closed Book 1 does not reopen it', o2[0] === false && o2[2] === true, JSON.stringify(o2))
  await reload()
  check('and still closed after another reload with those ticks', (await open())[0] === false)
  // saved state is per book: a book with no saved state follows the tick rule (Book 4 ticked, never toggled)
  await page.evaluate(() => { localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: ['1-1', '4-1'] })) })
  await reload()
  const o4 = await open()
  check('a book without saved state falls back to the tick rule (Book 4 opens), saved Book 1 stays closed, saved Book 3 stays open', o4[0] === false && o4[2] === true && o4[3] === true && o4[1] === false, JSON.stringify(o4))
  // malformed storage is ignored
  await page.evaluate(() => { localStorage.setItem('tct.booksOpen', '{not json'); localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: ['2-1'] })) })
  await reload()
  const o5 = await open()
  check('malformed saved state is ignored: the tick rule applies (only Book 2 open) and the page works', o5[1] === true && o5.filter(Boolean).length === 1, JSON.stringify(o5))
  await page.$eval('details.book:nth-of-type(2) summary', (s) => s.click())
  await wait(200)
  await reload()
  check('and a fresh toggle after bad storage is saved again', (await open())[1] === false && (await page.evaluate(() => localStorage.getItem('tct.booksOpen'))) === '{"2":false}')
  // layout of the section, narrow and dark
  for (const scheme of ['light', 'dark']) {
    const w = await newPage(ctx, { tag: `HP320${scheme}`, width: 320, height: 640, scheme })
    await w.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await w.waitForSelector('.home[data-ready]', { timeout: 10000 })
    await seedReturning(w)
    check(`no horizontal overflow at 320px (${scheme}, review controls under the strip)`, await w.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check(`320px (${scheme}): review buttons fit inside their panel and are 44px tall`, await w.evaluate(() => { const c = document.querySelector('.review-panel').getBoundingClientRect(); return [...document.querySelectorAll('.review-panel button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right + 1 && r.height >= 43.5 }) }))
    await w.screenshot({ path: resolve(ARTIFACTS, `home-review-${scheme}-320.png`) })
    await w.close()
  }
  await ctx.close()
}
