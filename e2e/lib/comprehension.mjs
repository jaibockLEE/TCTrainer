// Comprehension steps show the lines they ask about (components/lesson/steps/Snippet.tsx, lib/lesson/snippet.ts), run by
// the lesson suite. Book 1 Lesson 1 has authored comprehension questions; a saved run of it is seeded whose next steps are
// its first authored question and a generated "Who said …?" one (the shape of a real saved run: R1's, from the target
// lesson), so the steps come up at once instead of after a whole lesson. Checks: the asked line is shown and marked, with
// the line before it, Chinese only before grading (no pinyin, no English), ▶ plays the lesson recording, "Show the whole
// dialogue" expands in place (same step, no progress lost), the English is revealed after grading, "Who said" hides the
// asked line's speaker until graded, the Chinese interface at 320 px fits. Screenshots: artifacts/lesson-comp-*.png.
// The question's lines also play by themselves (Snippet autoplay, after the first tap of the session): the second step
// checks they play in dialogue order with the playing line marked, that answering mid-way stops them, and that every
// answer makes its right/wrong sound (window.__sfx, see practicesfx.mjs). wordOrderChecks: the listening word-order step's
// "Show text (no XP)" (label, and an answer given after it earns 0 XP) and "right words, wrong order" getting "So close!".
import { check, env, heartsNow, loadLessonJson, nap, newPage, overflow, putStore, readStore, setScheme, shot, tryAgain, wait } from './harness.mjs'

const CORRECT = 523.25, WRONG = 311.13 // first tone of the 'correct' / 'wrong' sounds (lib/sfx.ts)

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
export function seededRow(template, queue) {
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

/**
 * Answers with choice i; returns the sound effects heard (first tone of each, window.__sfx) from the tap on. `onSheet` runs as
 * soon as the feedback sheet shows (before the answer's own speech starts, SPEAK_AFTER_SFX_MS later).
 */
async function answer(page, i, onSheet = async () => {}) {
  const at = await page.evaluate(() => window.__sfx.length)
  const b = (await page.$$('.st-choices .choice'))[i]
  await b.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await b.click()
  await page.waitForSelector('.gl-sheet', { timeout: 5000 })
  await onSheet()
  await wait(250) // the sound may wait for the audio context to resume (lib/sfx.ts)
  return page.evaluate((n) => window.__sfx.slice(n), at)
}

/** Records which snippet line is marked as playing, with the lesson recording's position while it is (polled). */
const recordSnippetPlay = (page) => page.evaluate(() => {
  window.__snipSeq = []
  clearInterval(window.__snipIv)
  window.__snipIv = setInterval(() => {
    const a = document.querySelector('.st-snip-line.st-snip-active')
    if (!a) return
    const id = a.dataset.lineId
    let last = window.__snipSeq.at(-1)
    if (!last || last.id !== id) { last = { id, step: document.querySelector('.gl-step')?.dataset.stepId, t: [] }; window.__snipSeq.push(last) }
    const el = [...(window.__media ?? [])].find((m) => String(m.src).includes('lessons/audio') && !m.paused)
    if (el) last.t.push(Math.round(el.currentTime * 100) / 100)
  }, 40)
})
const snippetPlaying = (page) => page.evaluate(() => ({
  pressed: document.querySelector('.st-snip-playall')?.getAttribute('aria-pressed') ?? null,
  label: document.querySelector('.st-snip-playall')?.textContent ?? null,
  active: document.querySelector('.st-snip-line.st-snip-active')?.dataset.lineId ?? null,
  current: document.querySelector('.st-snip-line[aria-current="true"]')?.dataset.lineId ?? null,
  audio: [...(window.__media ?? [])].some((m) => String(m.src).includes('lessons/audio') && !m.paused),
  seq: window.__snipSeq ?? [],
}))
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
export async function resume(page, ready = '[data-testid=snippet]') {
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
  await page.waitForSelector(ready, { timeout: 10000 })
  await nap(page, 100, 300)
}

export async function seed(page, row, { zh = false } = {}) {
  await page.goto(env.base + '/', { waitUntil: 'load' })
  await page.waitForSelector('details.book')
  // The browser context is shared: a page before this one may have left the Chinese interface set.
  const relang = await page.evaluate((zh) => {
    const s = JSON.parse(localStorage.getItem('tctrainer.settings') || '{}')
    const was = s.uiLang
    if (zh) s.uiLang = 'zh-TW'
    else delete s.uiLang
    localStorage.setItem('tctrainer.settings', JSON.stringify(s))
    return was !== s.uiLang
  }, zh)
  await putStore(page, 'lessonRuns', row)
  if (zh || relang) { await page.reload({ waitUntil: 'load' }); await page.waitForSelector('details.book') }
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

    const heardRight = await answer(page, authored.answerIndex)
    check('comprehension: a right answer plays the right-answer sound (once)', heardRight[0] === CORRECT && heardRight.filter((f) => f === CORRECT).length === 1, JSON.stringify(heardRight))
    s = await snippetState(page)
    check('comprehension: after answering, the sheet shows and the lines reveal their reading and English',
      s && s.lines.every((l) => l.english && l.reading) && s.lines.find((l) => l.id === ref)?.english === d.lines[refIdx].english, JSON.stringify(s?.lines.map((l) => [l.id, l.english])))
    await recordSnippetPlay(page)
    await next(page)

    // ---- Who said …? ---- (the session has had its first tap now, so the lines play by themselves)
    await page.waitForSelector(`.gl-step[data-step-id="${who.id}"] [data-testid=snippet]`, { timeout: 5000 })
    const autoLines = (await snippetState(page)).lines.map((l) => l.id)
    // Mid-way (the second line playing): what it looks like, dark, 390.
    await page.waitForFunction(() => (window.__snipSeq ?? []).length >= 2 || document.querySelector('.st-snip-playall')?.getAttribute('aria-pressed') === 'false' && (window.__snipSeq ?? []).length > 0, { timeout: 15000 }).catch(() => {})
    const mid = await snippetPlaying(page)
    check('comprehension autoplay: the lines start playing when the question comes up ("■ Stop" offered, the playing line marked)',
      mid.pressed === 'true' && mid.label === '■ Stop' && !!mid.active && mid.current === mid.active && autoLines.includes(mid.active), JSON.stringify(mid))
    await setScheme(page, 'dark')
    await shot(page, 'comp-autoplay-390-dark')
    await setScheme(page, 'light')
    await page.waitForFunction(() => document.querySelector('.st-snip-playall')?.getAttribute('aria-pressed') === 'false', { timeout: 30000 }).catch(() => {})
    await wait(100)
    const done = await snippetPlaying(page)
    const order = done.seq.filter((x) => x.step === who.id)
    const starts = order.map((x) => Math.min(...x.t))
    check('comprehension autoplay: every line plays once, in dialogue order, each from the lesson recording',
      order.map((x) => x.id).join() === autoLines.join() && order.every((x) => x.t.length > 0) && starts.every((t, i) => i === 0 || t > starts[i - 1]),
      JSON.stringify({ autoLines, order: order.map((x) => [x.id, x.t.length, Math.min(...x.t)]) }))
    check('comprehension autoplay: then it stops by itself ("▶ Play these lines" again, no line marked)', done.pressed === 'false' && done.label === '▶ Play these lines' && !done.active, JSON.stringify(done))
    await page.evaluate(() => clearInterval(window.__snipIv))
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
    // Answering while the lines play: allowed, the playing stops at once and the answer's sound is heard.
    await page.click('.st-snip-playall')
    await page.waitForFunction(() => !!document.querySelector('.st-snip-line.st-snip-active') && [...(window.__media ?? [])].some((m) => String(m.src).includes('lessons/audio') && !m.paused), { timeout: 8000 }).catch(() => {})
    const before = await snippetPlaying(page)
    // (read the moment the sheet shows: half a second later the sheet says the asked line again, on purpose)
    let after = null
    const heardWho = await answer(page, who.answerIndex, async () => { after = await snippetPlaying(page) })
    check('comprehension: answering while the lines play stops them (no line marked, recording paused)',
      !!before.active && before.audio && !after.active && !after.audio && after.pressed === 'false', JSON.stringify({ before, after }))
    check('comprehension: answering mid-play still makes the answer sound', heardWho[0] === CORRECT, JSON.stringify(heardWho))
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

// ---- word order: "Show text (no XP)" on the listening one, and "right words, wrong order" ----------------------------

/** A listening word-order step of lesson 1-1 (as generate.ts orderAudio makes it) and the reported 刷卡 / 信用卡 sentence. */
export function orderSteps(lesson) {
  const lines = lesson.dialogues.flatMap((d) => d.lines)
  const l = lines.find((x) => x.audio && (x.segs ?? []).filter((s) => s.p).length >= 3 && x.segs.some((s) => !s.p))
  const answer = l.segs.map((s) => ({ h: s.h, p: s.p }))
  const extra = lines.flatMap((x) => x.segs ?? []).find((s) => s.p && !answer.some((a) => a.h === s.h))
  const heard = {
    id: `word-order:${l.id}:audio`, type: 'word-order', phase: 'dialogue', attempt: 0, lineId: l.id,
    prompt: { audio: { ...l.audio }, ...(l.tts ? { tts: l.tts } : {}) }, answer, bank: [...answer, { h: extra.h, p: extra.p }],
  }
  const w = (h, p) => ({ h, p })
  const card = [w('刷卡', 'shuākǎ'), w('。', ''), w('這', 'zhè'), w('是', 'shì'), w('我', 'wǒ'), w('的', 'de'), w('信用卡', 'xìnyòngkǎ'), w('。', '')]
  const credit = {
    id: 'word-order:e2e-credit-card', type: 'word-order', phase: 'dialogue', attempt: 0, prompt: { english: 'By card. This is my credit card.' },
    answer: card, bank: [...card, w('裙子', 'qúnzi'), w('貴', 'guì')],
  }
  return { heard, credit, line: l }
}

/** Taps the bank tiles giving the texts `seq` in order, then Check. */
export async function place(page, step, seq) {
  const bank = (await page.$$('.st-tiles'))[1]
  const kids = await bank.$$(':scope > *')
  const used = new Set()
  for (const h of seq) {
    const i = step.bank.findIndex((b, k) => !used.has(k) && b.h === h)
    used.add(i)
    await kids[i].evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await kids[i].click()
    await nap(page, 20, 60)
  }
  await nap(page, 20, 80)
  await page.click('.gl-footer .gl-continue')
}

/** Replays the clip until "Show text" is offered (after 2 replays); returns its text. */
async function offerShowText(page) {
  for (let i = 0; i < 2; i++) { await page.click('.st-clip-controls .st-play-lg'); await nap(page, 150, 300) }
  await page.waitForSelector('[data-testid=show-text]', { timeout: 5000 })
  return page.$eval('[data-testid=show-text]', (e) => e.textContent.replace(/\s+/g, ' ').trim())
}

export async function wordOrderChecks(ctx, template) {
  console.log('\n== Word order: "Show text (no XP)" when listening; right words in the wrong order get "So close!" ==')
  if (!template?.snapshot?.state) { check('word order: a saved run to build on (R1 captured one)', false); return }
  const { heard, credit, line } = orderSteps(loadLessonJson(LESSON))

  const page = await newPage(ctx, { tag: 'WO-HINT' })
  try {
    await seed(page, seededRow(template, [heard, credit]))
    await resume(page, '.gl-step .st-clip-controls')
    check('word order (listening): no text before asking for it', !(await page.$('.st-transcript')) && !(await page.$('[data-testid=show-text]')))
    const label = await offerShowText(page)
    check('word order (listening): after two replays the button says it costs the XP: "Show text (no XP)"', label === 'Show text (no XP)', label)
    await setScheme(page, 'dark')
    await shot(page, 'wordorder-audio-showtext-390-dark')
    await setScheme(page, 'light')
    await page.click('[data-testid=show-text]')
    await nap(page, 50, 150)
    const shown = await page.$eval('.st-transcript', (e) => e.textContent).catch(() => '')
    check('word order (listening): "Show text" shows the sentence, and the button goes', shown.replace(/\s/g, '') === line.hanzi.replace(/\s/g, '') && !(await page.$('[data-testid=show-text]')), shown)
    const at = await page.evaluate(() => window.__sfx.length)
    await place(page, heard, heard.answer.map((a) => a.h))
    await page.waitForSelector('.gl-sheet', { timeout: 5000 })
    await wait(600) // the run is saved 250 ms after a change
    const title = await page.$eval('.gl-sheet-title', (e) => e.textContent).catch(() => '')
    const sfx = await page.evaluate((n) => window.__sfx.slice(n), at)
    const run = await readStore(page, 'lessonRuns', LESSON)
    const r = run?.snapshot?.state?.results?.[0]
    check('word order (listening): a right answer after "Show text" is still marked right, with its sound', /Correct/.test(title) && sfx[0] === CORRECT, JSON.stringify([title, sfx]))
    check('word order (listening): ...but earns 0 XP (hint used, no heart lost)', !!r && r.correct && r.hintsUsed === true && r.xp === 0 && !r.heartLost && run.snapshot.state.xp === 0, JSON.stringify(r))
    await wait(300)
    await page.click('.gl-sheet .gl-continue')

    // ---- 刷卡。這是我的信用卡。 answered 信用卡。這是我的刷卡。 (the reported case: right words, two far apart swapped) ----
    await page.waitForSelector(`.gl-step[data-step-id="${credit.id}"]`, { timeout: 5000 })
    await nap(page, 100, 300)
    const swapped = ['信用卡', '。', '這', '是', '我', '的', '刷卡', '。']
    const h0 = await heartsNow(page)
    const at2 = await page.evaluate(() => window.__sfx.length)
    await place(page, credit, swapped)
    await page.waitForSelector('.gl-sheet', { timeout: 5000 })
    await wait(250)
    const close = await page.evaluate(() => ({
      almost: !!document.querySelector('.gl-sheet-almost'), title: document.querySelector('.gl-sheet-title')?.textContent ?? '',
      note: document.querySelector('.gl-sheet-almost .gl-sheet-note')?.textContent ?? '', kind: document.querySelector('.gl-sheet-almost')?.dataset.almost ?? null,
      answer: !!document.querySelector('.gl-sheet-answer'),
    }))
    const sfxClose = await page.evaluate((n) => window.__sfx.slice(n), at2)
    check('word order: right words in the wrong order, first try: "So close!" (all the right words, check the order), no answer given away',
      close.almost && /So close!/.test(close.title) && close.note === 'All the right words. Check the order.' && close.kind === 'shuffled' && !close.answer, JSON.stringify(close))
    check('word order: ...costs no heart and makes no wrong sound', (await heartsNow(page)) === h0 && sfxClose.length === 0, JSON.stringify([h0, await heartsNow(page), sfxClose]))
    await shot(page, 'wordorder-shuffled-so-close')
    await tryAgain(page)
    // Try again keeps the submitted line, so only a few words need moving.
    const lineNow = () => page.$$eval('.st-answer-row .st-tiles > .st-tile', (els) => els.map((e) => e.querySelector('.st-hanzi')?.textContent ?? ''))
    const kept = await lineNow()
    check('word order: after "So close!" -> Try again the answer line still holds the submitted words, in order',
      JSON.stringify(kept) === JSON.stringify(swapped) && (await page.$$('.st-wo-bank button.st-tile:not([disabled])')).length === credit.bank.length - swapped.length, JSON.stringify(kept))
    // The same line again: not graded, a polite note instead (no heart, no sound, no sheet), still on the question.
    const at3 = await page.evaluate(() => window.__sfx.length)
    await page.click('.gl-footer .gl-continue')
    await wait(400)
    const same = await page.evaluate(() => ({ note: document.querySelector('.gl-step [data-testid=wo-repeat]')?.textContent ?? '', sheet: !!document.querySelector('.gl-sheet'), step: document.querySelector('.gl-step')?.dataset.stepId }))
    check('word order: Check with the same line again is not graded ("You already tried this answer. Move some words first."), no heart, no sound',
      same.note === 'You already tried this answer. Move some words first.' && !same.sheet && same.step === credit.id && (await heartsNow(page)) === h0 && (await page.evaluate(() => window.__sfx.length)) === at3, JSON.stringify([same, h0, await heartsNow(page)]))
    await shot(page, 'wordorder-same-answer')
    // Move one word (信用卡 to the end): the note goes; the new line (still the right words in the wrong order) is graded wrong.
    await page.click('.st-answer-row .st-tiles > .st-tile:first-child')
    await nap(page, 120, 250)
    const cleared = await page.$eval('.gl-step [data-testid=wo-repeat]', (e) => e.textContent).catch(() => null)
    const free = await page.$$('.st-wo-bank .st-tiles > .st-tile')
    const back = credit.bank.findIndex((b) => b.h === '信用卡')
    await free[back].click()
    await nap(page, 120, 250)
    check('word order: changing the line clears the note', cleared === '' && JSON.stringify(await lineNow()) === JSON.stringify([...swapped.slice(1), '信用卡']), JSON.stringify([cleared, await lineNow()]))
    await page.click('.gl-footer .gl-continue')
    await page.waitForSelector('.gl-sheet:not(.gl-sheet-almost)', { timeout: 5000 })
    await wait(250)
    const wrong = await page.$eval('.gl-sheet', (e) => e.textContent).catch(() => '')
    check('word order: a changed but still wrong second try counts as wrong ("Not quite", heart cracked)',
      /Not quite/.test(wrong) && /Right words, wrong order/.test(wrong) && (await heartsNow(page)) === h0 - 1, JSON.stringify([wrong, h0, await heartsNow(page)]))
  } catch (e) { check('word order: steps run', false, e.message) } finally { await page.close() }

  // ---- 繁體中文 label ----
  const zh = await newPage(ctx, { tag: 'WO-HINT-ZH' })
  try {
    await seed(zh, seededRow(template, [heard]), { zh: true })
    await resume(zh, '.gl-step .st-clip-controls')
    const label = await offerShowText(zh)
    check('word order (listening, zh): the button says 顯示文字（不給 XP）', label.replace(/\s/g, '') === '顯示文字（不給XP）', label)
  } catch (e) { check('word order (zh): step runs', false, e.message) } finally { await zh.close() }
}
