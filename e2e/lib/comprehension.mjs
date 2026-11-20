// Comprehension steps show the lines they ask about (components/lesson/steps/Snippet.tsx, lib/lesson/snippet.ts), run by
// the lesson suite. Book 1 Lesson 1 has authored comprehension questions; a saved run of it is seeded whose next steps are
// its first authored question and a generated "Who said …?" one (the shape of a real saved run: R1's, from the target
// lesson), so the steps come up at once instead of after a whole lesson. Checks: the asked line is shown and marked, with
// the line before it, Chinese only before grading (no pinyin, no English), ▶ plays the lesson recording, "Show the whole
// dialogue" expands in place (same step, no progress lost), the English is revealed after grading, "Who said" hides the
// asked line's speaker until graded, the Chinese interface at 320 px fits. Screenshots: artifacts/lesson-comp-*.png.
import { check, env, loadLessonJson, nap, newPage, overflow, putStore, setScheme, shot, wait } from './harness.mjs'

const LESSON = '1-1'

/** Two comprehension steps of lesson 1-1: its first authored one and a who-said one (as lib/lesson/generate.ts makes them). */
function steps(lesson) {
  const authored = lesson.steps.find((s) => s.type === 'comprehension' && s.lineRefs?.length)
  const d = lesson.dialogues[0]
  const line = d.lines.find((l, i) => i > 0 && i < d.lines.length - 1 && l.practice !== false && d.lines.filter((x) => x.hanzi === l.hanzi).length === 1)
  const names = Object.entries(d.speakers).map(([key, s]) => ({ key, en: s.name.en }))
  const who = {
    id: `comprehension:who-${line.id}`, type: 'comprehension', phase: 'dialogue', attempt: 0, dialogueId: d.id,
    question: `Who said “${line.hanzi}”?`, options: names.map((n) => n.en), answerIndex: names.findIndex((n) => n.key === line.speaker), lineRefs: [line.id],
  }
  return { authored: { ...authored, attempt: 0 }, who, line, d }
}

/** A saved run of lesson 1-1 about to ask `queue` (built on the shape of a real saved run). */
function seededRow(template, queue) {
  const bytes = env.index.find((l) => l.id === LESSON)?.bytes
  const state = {
    ...template.snapshot.state, phase: 'practice', plan: queue, queue, current: queue[0], status: 'asking', verdict: null, almostUsed: false,
    total: queue.length, resolved: 0, progress: 0, results: [], skipped: 0, partial: null, writes: [], skipWriting: false, restarts: 0, xp: 0,
  }
  return { ...template, lessonId: LESSON, savedAt: Date.now(), sig: bytes, at: 1, of: queue.length, lastUsed: [], snapshot: { ...template.snapshot, state, recordedXp: 0 } }
}

/** What the snippet shows now. */
const snippetState = (page) => page.evaluate(() => {
  const root = document.querySelector('[data-testid=snippet]')
  if (!root) return null
  const lines = [...root.querySelectorAll('.st-snip-line')].map((li) => ({
    id: li.dataset.lineId, asked: li.dataset.asked === 'true', hidden: li.dataset.hiddenSpeaker === 'true',
    speaker: li.querySelector('.st-snip-speaker')?.textContent ?? '', avatar: li.querySelector('.st-snip-avatar')?.textContent ?? '',
    hanzi: li.querySelector('.st-snip-hanzi')?.textContent ?? '', reading: !!li.querySelector('.reading'), english: li.querySelector('.st-snip-english')?.textContent ?? '',
    play: li.querySelector('.st-snip-play')?.getAttribute('aria-label') ?? '', playBox: (() => { const r = li.querySelector('.st-snip-play')?.getBoundingClientRect(); return r ? [Math.round(r.width), Math.round(r.height)] : null })(),
    sideOf: li.getBoundingClientRect().left,
  }))
  const q = document.querySelector('.st-comp-question')
  const choices = [...document.querySelectorAll('.st-choices .choice')]
  return {
    label: root.getAttribute('aria-label'), listLabel: root.querySelector('ol')?.getAttribute('aria-label'), lines,
    playAll: root.querySelector('.st-snip-playall')?.textContent ?? '', more: root.querySelector('.st-snip-more')?.textContent ?? null,
    expanded: root.querySelector('.st-snip-more')?.getAttribute('aria-expanded') ?? null,
    snippetAboveQuestion: !!q && !!(root.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING),
    question: q?.textContent ?? '', choices: choices.length, stepId: document.querySelector('.gl-step')?.dataset.stepId,
  }
})

/** Clicks ▶ on a line and watches the lesson recording: an audio element on lessons/audio that starts playing. */
const playLine = (page, lineId) => page.evaluate((lineId) => new Promise((res) => {
  const li = document.querySelector(`.st-snip-line[data-line-id="${lineId}"]`)
  li.querySelector('.st-snip-play').click()
  const t0 = performance.now()
  let active = false
  const iv = setInterval(() => {
    if (li.classList.contains('st-snip-active')) active = true
    const el = [...(window.__media ?? [])].find((m) => String(m.src).includes('lessons/audio'))
    const playing = !!el && (!el.paused || el.currentTime > 0)
    if ((playing && active) || performance.now() - t0 > 6000) { clearInterval(iv); res({ active, playing, src: el?.src ?? null, ct: el?.currentTime ?? null }) }
  }, 25)
}), lineId)

async function answer(page, i) {
  const b = (await page.$$('.st-choices .choice'))[i]
  await b.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await b.click()
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await nap(page, 100, 300)
}
async function next(page) {
  await wait(300) // the sheet ignores Continue for its first 250 ms (FeedbackSheet.go)
  await page.click('.gl-sheet .gl-continue')
  await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 })
  await nap(page, 100, 300)
}

/** Light and dark screenshots at 390 (artifacts/lesson-comp-<name>-390-<scheme>.png). */
async function shots(page, name) {
  await page.evaluate(() => document.querySelector('.gl-step')?.scrollIntoView({ block: 'start' }))
  for (const scheme of ['light', 'dark']) {
    await setScheme(page, scheme)
    await wait(150)
    await shot(page, `comp-${name}-390-${scheme}`)
  }
  await setScheme(page, 'light')
}

/** Opens lesson 1-1 from its saved run (Resume) in the given page; Chinese UI finds the rows by their numbers. */
async function resume(page) {
  await page.evaluate(() => { const t = document.getElementById('study-tab-lessons'); if (t && t.getAttribute('aria-selected') !== 'true') t.click() })
  await page.waitForSelector('details.book')
  await page.evaluate(() => {
    const num = (el, n) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(el?.textContent.trim() ?? '')
    const d = [...document.querySelectorAll('details.book')].find((x) => num(x.querySelector('.book-name'), 1))
    d.open = true
    ;[...d.querySelectorAll('.lesson-open')].find((x) => num(x.querySelector('.lesson-name'), 1)).click()
  })
  await page.waitForSelector('.guided-card .primary', { timeout: 8000 })
  await page.click('.guided-card .primary')
  await page.waitForSelector('[data-testid=snippet]', { timeout: 10000 })
  await nap(page, 100, 300)
}

async function seed(page, row, { zh = false } = {}) {
  await page.goto(env.base + '/', { waitUntil: 'load' })
  await page.waitForSelector('details.book')
  if (zh) await page.evaluate(() => localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), uiLang: 'zh-TW' })))
  await putStore(page, 'lessonRuns', row)
  if (zh) { await page.reload({ waitUntil: 'load' }); await page.waitForSelector('details.book') }
}

export async function comprehensionSnippetChecks(ctx, template) {
  console.log('\n== Comprehension: the lines a question is about are shown with it ==')
  if (!template?.snapshot?.state) { check('comprehension: a saved run to build on (R1 captured one)', false); return }
  const lesson = loadLessonJson(LESSON)
  const { authored, who, line, d } = steps(lesson)
  const ref = authored.lineRefs[0]
  const refIdx = d.lines.findIndex((l) => l.id === ref)

  // ---- English, 390 ----
  const page = await newPage(ctx, { tag: 'COMP' })
  try {
    await seed(page, seededRow(template, [authored, who]))
    await resume(page)
    let s = await snippetState(page)
    check('comprehension: the question comes with its lines (a labelled list above the question)', s && s.label === 'The lines this question is about' && s.snippetAboveQuestion && s.choices === authored.options.length, JSON.stringify(s))
    check('comprehension: the asked line is shown and marked, with the line before it, 3 lines at most',
      s && s.lines.some((l) => l.id === ref && l.asked) && (refIdx === 0 || s.lines.some((l) => l.id === d.lines[refIdx - 1].id && !l.asked)) && s.lines.length <= 3,
      JSON.stringify(s?.lines.map((l) => [l.id, l.asked])))
    check('comprehension: lines show speaker and Chinese, no pinyin or English before answering',
      s && s.lines.every((l) => l.hanzi && l.speaker && !l.reading && !l.english), JSON.stringify(s?.lines))
    check('comprehension: every line has a labelled ▶ of at least 44 px', s && s.lines.every((l) => /^Play line \d+$/.test(l.play) && l.playBox[0] >= 44 && l.playBox[1] >= 44), JSON.stringify(s?.lines.map((l) => [l.play, l.playBox])))
    check('comprehension: "Play these lines" and "Show the whole dialogue" offered', s?.playAll === '▶ Play these lines' && s?.more === 'Show the whole dialogue' && s?.expanded === 'false', JSON.stringify(s))
    await shots(page, 'authored')
    const played = await playLine(page, ref)
    check('comprehension: ▶ plays the line from the lesson recording', played.active && played.playing && /lessons\/audio\//.test(played.src ?? ''), JSON.stringify(played))
    const o = await overflow(page)
    check('comprehension: no horizontal overflow at 390', o.sw <= o.iw && !o.wide.length, JSON.stringify(o))

    // Show the whole dialogue: expands in place, same step, nothing answered.
    await page.click('.st-snip-more')
    await nap(page, 100, 300)
    s = await snippetState(page)
    const fit = await page.evaluate(() => { const ol = document.querySelector('.st-snip-lines'); return { scrolls: ol.scrollHeight > ol.clientHeight, focusable: ol.tabIndex === 0, h: ol.clientHeight, vh: innerHeight } })
    check('comprehension: "Show the whole dialogue" shows every line in place (same step, nothing lost)',
      s.lines.length === d.lines.length && s.expanded === 'true' && s.more === 'Show only these lines' && s.stepId === authored.id && s.choices === authored.options.length, JSON.stringify({ n: s.lines.length, e: s.expanded, id: s.stepId }))
    check('comprehension: the whole dialogue scrolls inside its box (keyboard-reachable), so the answers stay reachable',
      fit.h <= fit.vh * 0.45 && (!fit.scrolls || fit.focusable), JSON.stringify(fit))
    await page.click('.st-snip-more')
    await nap(page, 50, 200)
    check('comprehension: "Show only these lines" goes back to the snippet', (await snippetState(page)).lines.length <= 3)

    await answer(page, authored.answerIndex)
    s = await snippetState(page)
    check('comprehension: after answering, the sheet shows and the lines reveal their reading and English',
      s && s.lines.every((l) => l.english && l.reading) && s.lines.find((l) => l.id === ref)?.english === d.lines[refIdx].english, JSON.stringify(s?.lines.map((l) => [l.id, l.english])))
    await next(page)

    // ---- Who said …? ----
    await page.waitForSelector(`.gl-step[data-step-id="${who.id}"] [data-testid=snippet]`, { timeout: 5000 })
    await nap(page, 100, 300)
    s = await snippetState(page)
    const asked = s?.lines.find((l) => l.asked)
    const sp = d.speakers[line.speaker].name
    check('who said: the asked line is shown with its speaker hidden ("?")',
      s && s.stepId === who.id && asked?.id === line.id && asked.hidden && asked.avatar === '?' && !asked.speaker.includes(sp.zh) && !asked.speaker.includes(sp.en) && /Speaker hidden/.test(asked.speaker),
      JSON.stringify(asked))
    check('who said: the lines around it keep their speakers (answerable from context)',
      s && s.lines.length >= 2 && s.lines.filter((l) => !l.asked).every((l) => !l.hidden && l.speaker && l.avatar !== '?'), JSON.stringify(s?.lines))
    // The bubble side would tell the speaker: every line sits on the same side.
    check('who said: all bubbles line up on one side (the side would give the answer away)', s && new Set(s.lines.map((l) => Math.round(l.sideOf))).size === 1, JSON.stringify(s?.lines.map((l) => l.sideOf)))
    await page.click('.st-snip-more')
    await nap(page, 50, 200)
    const whole = await snippetState(page)
    check('who said: the whole dialogue keeps the asked speaker hidden too', whole.lines.length === d.lines.length && whole.lines.filter((l) => l.hidden).map((l) => l.id).join() === line.id, JSON.stringify(whole.lines.filter((l) => l.hidden)))
    await page.click('.st-snip-more')
    await nap(page, 50, 200)
    await shots(page, 'who-said')
    await answer(page, who.answerIndex)
    s = await snippetState(page)
    const shown = s?.lines.find((l) => l.id === line.id)
    check('who said: after answering the speaker is shown', shown && !shown.hidden && shown.speaker.includes(sp.zh), JSON.stringify(shown))
  } catch (e) { check('comprehension: steps run', false, e.message) } finally { await page.close() }

  // ---- 繁體中文, 320 ----
  const zh = await newPage(ctx, { width: 320, height: 568, tag: 'COMP-ZH' })
  try {
    // A generated question is written in the interface language when the plan is made (LESSON_STEP.whoSaid).
    await seed(zh, seededRow(template, [{ ...who, question: `誰說了「${line.hanzi}」？` }]), { zh: true })
    await resume(zh)
    const s = await snippetState(zh)
    check('comprehension (zh): Chinese labels for the lines, ▶ and the buttons',
      s && s.label === '這題問的對話內容' && s.playAll === '▶ 播放這幾句' && s.more === '顯示整段對話' && s.lines.every((l) => /^播放第 \d+ 句$/.test(l.play)) && /說話者先不顯示/.test(s.lines.find((l) => l.asked)?.speaker ?? ''),
      JSON.stringify(s))
    const o = await overflow(zh)
    check('comprehension (zh): no horizontal overflow at 320', o.sw <= o.iw && !o.wide.length, JSON.stringify(o))
    const reach = await zh.evaluate(() => {
      const b = [...document.querySelectorAll('.st-choices .choice')].at(-1)
      b.scrollIntoView({ block: 'nearest' })
      const r = b.getBoundingClientRect()
      const sheet = document.querySelector('.gl-sheet')
      return { top: r.top, bottom: r.bottom, vh: innerHeight, sheet: !!sheet }
    })
    check('comprehension (zh): the last answer can be reached at 320 x 568', reach.top >= 0 && reach.bottom <= reach.vh, JSON.stringify(reach))
    await zh.evaluate(() => window.scrollTo(0, 0))
    await shot(zh, 'comp-who-said-320-zh')
  } catch (e) { check('comprehension (zh): step runs', false, e.message) } finally { await zh.close() }
}
