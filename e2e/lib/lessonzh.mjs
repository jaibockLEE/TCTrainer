// The guided lesson in 繁體中文 (Settings -> Language, uiLang 'zh-TW'), run by the lesson suite: plays the first screens of the
// target lesson at 320 px (teach cards, the dialogue, new words, pinyin drills, a right and a wrong answer, out of hearts, the
// leave dialog, the partial summary) and checks that no English interface text is left. Lesson content stays as in the books
// (English meanings, lesson and dialogue titles, grammar notes, pinyin), so it is taken out before looking: the elements that
// render it (data-content, .gl-english, .reading, ...) and the lesson's own English title.
// Not driven here: word order (being rebuilt for drag and drop) and the PinyinBuild answer line (.pb, shared with practice).
import {
  answerSyllables, check, env, exists, loadLessonJson, nap, newPage, overflow, readStep, shot, studyTab, tonesOf, wait,
} from './harness.mjs'

/** Elements that show lesson content (or another screen's component) rather than this screen's own words. */
const CONTENT = [
  '[data-content]', '.gl-english', '.gl-sub', '.reading', '[lang="zh-Latn-pinyin"]', '.st-english', '.st-option-body',
  '.gl-pattern', '.gl-sheet-answer strong', '.gl-setting', '.pb', '.goal-recap', '.xp-run', '.celebration', '.gl-weekly',
  // "N words moved up" / "X is now Seen": words from components/masteryView.ts (the mastery screens' own labels).
  '[data-testid=mastery-moved]',
].join(', ')
/** Accessible names that carry lesson content (an English line or meaning) after the Chinese words. */
const CONTENT_NAMES = '.gl-word-tap, .gl-example .play, .gl-turn .play, .gl-use .play, .gl-line-actions .gl-mini:first-child, section.gl-dialogue, .wr-cue .st-play, .pb, .pb *, .goal-recap *, .xp-run *, .celebration *'

/** English words (3+ letters) left in the interface of `root`, after the content is taken out. */
async function leftovers(page, root, strip) {
  return page.evaluate((root, content, names, strip) => {
    const el = document.querySelector(root)
    if (!el) return { missing: true, words: [], names: [] }
    const copy = el.cloneNode(true)
    copy.querySelectorAll(content).forEach((e) => e.remove())
    let text = copy.textContent ?? ''
    for (const s of strip) if (s) text = text.split(s).join(' ')
    const clean = (t) => t.replace(/\bXP\b|TC Trainer/g, ' ')
    const words = [...new Set(clean(text).match(/[A-Za-z]{3,}/g) ?? [])]
    const bad = []
    for (const e of el.querySelectorAll('[aria-label], [title]')) {
      if (e.matches(names) || e.closest('[data-content]')) continue
      for (const a of ['aria-label', 'title']) {
        let v = e.getAttribute(a)
        if (!v) continue
        for (const s of strip) if (s) v = v.split(s).join(' ')
        if (/[A-Za-z]{3,}/.test(clean(v))) bad.push(`${a}="${e.getAttribute(a)}"`)
      }
    }
    return { words, names: bad, sample: clean(text).replace(/\s+/g, ' ').trim().slice(0, 160) }
  }, root, CONTENT, CONTENT_NAMES, strip)
}

/** The lesson's own English (titles, speaker names, lines), taken out of the text before looking for English. */
function contentStrings(lesson) {
  const out = [lesson.title?.en]
  for (const d of lesson.dialogues ?? []) {
    out.push(d.title?.en)
    for (const sp of Object.values(d.speakers ?? {})) out.push(sp.name?.en)
    for (const l of d.lines ?? []) out.push(l.english)
  }
  for (const g of lesson.grammar ?? []) out.push(g.title?.en)
  return out.filter(Boolean).sort((a, b) => b.length - a.length)
}

async function pinyin(page, step, how) {
  const syls = answerSyllables(step)
  if (!syls.length) throw new Error(`cannot split ${step.answer}`)
  const tones = tonesOf(step.answer, syls.length)
  const parts = syls.map((s, i) => [s, tones[i]])
  if (how === 'wrong') {
    const spare = [...step.options]
    for (const s of syls) spare.splice(spare.indexOf(s), 1)
    parts[0] = [spare[0] ?? syls[0], spare[0] ? 1 : (tones[0] % 4) + 1]
  }
  for (const [syl, tone] of parts) {
    const tile = await page.evaluateHandle((syl) => [...document.querySelectorAll('button.pb-tile:not(:disabled)')].find((b) => b.textContent.trim() === syl), syl)
    const t = tile?.asElement()
    if (!t) throw new Error(`no tile ${syl}`)
    await t.evaluate((e) => e.scrollIntoView({ block: 'center' })); await t.click()
    const b = await page.$(`.pb-tone[data-tone="${tone}"]`)
    await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b.click()
  }
  const c = await page.$('[data-pb-check]')
  await c.evaluate((e) => e.scrollIntoView({ block: 'center' })); await c.click()
}

/** Answers one exercise step ('right' / 'wrong'); false when this driver does not handle the step type. */
async function answer(page, step, how) {
  const t = step.type
  if (t === 'vocab-choice' && step.pick === 'tiles') { await pinyin(page, step, how); return true }
  if (['vocab-choice', 'cloze', 'translate-choice', 'comprehension', 'listen-pick'].includes(t)) {
    const ai = t === 'vocab-choice' || t === 'translate-choice' ? step.options.indexOf(step.answer) : t === 'cloze' ? step.options.indexOf(step.segs[step.blank].h) : step.answerIndex
    const i = how === 'wrong' ? (ai + 1) % step.options.length : ai
    const b = (await page.$$('.st-choices .choice'))[i]
    await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b.click()
    return true
  }
  return false
}

export async function lessonChinese(browser) {
  const T = env.target
  console.log(`\n== ZH: guided lesson ${T.id} in 繁體中文, 320px ==`)
  const lesson = loadLessonJson(T.id)
  const strip = contentStrings(lesson)
  const ctx = await browser.createBrowserContext()
  const page = await newPage(ctx, { width: 320, height: 640, tag: 'ZH' })
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), uiLang: 'zh-TW' })) } catch { /* ignore */ }
  })
  await page.goto(env.base + '/', { waitUntil: 'load' })
  await page.waitForSelector('details.book', { timeout: 15000 })
  check('ZH: the app runs in Chinese (<html lang="zh-Hant-TW">)', (await page.evaluate(() => document.documentElement.lang)) === 'zh-Hant-TW')
  // The book and lesson rows are found by their numbers, whatever words surround them.
  await studyTab(page, 'lessons')
  const opened = await page.evaluate((book, lesson) => {
    const num = (el, n) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(el?.textContent.trim() ?? '')
    const d = [...document.querySelectorAll('details.book')].find((x) => num(x.querySelector('.book-name'), book))
    if (!d) return false
    d.open = true
    const b = [...d.querySelectorAll('.lesson-open')].find((x) => num(x.querySelector('.lesson-name'), lesson))
    b?.click()
    return !!b
  }, T.book, T.lesson)
  check('ZH: the lesson opens from the book list', opened)
  await page.waitForSelector('.guided-card .primary', { timeout: 8000 })
  await page.click('.guided-card .primary')
  await page.waitForSelector('.guided', { timeout: 10000 })

  const seen = new Map() // screen kind -> leftovers
  const audit = async (kind, root = '.guided') => {
    if (seen.has(kind)) return
    await nap(page, 120, 300)
    const r = await leftovers(page, root, strip)
    const o = await overflow(page)
    seen.set(kind, { ...r, overflow: o.sw > o.iw || o.wide.length > 0 ? o : null })
    await shot(page, `zh-320-${kind}`)
  }

  let rightDone = false, outSeen = false, guard = 0
  while (guard++ < 120 && !outSeen) {
    if (await exists(page, '.gl-out')) {
      await audit('out-of-hearts')
      outSeen = true
      await page.click('.gl-out-actions .secondary') // Continue without hearts: the answers stay, so leaving shows the summary
      await nap(page, 150, 300)
      break
    }
    if (await exists(page, '.gl-teach-wrap')) {
      const kind = await page.evaluate(() => document.querySelector('.gl-dialogue') ? 'dialogue' : document.querySelector('.gl-vocab') ? 'vocab' : document.querySelector('.gl-pattern') ? 'grammar' : 'text')
      await audit(`teach-${kind}`)
      if (kind === 'vocab') for (const b of await page.$$('.gl-vocab-card .gl-hear')) { await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); await b.click() }
      await page.waitForFunction(() => !document.querySelector('.gl-teach-wrap .gl-continue')?.disabled, { timeout: 15000 })
      const sig = await page.$eval('.gl-teach-wrap', (w) => w.innerText.slice(0, 300))
      await page.$eval('.gl-teach-wrap .gl-continue', (b) => { b.scrollIntoView({ block: 'center' }); b.click() })
      await page.waitForFunction((was) => { const w = document.querySelector('.gl-teach-wrap'); return !w || w.innerText.slice(0, 300) !== was }, { timeout: 4000 }, sig).catch(() => {})
      continue
    }
    if (await exists(page, '.gl-sheet-almost')) {
      await audit('sheet-almost')
      await wait(300); await page.click('.gl-sheet-almost .gl-try-again'); await nap(page, 150, 300)
      continue
    }
    if (await exists(page, '.gl-sheet')) {
      const right = await page.$eval('.gl-sheet', (s) => s.classList.contains('gl-sheet-right'))
      await audit(right ? 'sheet-right' : 'sheet-wrong')
      await wait(300)
      const el = await page.$('.gl-sheet')
      await page.$eval('.gl-sheet .gl-continue', (b) => b.click())
      await page.waitForFunction((e) => !e.isConnected, { timeout: 4000 }, el).catch(() => {})
      continue
    }
    const step = await readStep(page)
    if (!step) { await nap(page, 60, 150); continue }
    await audit(`step-${step.type}${step.pick === 'tiles' ? '-tiles' : ''}`)
    if (step.type === 'speak-line') { await page.click('.sl-skip'); await nap(page, 100, 300); continue }
    if (step.type === 'write-word') { await page.click('.wr-skips button'); await nap(page, 100, 300); continue }
    const how = rightDone ? 'wrong' : 'right'
    if (!(await answer(page, step, how))) break // match pairs / word order: enough has been seen
    if (how === 'right') rightDone = true
    await page.waitForSelector('.gl-sheet', { timeout: 6000 })
  }

  // The leave dialog, then the partial summary.
  await page.click('.gl-exit'); await nap(page, 150, 400)
  check('ZH: the leave dialog opens', await page.$eval('dialog.gl-dialog', (d) => d.open))
  await audit('leave-dialog', 'dialog.gl-dialog')
  await page.click('.gl-dialog-actions .danger')
  await page.waitForSelector('.gl-summary', { timeout: 6000 })
  await page.waitForSelector('.celebration-continue', { timeout: 800 }).then(() => page.click('.celebration-continue')).catch(() => {})
  await audit('summary', '.gl-summary')

  const kinds = [...seen.keys()]
  console.log('ZH screens:', kinds.join(', '))
  for (const k of ['teach-dialogue', 'teach-vocab', 'sheet-right', 'sheet-wrong', 'out-of-hearts', 'leave-dialog', 'summary']) {
    check(`ZH: reached the ${k} screen`, seen.has(k), kinds.join(','))
  }
  check('ZH: an exercise step was shown', kinds.some((k) => k.startsWith('step-')), kinds.join(','))
  for (const [k, r] of seen) {
    check(`ZH ${k}: no English interface words left`, !r.missing && r.words.length === 0, `${r.words.join(' ')} | ${r.sample}`)
    check(`ZH ${k}: accessible names and titles are in Chinese`, r.names.length === 0, r.names.slice(0, 4).join(' ; '))
    check(`ZH ${k}: no sideways overflow at 320px`, !r.overflow, JSON.stringify(r.overflow))
  }
  const sheet = await page.evaluate(() => document.querySelector('.gl-summary h1')?.textContent)
  check('ZH: the partial summary says 課程提早結束', sheet === '課程提早結束', sheet)
  await page.close()
  await ctx.close()
}
