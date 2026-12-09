// Guided-lesson runs (R1-R4) and the all-lessons coverage run.
import { resolve } from 'node:path'
import {
  ARTIFACTS, check, clickText, dbDump, env, exists, heartsNow, leaveSummary, loadLessonJson, newPage, openLessonPage, overflow,
  DEEP, guidedUp, nap, playRun, putStore, readStep, readStore, setScheme, shot, text, wait,
} from './harness.mjs'
import { hearts } from './hearts.mjs'
import { practiceSounds } from './practicesfx.mjs'
import { pinyinPick } from './pinyinpick.mjs'
import { lessonChinese } from './lessonzh.mjs'
import { comprehensionSnippetChecks, wordOrderChecks } from './comprehension.mjs'
import { answerAudioChecks } from './answeraudio.mjs'
import { badgePlaced, tierOf } from './streak.mjs'

// ---- dialogue + audio checks -----------------------------------------------------
async function dialogueChecks(page, lessonJson, netAudio) {
  const track = Object.values(lessonJson.audio.tracks)[0]
  const d = lessonJson.dialogues[0]
  check('dialogue shows zh-TW lines', await page.$$eval('.gl-hanzi[lang="zh-TW"]', (e) => e.length) === d.lines.length)
  check('dialogue Continue gated before play', await page.$eval('.gl-continue', (b) => b.disabled))
  check('dialogue has no "Computer voice" badge (real track)', !(await exists(page, '.gl-badge')))

  // per-line replay: pick a middle line with audio
  const li = Math.min(2, d.lines.length - 1)
  const line = d.lines[li]
  const timing = await page.evaluate((li, start, end) => new Promise((res) => {
    const btn = document.querySelectorAll('.gl-line')[li].querySelector('.gl-line-actions button')
    btn.click()
    const t0 = performance.now()
    let activeSeen = false, maxT = 0, el = null, sawAdvance = false, first = null
    const iv = setInterval(() => {
      el ??= [...window.__media].find((m) => m.src.includes('lessons/audio'))
      if (document.querySelector('.gl-line.gl-active')) activeSeen = true
      if (el) {
        if (first === null) first = el.currentTime
        if (el.currentTime > first + 0.1) sawAdvance = true
        if (!el.paused) maxT = Math.max(maxT, el.currentTime)
      }
      if ((el && el.paused && sawAdvance && performance.now() - t0 > 300) || performance.now() - t0 > (end - start) * 1000 + 4000) {
        clearInterval(iv)
        res({ activeSeen, maxT, sawAdvance, first, paused: el?.paused, final: el?.currentTime, hasEl: !!el, ms: performance.now() - t0 })
      }
    }, 20)
  }), li, line.audio.start, line.audio.end)
  check('per-line replay: audio element plays the lesson mp3', timing.hasEl && timing.sawAdvance, JSON.stringify(timing))
  check('per-line replay: starts at line.start', Math.abs((timing.first ?? -9) - line.audio.start) < 0.6, `first=${timing.first} start=${line.audio.start}`)
  check('per-line replay: stops within 150ms of end', timing.paused && timing.final <= line.audio.end + 0.25 && timing.final >= line.audio.end - 0.5, `final=${timing.final} end=${line.audio.end}`)
  check('per-line replay: row highlighted (.gl-active)', timing.activeSeen)

  // network + seek
  const mp3 = netAudio.filter((r) => r.url.includes('lessons/audio/') && r.url.endsWith('.mp3'))
  check('lesson mp3 requested and answered 200/206', mp3.length > 0 && mp3.every((r) => r.status === 200 || r.status === 206), JSON.stringify(mp3.map((r) => r.status)))
  const seek = await page.evaluate(async () => {
    const el = [...window.__media].find((m) => m.src.includes('lessons/audio'))
    if (!el) return null
    const dur = el.duration
    el.currentTime = Math.min(20, dur / 2)
    await new Promise((r) => setTimeout(r, 300))
    return { dur, readyState: el.readyState, ct: el.currentTime, target: Math.min(20, dur / 2), seekable: el.seekable.length ? el.seekable.end(0) : 0 }
  })
  check('audio duration matches JSON', seek && Math.abs(seek.dur - track.duration) < 1.5, JSON.stringify(seek) + ` json=${track.duration}`)
  check('audio seek works', seek && Math.abs(seek.ct - seek.target) < 0.7 && seek.seekable > 1)

  // play all
  await clickText(page, 'Play all')
  if (page.__fast) await page.waitForFunction(() => !!document.querySelector('.gl-line.gl-active') && /Stop/.test(document.querySelector('.gl-playall')?.textContent ?? ''), { timeout: 1500 }).catch(() => {})
  else await wait(1500)
  const pa = await page.evaluate(() => ({ active: !!document.querySelector('.gl-line.gl-active'), btn: document.querySelector('.gl-playall').textContent }))
  check('Play all: highlights lines and flips to Stop', pa.active && /Stop/.test(pa.btn), JSON.stringify(pa))
  await page.screenshot({ path: resolve(ARTIFACTS, 'lesson-light-dialogue-playing.png') })
  await clickText(page, 'Stop')
  await wait(200)
  check('Stop clears playback', !(await exists(page, '.gl-line.gl-active')) && (await text(page, '.gl-playall'))?.includes('Play all'))
}

// "Say the word or sentence after you answer": word playback counts per answered step (log.said).
function sayChecks(said, on) {
  const rows = (said ?? [])
  const pick = (f) => rows.filter(f)
  const fmt = (r) => JSON.stringify(r.map((x) => [x.type, x.mode, x.how, x.delta]))
  const text = pick((s) => s.type === 'vocab-choice' && !String(s.mode).startsWith('audio-'))
  const pairs = pick((s) => s.type === 'match-pairs')
  if (on) {
    const ok = text.filter((s) => s.how === 'correct')
    const bad = text.filter((s) => s.how === 'wrong')
    if (ok.length) check('speakCorrect on: correct vocab-choice plays the word exactly once', ok.every((s) => s.delta === 1), fmt(ok))
    if (bad.length) check('speakCorrect on: wrong vocab-choice also plays the word exactly once', bad.every((s) => s.delta === 1), fmt(bad))
    if (pairs.length) check('speakCorrect on: match-pairs plays one word per correct pair, none for wrong pairings', pairs.every((s) => s.delta === s.pairs), fmt(pairs))
    check('speakCorrect on: checked at least one vocab-choice or match-pairs step', text.length + pairs.length > 0)
  } else {
    check('speakCorrect off: vocab-choice and match-pairs are silent', text.length + pairs.length > 0 && [...text, ...pairs].every((s) => s.delta === 0), fmt([...text, ...pairs]))
  }
}

// =====================================================================================
// ---- wrong word-order tile colours + cloze reveal ----------------------------------
/**
 * Hooks for playRun: the first word-order step that has a distractor and 2+ answer tiles is answered badly
 * ('scramble'), the first cloze is missed, and the sheets of both are inspected and photographed.
 */
function feedbackProbe(prefix) {
  const seen = { scramble: false, cloze: false }
  const res = { tiles: null, legend: false, cloze: null }
  return {
    res,
    decideFor: (step) => {
      // A sentence with punctuation (its marks are part of the answer), 2+ words and a distractor word in the bank.
      const words = step.type === 'word-order' ? step.answer.filter((a) => a.p !== '').length : 0
      if (!seen.scramble && step.type === 'word-order' && words >= 2 && step.answer.some((a) => a.p === '') && step.bank.filter((b) => b.p !== '').length > words) { seen.scramble = true; return 'scramble' }
      if (!seen.cloze && step.type === 'cloze') { seen.cloze = true; return 'wrong' }
      return null
    },
    onSheet: async (page, _info, log) => {
      const step = log.lastStep
      if (step?.type === 'word-order' && seen.scramble && !res.tiles) {
        res.tiles = await page.$$eval('[data-tile-status]', (els) => els.map((e) => ({ s: e.dataset.tileStatus, l: e.getAttribute('aria-label') })))
        res.legend = !!(await page.$('[data-testid=tile-legend]'))
        res.missing = await page.$$eval('[data-tile-missing]', (els) => els.map((e) => e.getAttribute('aria-label')))
        res.missingLegend = !!(await page.$('[data-testid=tile-legend-missing]'))
        res.punct = await page.$$eval('.st-tile-punct', (els) => els.map((e) => ({ l: e.getAttribute('aria-label'), s: e.dataset.tileStatus ?? null, reading: !!e.querySelector('.reading') })))
        res.sheetAnswer = await page.evaluate(() => {
          const a = document.querySelector('.gl-sheet-answer strong'); if (!a) return null
          const py = a.querySelector('.gl-sheet-pinyin')?.textContent ?? ''
          return { hanzi: a.textContent.replace(py, ''), pinyin: py }
        })
        res.sheetPinyin = await page.evaluate(() => {
          const el = document.querySelector('.gl-sheet-pinyin'); if (!el) return null
          const a = document.querySelector('.gl-sheet-answer strong')
          const r = el.getBoundingClientRect()
          return { text: el.textContent, block: getComputedStyle(el).display === 'block', wrapped: /^\(.+\)$/.test(el.textContent), inside: r.left >= -1 && r.right <= innerWidth + 1, noXScroll: document.documentElement.scrollWidth <= innerWidth, above: a ? el.getBoundingClientRect().top >= a.getBoundingClientRect().top : true }
        })
        await shot(page, `${prefix}-wordorder-colours`)
      }
      if (step?.type === 'cloze' && seen.cloze && !res.cloze) {
        const seg = step.segs[step.blank]
        res.cloze = await page.evaluate(() => ({
          reading: document.querySelector('[data-testid=cloze-reading]')?.textContent ?? '',
          marked: document.querySelector('[data-testid=cloze-reading] .gl-term')?.textContent ?? '',
          gap: document.querySelector('.st-blank')?.textContent ?? '',
          picked: document.querySelector('[data-testid=cloze-picked]')?.textContent ?? '',
          sheet: document.querySelector('.gl-sheet-answer')?.textContent ?? '',
          sentence: document.querySelector('.st-seg-line .st-sentence')?.textContent ?? '',
        }))
        res.cloze.want = seg
        await shot(page, `${prefix}-cloze-reveal`)
      }
    },
  }
}

function feedbackChecks(tag, res) {
  check(`${tag}: wrong word-order shows a misplaced (yellow) and an absent (red) tile`,
    !!res.tiles && res.tiles.some((t) => t.s === 'misplaced') && res.tiles.some((t) => t.s === 'absent'), JSON.stringify(res.tiles))
  check(`${tag}: tiles are labelled and a legend is shown`,
    !!res.tiles && res.tiles.every((t) => /right word, right place|right word, wrong place|right place|wrong place|not in this sentence/.test(t.l)) && res.legend, JSON.stringify(res.tiles))
  check(`${tag}: unplaced answer words are highlighted yellow with a label and a legend entry (when any were left out)`,
    !!res.missing && (res.missing.length === 0 ? !res.missingLegend : res.missingLegend && res.missing.every((l) => /missing from your answer/.test(l))), JSON.stringify([res.missing, res.missingLegend]))
  // Punctuation is part of the answer: placed marks are graded like words (but show no pinyin and are named as marks).
  check(`${tag}: punctuation tiles show no pinyin and placed ones get a right/wrong status`,
    !!res.punct && res.punct.every((t) => !t.reading && /punctuation mark/.test(t.l)) && res.punct.some((t) => t.s !== null), JSON.stringify(res.punct))
  check(`${tag}: the feedback sheet answer includes the sentence punctuation, in the hanzi and in the pinyin`,
    !!res.sheetAnswer && /[，。？！、]/.test(res.sheetAnswer.hanzi) && /[,.?!]/.test(res.sheetAnswer.pinyin), JSON.stringify(res.sheetAnswer))
  check(`${tag}: feedback sheet puts "(pinyin)" on its own line, whole and inside the screen`,
    !!res.sheetPinyin && res.sheetPinyin.block && res.sheetPinyin.wrapped && res.sheetPinyin.inside && res.sheetPinyin.noXScroll, JSON.stringify(res.sheetPinyin))
  const c = res.cloze
  check(`${tag}: cloze reveal shows the correct word in the gap, its reading, and what was picked`,
    !!c && c.gap.includes(c.want.h) && c.picked.startsWith('You picked') && c.sheet.includes(c.want.h),
    JSON.stringify(c))
  // Default setting shows pinyin; with zhuyin-only the pinyin is absent, so accept the marked run being non-empty.
  check(`${tag}: cloze reading is complete (gap word pinyin present and marked)`,
    !!c && (!c.want.p || (c.reading.toLowerCase().includes(c.want.p.toLowerCase()) && c.marked.length > 0)) && !c.reading.includes('___'), JSON.stringify(c))
  // The reading line keeps the sentence punctuation and capitals, like the lesson pinyin ("Shuākǎ. Zhè shì …").
  check(`${tag}: cloze reading keeps the punctuation of the sentence`, !!c && (!/[，。？！]/.test(c.sentence ?? '') || /[,.?!]/.test(c.reading)), JSON.stringify(c))
}

/**
 * The streak fire and the streak moment: replays the run's feedback sheets (Correct +1, Not quite back to 0, a speaking
 * "Almost there" with partial credit neither). On every sheet the progress bar carries that streak and burns in its tier
 * (none below 5, then yellow, orange, red, purple, blue; the count on the bar), a miss puts it back to normal; at every 5th
 * right answer in a row the big centred title says "N in a row!" with the real count (announced in its live region) in the
 * same tier as the bar, as a fixed overlay that takes no taps and fits the screen. No moment before the first five.
 * `motion`: the page runs real motion (the jet of fire and the pulsing bar animate) or reduced motion (nothing moves).
 */
function comboChecks(tag, sheets, { motion }) {
  let streak = 0
  const hits = []
  let early = null
  const barBad = []
  let burned = 0, reset = 0
  for (const [i, s] of sheets.entries()) {
    const was = streak
    if (/Correct/.test(s.title)) streak++
    else if (/Not quite/.test(s.title)) streak = 0
    if (/Correct/.test(s.title) && streak > 0 && streak % 5 === 0) hits.push({ i, streak, combo: s.combo, bar: s.bar })
    if (!hits.length && s.combo && !early) early = { i, streak, combo: s.combo }
    const b = s.bar, want = tierOf(streak)
    const ok = !!b && b.role === 'progressbar' && b.streak === streak && b.fire === want && b.chip === (want ? String(streak) : null)
      && (want ? Number(b.fireOpacity) > (motion ? 0 : 0.99) : motion || b.fireOpacity === '0') && (motion ? (want ? b.glowAnim === 'fire-pulse' : true) : b.glowAnim === 'none')
    if (!ok) barBad.push({ i, title: s.title, streak, want, bar: b })
    if (want) burned++
    if (!want && was >= 5) reset++
  }
  check(`${tag}: the progress bar burns with the streak (from 5 in a row; yellow, orange, red ... with the count on the bar)${motion ? ', pulsing' : ', still under reduced motion'}`,
    burned > 0 && barBad.length === 0, JSON.stringify(barBad.slice(0, 3)))
  check(`${tag}: the run had five right answers in a row`, hits.length > 0, `sheets=${sheets.length}`)
  const bad = hits.filter((h) => !h.combo || h.combo.n !== h.streak || h.combo.text !== `${h.streak} in a row!` || h.combo.live !== `${h.streak} in a row!`
    || h.combo.fire !== tierOf(h.streak) || h.combo.fire !== h.bar?.fire || h.combo.fireColour !== h.bar?.fireColour)
  check(`${tag}: at every 5th right answer in a row the big title says "N in a row!" with the real count, announces it, in the bar's fire colour`,
    hits.length > 0 && bad.length === 0, JSON.stringify(bad.slice(0, 2)))
  check(`${tag}: no streak moment before the first five in a row`, !early, JSON.stringify(early))
  const c = hits.find((h) => h.combo)?.combo
  check(`${tag}: the streak moment is a centred overlay that takes no taps and fits the screen`, badgePlaced(c), JSON.stringify(c))
  check(motion
    ? `${tag}: the streak moment animates (a jet of fire from the bar, embers, the title pops)`
    : `${tag}: reduced motion: the streak moment is the title only (no jet, embers or pop)`,
  !!c && (motion ? c.jet && c.jetAnim === 'combo-jet' && c.embers > 0 && c.titleAnim === 'combo-title' : !c.jet && c.embers === 0 && c.titleAnim === 'none'), JSON.stringify(c))
  return { hits, reset, max: Math.max(0, ...hits.map((h) => h.streak)) }
}

export async function guidedRun() {
  const T = env.target
  const { browser } = env
  const ctx = await browser.createBrowserContext()
  const netAll = []
  const watch = (page) => page.on('response', (r) => netAll.push({ url: r.url(), status: r.status() }))
  const label = `Book ${T.book} Lesson ${T.lesson}`

  // ---- R1: light, 390: card presence, full run with a deliberate miss ------------------
  console.log(`\n== R1: full run of ${T.id}, light, 390px ==`)
  let page = await newPage(ctx, { tag: 'R1', reduceMotion: false, fastTimers: false }); watch(page) // the one real-motion, real-timer playthrough
  // Fixed expectation: all five books ship guided lessons, so Book 1 Lesson 1 has a card.
  await openLessonPage(page, 1, 1)
  check('Book 1 Lesson 1: guided card present', await exists(page, '.guided-card'))
  await openLessonPage(page, T.book, T.lesson)
  check(`${label}: guided card present`, await exists(page, '.guided-card'), await text(page, '.guided-card'))
  check('guided card shows Start button', (await text(page, '.guided-card .primary')) === 'Start lesson')
  await shot(page, 'light-lesson-page')
  const lessonJson = loadLessonJson(T.id)
  const netWords = netAll
  await page.click('.guided-card .primary')
  await guidedUp(page)
  let logA_speak = 0, logA_wrongDone = false
  // The saved run at the first speak-line step: R6-R8 resume it instead of replaying the whole lesson to get there (fast mode).
  let speakRow = null
  const captureRun = async (p, stepId) => {
    for (let i = 0; i < 30; i++) { const row = await readStore(p, 'lessonRuns', T.id); if (row?.snapshot?.state?.current?.id === stepId) return row; await wait(100) }
    return null
  }
  const probeA = feedbackProbe('light')
  // "Fix your mistakes": the section's card and its first marked step, photographed at 390 in light and dark.
  const bothSchemes = async (p, name) => {
    await shot(p, `light-${name}`)
    await setScheme(p, 'dark'); await nap(p, 60, 200)
    await shot(p, `dark-${name}`)
    await setScheme(p, 'light'); await nap(p, 60, 200)
  }
  const fixStep = {}
  const logA = await playRun(page, {
    prefix: 'light', overflow: false, trackSaid: true, shots: true, netWords, onSheet: probeA.onSheet,
    onFixCard: (p) => bothSchemes(p, 'fix-card'),
    onFixStep: async (p) => {
      Object.assign(fixStep, await p.evaluate(() => ({
        bar: document.querySelector('.gl-bar')?.getAttribute('aria-valuenow') ?? null,
        tries: Number(document.querySelector('.gl-hearts')?.dataset.tries ?? NaN),
        live: document.querySelector('.gl-sr[role=status]')?.textContent ?? '',
        hint: document.querySelector('.gl-step')?.innerText.includes('Not quite') ?? false,
      })))
      await bothSchemes(p, 'fix-step')
    },
    beforeSpeak: async (p, step) => { speakRow ??= await captureRun(p, step.id) },
    dialogue: (p) => dialogueChecks(p, lessonJson, netAll),
    decide: (step) => {
      if (step.type === 'speak-line') return ['selfreport-yes', 'skip', 'selfreport-no'][logA_speak++ % 3]
      const probed = probeA.decideFor(step)
      if (probed) return probed
      return !logA_wrongDone && step.type === 'vocab-choice' && (logA_wrongDone = true) ? 'wrong' : 'correct'
    },
  })
  feedbackChecks('R1 (light, 390)', probeA.res)
  { const r = comboChecks('R1 (light, 390) combo', logA.sheets, { motion: !page.__reduced }); console.log('R1 streak moments at:', r.hits.map((h) => h.streak).join(','), '| resets after a fire:', r.reset) }
  console.log('R1 types:', logA.types.join(','), '| teach:', logA.teach.join(','))
  check('teach order: goals card, then the dialogue, then new words', logA.teach.indexOf('dialogue') >= 0 && logA.teach.indexOf('dialogue') < logA.teach.indexOf('vocab') && logA.teach.indexOf('text') < logA.teach.indexOf('dialogue'), logA.teach.join(','))
  // New words are drilled one by one right after their card, before any match-pairs: per word, see it and build the pinyin (one drill each).
  {
    const seq = logA.seq.filter((e) => e.attempt === 0 || e.teach)
    const bad = []
    let drillsBeforeMatch = 0, wordsBeforeMatch = 0
    const firstMatch = seq.findIndex((e) => e.type === 'match-pairs')
    seq.forEach((e, k) => {
      if (e.teach !== 'vocab') return
      const next = seq.slice(k + 1, k + 1 + e.words)
      const ok = next.length === e.words && next.every((x) => x.drill && x.mode === 'hanzi-pinyin' && x.pick === 'tiles')
      if (!ok) bad.push(next.map((x) => x.id ?? x.teach).join(','))
      if (firstMatch < 0 || k < firstMatch) { wordsBeforeMatch += e.words; drillsBeforeMatch += next.filter((x) => x.drill).length }
    })
    check('new words: each card is followed by its words one by one (see it and build the pinyin, one drill each)', seq.some((e) => e.teach === 'vocab') && bad.length === 0, bad.slice(0, 2).join(' | '))
    check('new words: match-pairs comes only after every word introduced before it was drilled', firstMatch > 0 && drillsBeforeMatch === wordsBeforeMatch && seq.slice(0, firstMatch).filter((e) => e.drill).length === drillsBeforeMatch, JSON.stringify({ firstMatch, drillsBeforeMatch, wordsBeforeMatch }))
    const wrongDrill = logA.seq.findIndex((e, k) => e.attempt === 1 && e.drill && logA.seq[k - 1]?.id === e.id && logA.seq[k - 1].attempt === 0)
    check('a missed drill step comes straight back (next screen, same id, attempt 1)', wrongDrill > 0, JSON.stringify(logA.seq.filter((e) => e.attempt > 0).slice(0, 3)))
  }
  check('new words: instruction shown, Continue locked until each word is tapped, then unlocked', (logA.vocabGate ?? []).length > 0 && logA.vocabGate.every((g) => g.hasLead && g.cards > 0 && g.lockedBefore && !g.lockedAfter), JSON.stringify(logA.vocabGate))
  check('R1 covered several step types', logA.types.length >= 5, logA.types.join(','))
  // Speaking sentences come through the dialogue and grammar work (each after a step that used its line), not all at the end.
  {
    const reg = logA.seq.filter((e) => e.id && e.attempt === 0 && !e.fix)
    const at = reg.flatMap((e, k) => (e.type === 'speak-line' ? [k] : []))
    const sentence = reg.flatMap((e, k) => (['cloze', 'word-order', 'translate-choice', 'listen-pick', 'comprehension'].includes(e.type) ? [k] : []))
    const start = sentence[0] ?? 0
    check('speak-line: several speaking sentences in the run (up to 6), never two in a row', at.length >= 2 && at.length <= 6 && at.every((k, i) => i === 0 || k - at[i - 1] > 1), JSON.stringify(at))
    check('speak-line: spread through the run (the first in the first half of the sentence work, one near the end, some sentence work after the first)',
      at.length >= 2 && at[0] > start && at[0] < (start + reg.length) / 2 && at.at(-1) >= reg.length - 3 && sentence.some((k) => k > at[0]),
      JSON.stringify({ at, start, n: reg.length }))
  }
  check('R1 data-step-id/data-attempt match step data', !logA.attrMismatch, logA.attrMismatch)
  const h = logA.hearts[0]
  check('wrong answer: the first mistake cracks a heart (10 tries -> 9)', h && h.before === 10 && h.after === 9, JSON.stringify(h))
  const w = logA.sheets.find((s) => s.title.includes('Not quite'))
  check('wrong feedback sheet shown, mentions heart + comes back', w && /Your heart cracked./.test(w.text) && /come back (later|next)/.test(w.text), w?.text)
  check('feedback sheet takes focus (Continue button)', logA.sheets.length > 0 && logA.sheets.every((s) => s.focusInSheet && s.focusedIsContinue), `${logA.sheets.filter((s) => !s.focusedIsContinue).length} sheets without focus`)
  check('missed step returns with data-attempt=1 and same id', logA.retries.some((r) => r.id === h?.step && r.attempt === 1), JSON.stringify(logA.retries))
  // ---- Fix your mistakes: every missed question comes back after all the regular steps, opened by one ungraded card.
  {
    const cards = logA.fixCards ?? []
    const c = cards[0]
    const after = c ? logA.seq.slice(c.at).filter((e) => e.id) : []
    const before = c ? logA.seq.slice(0, c.at).filter((e) => e.id) : []
    check('fix section: exactly one "Let\'s fix your mistakes" card, after the regular steps', cards.length === 1 && c.title === "Let's fix your mistakes", JSON.stringify(cards))
    check('fix section: the card says how many were missed, and only Continue', !!c && c.count >= 2 && c.lead === `You missed ${c.count} questions. Take your time and think each one through.` && JSON.stringify(c.buttons) === '["Continue"]' && !c.sheet && !c.chip, JSON.stringify(c))
    check('fix section: the card is a section named by its heading, and the heading takes focus', !!c && c.labelledBy && c.headingFocused, JSON.stringify(c))
    check('fix section: no regular step after the card, no section step before it', !!c && after.length > 0 && after.every((e) => e.fix > 0) && before.every((e) => !e.fix), JSON.stringify(after.map((e) => [e.id, e.fix])))
    check('fix section: one step per missed question, each marked "Mistake N of M" in order', !!c && after.length === c.count && after.every((e, i) => e.chip === `↻ Mistake ${i + 1} of ${c.count}` && e.attempt > 0), JSON.stringify(after.map((e) => e.chip)))
    check('fix section: the missed new word (drill) is asked again in the section', after.some((e) => e.drill), JSON.stringify(after.map((e) => e.id)))
    check('fix section: the card costs no heart and leaves the progress bar alone; the marker is announced, no hint given', !!c && fixStep.tries === c.tries && fixStep.bar === c.bar && fixStep.live === `Mistake 1 of ${c.count}` && !fixStep.hint, JSON.stringify({ c, fixStep }))
    const sum = await text(page, '[data-testid=fix-summary]')
    check('fix section: the summary says how many mistakes were fixed', !!c && sum === `Fixed ${c.count} of ${c.count} mistakes.`, sum)
  }
  check('vocab word audio (playWord) loaded', (logA.vocabAudio ?? []).length === 0 || logA.vocabAudio.every((s) => s < 400), JSON.stringify(logA.vocabAudio))
  const speakOk = logA.spoke.length >= 1
  check('speak-line: headless fallback to self-report works', speakOk && logA.spoke.filter((s) => s.how !== 'skip').every((s) => s.self), JSON.stringify(logA.spoke))
  sayChecks(logA.said, true)
  check('R1 reached Summary', await exists(page, '.gl-summary'))
  check('R1 lost a heart: the next lesson is NOT added to the study list', !(await exists(page, '[data-testid=auto-tick]')))
  const sumText = await text(page, '.gl-summary')
  console.log('Summary:', sumText)
  check('Summary: complete, shows XP + first-try %', /Lesson complete/.test(sumText) && /XP/.test(sumText) && /%/.test(sumText))
  await shot(page, 'light-summary')
  let dump = await dbDump(page)
  const row = dump.lessons?.find((l) => l.lessonId === T.id)
  check(`IndexedDB lessons row ${T.id} written (runs=1)`, row && row.runs === 1, JSON.stringify(row))
  const day = dump.days?.at(-1)
  check('IndexedDB days.answers.lesson > 0 and days.xp > 0', day?.answers?.lesson > 0 && day?.xp > 0, JSON.stringify(day))
  check('speak self-report counted under answers.speaking', (day?.answers?.speaking ?? 0) >= 1, `speaking=${day?.answers?.speaking}`)
  check('vocab-choice answers SRS-rated (reviews rows exist)', (dump.reviews?.length ?? 0) > 0, `reviews=${dump.reviews?.length}`)
  const xpAfterR1 = day?.xp ?? 0
  await leaveSummary(page)
  await page.waitForSelector('.lesson-head'); await nap(page, 100, 500)
  check('back on lesson page with "Completed" badge', /Completed/.test(await text(page, '.guided-card')) && (await text(page, '.guided-card .primary')) === 'Do again', await text(page, '.guided-card'))

  // ---- R2: lose all hearts -------------------------------------------------------------
  console.log('\n== R2: hearts, restart, continue without hearts ==')
  await page.click('.guided-card .primary')
  await page.evaluate(() => { if (window.__fastTimers !== undefined) window.__fastTimers = true }) // R1 ran on real timers; the 10 s dialogue wait is not what R2 is about
  await guidedUp(page)
  let oohSeen = 0
  const logB = await playRun(page, {
    prefix: 'light-r2', overflow: false, dialogueDone: false,
    decide: (step) => (step.type === 'speak-line' ? 'skip' : oohSeen < 2 ? 'wrong' : 'correct'),
    onOutOfHearts: async (p, log) => {
      oohSeen++
      const msg = await text(p, '.gl-out')
      log.ooh ??= []
      log.ooh.push(msg)
      await shot(p, `light-out-of-hearts-${oohSeen}`)
      if (oohSeen === 1) {
        await clickText(p, 'Restart questions'); await nap(p, 100, 300)
        log.afterRestart = { hearts: await heartsNow(p), step: (await readStep(p))?.id, progress: await p.$eval('.gl-bar', (e) => e.getAttribute('aria-valuenow')) }
      } else {
        await clickText(p, 'Continue without hearts'); await nap(p, 100, 300)
        log.afterNoHearts = { heartsShown: await exists(p, '.gl-hearts') }
      }
    },
  })
  check('hearts hit 0 -> Out of hearts (1st)', (logB.ooh?.length ?? 0) >= 1 && /Out of hearts/.test(logB.ooh[0]), logB.ooh?.[0])
  console.log('R2 types:', logB.types.join(','))
  check('Restart questions refills every heart (5 whole hearts, 10 tries)', logB.afterRestart?.hearts === 10, JSON.stringify(logB.afterRestart))
  check('lost all hearts again -> Out of hearts (2nd)', (logB.ooh?.length ?? 0) === 2)
  check('Continue without hearts hides hearts and run proceeds', logB.afterNoHearts && !logB.afterNoHearts.heartsShown && await exists(page, '.gl-summary'), JSON.stringify(logB.afterNoHearts))
  const sum2 = await text(page, '.gl-summary')
  check('speak-line: Skip works (step passes, summary says skipped)', /\d+ speaking steps? skipped/.test(sum2), sum2.slice(0, 200))
  check('Summary notes no bonus XP after continuing without hearts', /No bonus XP/.test(sum2), sum2)
  dump = await dbDump(page)
  const row2 = dump.lessons.find((l) => l.lessonId === T.id)
  check('2nd completion: runs=2, xpTotal grew', row2.runs === 2 && row2.xpTotal > row.xpTotal, JSON.stringify(row2))
  check('days.xp grew', dump.days.at(-1).xp > xpAfterR1, `${xpAfterR1} -> ${dump.days.at(-1).xp}`)
  await leaveSummary(page); await page.waitForSelector('.lesson-head')
  await page.close()

  // ---- R3: dark, 320px, full run, overflow checks ----------------------------------------
  console.log('\n== R3: full run, dark, 320px ==')
  page = await newPage(ctx, { width: 320, height: 640, scheme: 'dark', tag: 'R3' }); watch(page)
  await openLessonPage(page, T.book, T.lesson)
  await shot(page, 'dark-320-lesson-page')
  const o0 = await overflow(page)
  check('320px: lesson page has no horizontal overflow', o0.sw <= o0.iw, JSON.stringify(o0))
  await page.click('.guided-card .primary')
  await guidedUp(page)
  const probeC = feedbackProbe('dark-320')
  const logC = await playRun(page, {
    prefix: 'dark-320', overflow: true, shots: true, onSheet: probeC.onSheet,
    decide: (step) => (step.type === 'speak-line' ? 'skip' : probeC.decideFor(step) ?? 'correct'),
  })
  feedbackChecks('R3 (dark, 320)', probeC.res)
  { const r = comboChecks('R3 (dark, 320) combo', logC.sheets, { motion: !page.__reduced }); console.log('R3 streak moments at:', r.hits.map((h) => h.streak).join(','), '| resets after a fire:', r.reset) }
  console.log('R3 types:', logC.types.join(','), '| teach:', logC.teach.join(','))
  check('320px: no horizontal overflow on any teach/step/sheet screen', logC.overflow.length === 0, logC.overflow.slice(0, 5).join(' ; '))
  check('R3 reached Summary', await exists(page, '.gl-summary'))
  const o1 = await overflow(page)
  check('320px: summary has no horizontal overflow', o1.sw <= o1.iw, JSON.stringify(o1))
  await shot(page, 'dark-320-summary')
  await leaveSummary(page); await page.waitForSelector('.lesson-head')
  dump = await dbDump(page)
  const runsBefore = dump.lessons.find((l) => l.lessonId === T.id)
  // Every counted answer, whichever exercise it is filed under: a vocab-choice answer that rates its SRS card is
  // counted by rate() under pinyin/meaning/..., not under `lesson` (see GuidedLesson.onAnswer), so `lesson` alone can stay put.
  const answersTotal = (d) => Object.values(d.days.at(-1).answers).reduce((a, n) => a + n, 0)
  const answersBefore = answersTotal(dump)

  // ---- R4: early exit -----------------------------------------------------------------
  console.log('\n== R4: early exit ==')
  await page.setViewport({ width: 390, height: 844, isMobile: true })
  await setScheme(page, 'dark')
await page.click('.guided-card .primary')
  await guidedUp(page)
  const logExit = await playRun(page, { prefix: 'dark', overflow: false, stopAfter: 3, dialogueDone: false, decide: () => 'correct' })
  await page.click('.gl-exit'); await nap(page, 100, 400)
  check('exit dialog opens (native dialog, modal)', await page.$eval('dialog.gl-dialog', (d) => d.open))
  check('exit dialog: Keep going has focus', await page.evaluate(() => document.activeElement?.textContent === 'Keep going'))
  await shot(page, 'dark-exit-dialog')
  await page.keyboard.press('Escape'); await nap(page, 100, 300)
  check('Escape closes the exit dialog', !(await page.$eval('dialog.gl-dialog', (d) => d.open)))
  await page.click('.gl-exit'); await nap(page, 100, 300)
  await clickText(page, 'Leave', '.gl-dialog-actions button')
  await page.waitForSelector('.gl-summary', { timeout: 5000 })
  const partial = await text(page, '.gl-summary')
  check('early exit shows partial summary', /ended early/.test(partial) && /not marked complete/.test(partial), partial.slice(0, 160))
  await shot(page, 'dark-summary-partial')
  // The answers' writes are chained behind each other; poll (bounded) rather than read once.
  for (let i = 0; i < 25; i++) { dump = await dbDump(page); if (answersTotal(dump) - answersBefore >= logExit.answered) break; await wait(200) }
  const runsAfter = dump.lessons.find((l) => l.lessonId === T.id)
  check('early exit does NOT mark complete (runs/completedAt unchanged)', runsAfter.runs === runsBefore.runs && +new Date(runsAfter.completedAt) === +new Date(runsBefore.completedAt), `runs ${runsBefore.runs}->${runsAfter.runs}`)
  check('early exit keeps the answers recorded (all answered steps counted)', logExit.answered > 0 && answersTotal(dump) - answersBefore >= logExit.answered, `${answersBefore} -> ${answersTotal(dump)} for ${logExit.answered} answered; ${JSON.stringify(dump.days.at(-1).answers)}`)
  check('early exit says the progress is saved', /resume any time/.test(partial), partial.slice(0, 220))
  await leaveSummary(page); await page.waitForSelector('.lesson-head'); await nap(page, 100, 300)
  check('lesson page now offers Resume with the step, and Start over', /^Resume · step [0-9]+ of [0-9]+$/.test(await text(page, '.guided-card .primary')) && (await text(page, '.guided-card .secondary')) === 'Start over', await text(page, '.guided-card'))
  // The unfinished run is also reachable from the Home strip (the old Guided lessons panel is gone).
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await page.waitForSelector('.carousel-continue', { timeout: 10000 })
  const home = await page.evaluate(() => ({ go: document.querySelector('.carousel-continue')?.textContent.replace(/\s+/g, ' ').trim(), restart: document.querySelector('.carousel-restart')?.getBoundingClientRect().height, h: document.querySelector('.carousel-continue')?.getBoundingClientRect().height }))
  check('Home strip offers Resume (with the step) and Start over for the unfinished run, both 44px', /^Resume · step [0-9]+ of [0-9]+/.test(home.go ?? '') && home.restart >= 43.5 && home.h >= 43.5, JSON.stringify(home))
  await page.close()

  // ---- R5: "Say the answer" turned off -> silent -----------------------------------------
  console.log('\n== R5: speakCorrect off ==')
  page = await newPage(ctx, { tag: 'R5' }); watch(page)
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), speakCorrect: false })) } catch { /* ignore */ }
  })
  await openLessonPage(page, T.book, T.lesson)
  await page.click('.guided-card .secondary') // R4 left a run in progress: start over so this one begins at the first card
  await guidedUp(page)
  const logE = await playRun(page, { prefix: 'light-r5', overflow: false, trackSaid: true, dialogueDone: false, stopAfter: 6, decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct') })
  sayChecks(logE.said, false)
  await page.close()

  // ---- R9: a run cleared without losing a heart adds the next lesson to the study list, with Undo ----
  console.log('\n== R9: flawless run ticks the next lesson ==')
  {
    const sorted = [...env.index].sort((a, b) => a.book - b.book || a.lesson - b.lesson)
    const at = sorted.findIndex((l) => l.id === T.id)
    const nxt = sorted[at + 1]
    const settingsOf = () => page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'))
    page = await newPage(ctx, { tag: 'R9' }); watch(page)
    await page.evaluateOnNewDocument(() => {
      try { if (!sessionStorage.getItem('r9')) { sessionStorage.setItem('r9', '1'); localStorage.setItem('tctrainer.settings', JSON.stringify({ activeLessons: ['1-1'] })) } } catch { /* ignore */ }
    })
    await openLessonPage(page, T.book, T.lesson)
    await page.click('.guided-card .secondary') // R4 left a run in progress: start over
    await guidedUp(page)
    const logR9 = await playRun(page, { prefix: 'light-r9', overflow: false, dialogueDone: false, decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct') })
    check('R9 reached Summary', await exists(page, '.gl-summary'))
    check('flawless run: no "Fix your mistakes" card, no marked step, no fixed-mistakes line', !(logR9.fixCards?.length) && logR9.seq.every((e) => !e.fix && !e.chip) && !(await exists(page, '[data-testid=fix-summary]')), JSON.stringify(logR9.fixCards))
    if (page.__fast) await page.waitForSelector('[data-testid=auto-tick]', { timeout: 2500 }).catch(() => {})
    else await wait(800)
    if (nxt) {
      const note = await text(page, '[data-testid=auto-tick]')
      check('flawless run: summary says the next lesson was added to the study list, with Undo', /added to your study list/.test(note ?? '') && /Undo/.test(note ?? ''), note ?? '')
      check(`flawless run: ${nxt.id} is ticked, nothing was unticked`, (await settingsOf()).activeLessons?.includes(nxt.id) && (await settingsOf()).activeLessons?.includes('1-1'), JSON.stringify((await settingsOf()).activeLessons))
      await clickText(page, 'Undo', '.gl-ticked button')
      await nap(page, 100, 300)
      check('Undo takes the lesson off the study list again', !(await settingsOf()).activeLessons?.includes(nxt.id) && /removed from your study list/.test((await text(page, '[data-testid=auto-tick]')) ?? ''))
    } else {
      check('last lesson: nothing to add', !(await exists(page, '[data-testid=auto-tick]')))
    }
    // Leave a run in progress again, as R5 did, for the speaking runs below (fast mode resumes a saved run instead, see openSpeakRun).
    await leaveSummary(page); await page.waitForSelector('.lesson-head'); await nap(page, 100, 300)
    if (DEEP || !speakRow) {
      await page.click('.guided-card .primary')
      await guidedUp(page)
      await playRun(page, { prefix: 'light-r9b', overflow: false, dialogueDone: false, stopAfter: 6, decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct') })
    }
    await page.close()
  }

  // ---- R6/R7: speak-line with a fake microphone and a fake speech recogniser ----------------
  // Headless Chromium has no microphone or speech service, so both are faked on the page: a tone
  // that "speaks" for ~1.3 s (the app's own voice-activity detection ends it) and a recogniser
  // class that replays a script. This checks the wiring (one utterance, both checks, per-character
  // marks, fallbacks), not the real engines.
  console.log('\n== R6: speak-line, one utterance (fake microphone + fake recogniser) ==')
  page = await newPage(ctx, { tag: 'R6' }); watch(page)
  await installFakeSpeech(page, { recognizer: true })
  await openSpeakRun(page, T, speakRow)
  await page.click(!DEEP && speakRow ? '.guided-card .primary' : '.guided-card .secondary')
  await guidedUp(page)
  const speakLog = { checks: [] }
  try {
    await playRun(page, { prefix: 'light-r6', overflow: false, dialogueDone: false, decide: () => 'correct', onSpeak: (p, step) => fakeSpeakChecks(p, step, speakLog) })
  } catch (e) { if (!/SPEAK_DONE/.test(String(e))) throw e }
  const [good, partly] = speakLog.checks
  check('speak-line (fake mic): spoken-correct sentence marks every character heard', good && good.total > 0 && good.heard === good.total, JSON.stringify(good))
  check('speak-line (fake mic): recognition started once, with the recording (one utterance)', good && good.starts === 1, JSON.stringify(good))
  check('speak-line (fake mic): result lists each character with a text status (not colour only)', good && good.sr === good.total && good.markers === good.total, JSON.stringify(good))
  // "Heard: …" only when it differs from the line (owner, 2026-12: one screen): not for the right line, yes for the half-wrong one.
  check('speak-line (fake mic): "Heard:" only when it differs from the line, and a combined verdict', good && partly && good.heardText === '' && /Heard:/.test(partly.heardText) && good.verdict.length > 0, JSON.stringify([good, partly]))
  // The score display: 'Score 78 · Pass' / 'Score 62 · Almost there' with 'Words 85 · Tones 68' under it, announced in full in the live region.
  for (const [name, c] of [['spoken-correct', good], ['partly wrong', partly]]) {
    check(`speak-line score (${name}): headline is "Score N · Pass | Almost there | Keep practising" (or the Perfect! badge in its place)`, c && (c.verdict === 'Perfect!' || /^Score \d{1,3} · (Pass|Almost there|Keep practising)$/.test(c.verdict)), JSON.stringify(c))
    check(`speak-line score (${name}): both parts shown ("Words N · Tones N")`, c && /^Words \d{1,3} · Tones \d{1,3}$/.test(c.parts), JSON.stringify(c))
    check(`speak-line score (${name}): the live region says the score and both parts in words (not colour or dots only)`, c && /^Score \d{1,3} out of 100\. (Pass|Almost there|Keep practising)\.( Words \d{1,3}\.)?( Tones \d{1,3}\.)?/.test(c.live) && /Words \d/.test(c.live) && /Tones \d/.test(c.live), JSON.stringify(c))
    const score = c ? Number(/Score (\d+)/.exec(c.live)?.[1]) : NaN
    const band = score >= 70 ? 'Pass' : score >= 40 ? 'Almost there' : 'Keep practising'
    check(`speak-line score (${name}): band, button and note agree with score ${score}`,
      c && (c.verdict === 'Perfect!' ? score >= 70 : c.verdict.endsWith(band)) && c.submit === 'Continue'
        && (score >= 70 ? c.partialNote === '' : score >= 40 ? /partial credit/.test(c.partialNote) && /no heart/.test(c.partialNote) : /No credit/.test(c.partialNote)), JSON.stringify(c))
  }
  check('speak-line score: right words score at least 60 (words are 60% of the score), a half-wrong line scores lower in the words part', good && partly
    && Number(/Score (\d+)/.exec(good.live)?.[1]) >= 60 && Number(/Words (\d+)/.exec(good.parts)?.[1]) === 100 && Number(/Words (\d+)/.exec(partly.parts)?.[1]) < 100, JSON.stringify([good?.parts, partly?.parts]))
  check('speak-line score: no horizontal overflow on the review', speakLog.overflow?.every((o) => o.sw <= o.iw + 1 && o.wide.length === 0), JSON.stringify(speakLog.overflow))
  {
    // One tap (owner, 2026-12): Continue grades AND moves on, no sheet. Screen readers still hear the verdict: a pass is
    // "Correct", partial credit "Almost there" with the score; either way no heart is lost.
    const s = Number(/Score (\d+)/.exec(partly?.live ?? '')?.[1])
    check('speak-line: one tap on Continue grades the last attempt and moves on (no sheet), announced calmly by its band, no heart lost',
      speakLog.sheet && !speakLog.sheet.shown && speakLog.sheet.moved && (s >= 70 ? /Correct/.test(speakLog.sheet.title) : s >= 40 ? /Almost there/.test(speakLog.sheet.title) && /Partial credit, and no heart lost/.test(speakLog.sheet.notes) : /Not quite/.test(speakLog.sheet.title))
        && !/Wrong|Incorrect|Fail/i.test(speakLog.sheet.title) && speakLog.heartsAfter === speakLog.heartsBefore, JSON.stringify([speakLog.sheet, speakLog.heartsBefore, speakLog.heartsAfter]))
  }
  check('speak-line (fake mic): partly wrong sentence shows missed characters', partly && partly.missed >= 1 && partly.heard + partly.missed + partly.soundAlike === partly.total, JSON.stringify(partly))
  check('speak-line (fake mic): the honest engine note is one tap away behind "?" (with the ✓ ≈ ✗ key and the online-service note)', partly && /depends on your browser/.test(partly.info) && /online service/.test(partly.info) && /not heard/.test(partly.info), JSON.stringify(partly))
  await page.close()

  // R8: word checking switched off (the iPhone home-screen default) while the browser has a recogniser.
  console.log('\n== R8: speak-line, word checking off -> one-tap turn on -> permission refused ==')
  page = await newPage(ctx, { tag: 'R8' }); watch(page)
  await installFakeSpeech(page, { recognizer: true })
  await page.evaluateOnNewDocument(() => {
    // An iPhone home-screen app, as far as the page can tell.
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' })
    Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true })
    try { localStorage.setItem('tctrainer.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'), voiceWordCheck: false })) } catch { /* ignore */ }
  })
  await openSpeakRun(page, T, speakRow)
  // A home-screen app is offered study reminders on the first visit: dismiss it.
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Not now')?.click())
  await nap(page, 100, 300)
  await page.click(!DEEP && speakRow ? '.guided-card .primary' : '.guided-card .secondary')
  await page.waitForSelector('.guided', { timeout: 8000 }).catch(async (e) => { await shot(page, 'r8-no-guided'); console.log(await page.evaluate(() => document.body.innerText.slice(0, 400))); throw e })
  await nap(page, 100, 500)
  const wc = {}
  const clickIn = (p, sel, label) => p.evaluate((sel, label) => [...document.querySelectorAll(sel)].find((b) => !label || b.textContent.includes(label)).click(), sel, label)
  try {
    await playRun(page, {
      prefix: 'light-r8', overflow: false, dialogueDone: false, decide: () => 'correct',
      onSpeak: async (p) => {
        await p.waitForSelector('.sl-record', { timeout: 10000 })
        wc.offOffered = await exists(p, '.wc-enable')
        wc.offText = await p.evaluate(() => document.querySelector('.wc-text')?.textContent ?? '')
        await clickIn(p, '.wc-enable')
        await nap(p, 100, 300)
        wc.setting = await p.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings') || '{}').voiceWordCheck)
        wc.note = await p.evaluate(() => document.querySelector('.wc-text')?.textContent ?? '')
        wc.buttonGone = !(await exists(p, '.wc-enable'))
        wc.startsBefore = await p.evaluate(() => window.__speechStarts)
        await p.evaluate(() => { window.__speechError = 'not-allowed' })
        await clickIn(p, '.sl-record')
        await p.waitForSelector('.sl-review', { timeout: 25000 })
        await nap(p, 150, 500)
        wc.startsAfter = await p.evaluate(() => window.__speechStarts)
        wc.hint = await p.evaluate(() => document.querySelector('.sl-review .wc-text')?.textContent ?? '')
        wc.chart = await exists(p, '.sl-review .tone-chart')
        wc.retry = await exists(p, '.sl-review .wc-retry')
        // The next attempt is tones-only (the refused recogniser is not started again), and recording still works.
        await clickIn(p, '.sl-review button', 'Try again')
        await p.waitForSelector('.sl-review', { timeout: 25000 })
        await nap(p, 150, 500)
        wc.startsSkipped = await p.evaluate(() => window.__speechStarts)
        // "Try word checking again" lets the recogniser start on the following attempt.
        await clickIn(p, '.sl-review .wc-retry')
        await clickIn(p, '.sl-review button', 'Try again')
        await p.waitForSelector('.sl-review', { timeout: 25000 })
        await nap(p, 150, 500)
        wc.startsRetry = await p.evaluate(() => window.__speechStarts)
        throw new Error('SPEAK_DONE')
      },
    })
  } catch (e) { if (!/SPEAK_DONE/.test(String(e))) throw e }
  check('word check off: the speak screen offers "Turn on word checking" next to the off message', wc.offOffered && /Word checking is off/.test(wc.offText), JSON.stringify(wc))
  check('word check off: tapping it turns the setting on', wc.setting === true && wc.buttonGone, JSON.stringify(wc))
  check('word check off: shows the one honest note', /speech-recognition permission once/.test(wc.note) && /short sound/.test(wc.note) && /Settings/.test(wc.note), wc.note)
  check('word check off: no recognition before the next attempt, recognition starts with it', wc.startsBefore === 0 && wc.startsAfter === 1, JSON.stringify(wc))
  check('word check off: a not-allowed error shows the hint and falls back to tones only (chart still shown)', /Word checking was not allowed/.test(wc.hint) && /only your tones/.test(wc.hint) && wc.chart && wc.retry, JSON.stringify(wc))
  check('word check off: after a refusal the next attempt skips the recogniser, then "Try word checking again" restores it', wc.startsSkipped === 1 && wc.startsRetry === 2, JSON.stringify(wc))
  await page.close()

  console.log('\n== R7: speak-line, browser without speech recognition ==')
  page = await newPage(ctx, { tag: 'R7' }); watch(page)
  await installFakeSpeech(page, { recognizer: false })
  await openSpeakRun(page, T, speakRow)
  await page.click(!DEEP && speakRow ? '.guided-card .primary' : '.guided-card .secondary')
  await guidedUp(page)
  const noRec = { checks: [], mode: 'no-recognizer' }
  try {
    await playRun(page, { prefix: 'light-r7', overflow: false, dialogueDone: false, decide: () => 'correct', onSpeak: (p, step) => fakeSpeakChecks(p, step, noRec) })
  } catch (e) { if (!/SPEAK_DONE/.test(String(e))) throw e }
  const nr = noRec.checks[0]
  check('speak-line (no recogniser): graded from tones, calm note, no character marks', nr && nr.total === 0 && /can.t be checked in this browser/.test(nr.noteText), JSON.stringify(nr))
  check('speak-line (no recogniser): the score is the tones score alone ("Tones N", no "Words")', nr && (nr.verdict === 'Perfect!' || /^Score \d{1,3} · (Pass|Almost there|Keep practising)$/.test(nr.verdict)) && /^Tones \d{1,3}$/.test(nr.parts) && !/Words/.test(nr.live) && /Tones \d/.test(nr.live), JSON.stringify(nr))
  check('speak-line (no recogniser): Continue still grades and moves on without losing a heart', noRec.sheet && noRec.sheet.moved && noRec.heartsAfter === noRec.heartsBefore, JSON.stringify([noRec.sheet, noRec.heartsBefore, noRec.heartsAfter]))
  await page.close()
  // Comprehension questions show the lines they ask about (a seeded run of Book 1 Lesson 1, built on the run R1 saved).
  await comprehensionSnippetChecks(ctx, speakRow)
  // The listening word order's "Show text (no XP)", and right words in the wrong order getting "So close!".
  await wordOrderChecks(ctx, speakRow)
  // After every graded answer: one right/wrong sound, then the line / word said (right or wrong), stopped by Continue.
  await answerAudioChecks(ctx, speakRow)
  // A fresh browser context: in this one the lesson's words are already known, so there would be no new-word drills.
  const fresh = await browser.createBrowserContext()
  await pinyinPick(fresh)
  await hearts(fresh)
  await practiceSounds(fresh)
  await fresh.close()
  await ctx.close()
  // The same lesson in 繁體中文: no English interface left (its own fresh context: new words, full hearts).
  await lessonChinese(browser)
}

/**
 * Gets the page to the guided lesson's speak-line step. Deep mode (or when R1 captured no run): "Start over" and play up to it, as always.
 * Fast mode: seed the saved run R1 captured at that very step and tap Resume (the resume path itself is checked by R4, C and H).
 */
async function openSpeakRun(page, T, speakRow) {
  if (!DEEP && speakRow) {
    await page.goto(env.base + '/', { waitUntil: 'load' })
    await page.waitForSelector('details.book')
    await putStore(page, 'lessonRuns', { ...speakRow, savedAt: Date.now() })
  }
  await openLessonPage(page, T.book, T.lesson)
}

/** Fakes the microphone (a tone that stops by itself) and, optionally, webkitSpeechRecognition (replays window.__speechScript). */
export async function installFakeSpeech(page, { recognizer }) {
  await page.evaluateOnNewDocument((recognizer) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext()
      await ac.resume().catch(() => {})
      const osc = ac.createOscillator(); osc.frequency.value = 180
      const gain = ac.createGain(); const dest = ac.createMediaStreamDestination()
      osc.connect(gain); gain.connect(dest); osc.start()
      const t = ac.currentTime
      // The app now reuses one microphone stream for every attempt, like a real microphone: speak (~1.3 s) every 4 s, for 5 min.
      gain.gain.setValueAtTime(0, t)
      for (let k = 0; k < 75; k++) { gain.gain.setValueAtTime(0.3, t + 0.3 + k * 4); gain.gain.setValueAtTime(0, t + 1.6 + k * 4) }
      return dest.stream
    }
    window.__speechStarts = 0
    window.__speechScript = []
    if (!recognizer) { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; return }
    const result = (final, alts) => Object.assign(alts.map((transcript) => ({ transcript, confidence: 0.9 })), { isFinal: final })
    class FakeRecognition {
      constructor() { this.timers = []; this.finals = [] }
      emit(list) { this.onresult?.({ results: list }) }
      start() {
        window.__speechStarts++
        // Optional: refuse like iOS does without permission (window.__speechError = 'not-allowed').
        if (window.__speechError) {
          const error = window.__speechError
          this.timers.push(setTimeout(() => { this.onerror?.({ error }); this.onend?.() }, 150))
          return
        }
        const script = (window.__speechScript || []).map((s) => (Array.isArray(s) ? s : [s]))
        script.forEach((alts, i) => {
          this.timers.push(setTimeout(() => this.emit([...this.finals, result(false, [alts[0].slice(0, 1)])]), 350 + i * 450))
          this.timers.push(setTimeout(() => { this.finals.push(result(true, alts)); this.emit(this.finals) }, 500 + i * 450))
        })
      }
      stop() { this.timers.forEach(clearTimeout); this.timers = []; setTimeout(() => this.onend?.(), 30) }
      abort() { this.timers.forEach(clearTimeout); this.timers = []; this.onend?.() }
    }
    window.SpeechRecognition = window.webkitSpeechRecognition = FakeRecognition
  }, recognizer)
}

/** Drives one speak-line step: speaks a correct sentence, then a partly wrong one, records what the page shows, then ends the run. */
async function fakeSpeakChecks(page, step, state) {
  const chars = [...step.hanzi].filter((c) => /[\u3400-\u9fff]/.test(c))
  const half = Math.ceil(chars.length / 2)
  const scripts = state.mode === 'no-recognizer'
    ? [[]]
    : [[chars.slice(0, half).join(''), chars.slice(half).join('')].filter(Boolean), [chars.slice(0, -1).join('') + '龜']]
  for (let i = 0; i < scripts.length; i++) {
    await page.evaluate((s) => { window.__speechScript = s; window.__speechStarts = 0 }, scripts[i])
    if (i === 0) await (await page.$('.sl-record')).click()
    else {
      // Retry: tap "Try again". Mouse input is relative to the VISUAL viewport, which the mobile-emulated page
      // can leave a few px below the layout viewport after scrolling, so a plain el.click() lands that far off
      // (here: on a character below the button). Aim by the visual viewport's offset instead.
      await page.evaluate(() => [...document.querySelectorAll('.sl-review button')].find((x) => x.textContent.includes('Try again')).scrollIntoView({ block: 'center' }))
      await wait(150)
      const at = await page.evaluate(() => { const v = window.visualViewport; const b = [...document.querySelectorAll('.sl-review button')].find((x) => x.textContent.includes('Try again')); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2 - v.offsetLeft, y: r.y + r.height / 2 - v.offsetTop } })
      await page.mouse.click(at.x, at.y)
      await page.waitForSelector('.sl-recording', { timeout: 5000 })
    }
    await page.waitForSelector('.sl-review', { timeout: 25000 })
    await nap(page, 150, 400)
    if (state.mode !== 'no-recognizer') await page.waitForSelector('.sp-line', { timeout: 5000 })
    state.checks.push(await page.evaluate(() => {
      const status = (el) => ['heard', 'sound-alike', 'missed'].find((s) => el.classList.contains('sp-' + s))
      const els = [...document.querySelectorAll('.sp-ch')]
      const n = (s) => els.filter((e) => status(e) === s).length
      return {
        total: els.length, heard: n('heard'), soundAlike: n('sound-alike'), missed: n('missed'),
        sr: els.filter((e) => e.querySelector('.sp-sr')?.textContent.trim()).length,
        markers: els.filter((e) => e.querySelector('.sp-mark')?.textContent.trim()).length,
        starts: window.__speechStarts,
        heardText: document.querySelector('.sp-heard-text')?.textContent ?? '',
        // A perfect score shows the Perfect! badge in place of the "Score N · band" line.
        verdict: document.querySelector('.sp-message')?.textContent ?? (document.querySelector('.ls-perfect') ? 'Perfect!' : ''),
        parts: document.querySelector('.sp-parts')?.textContent ?? '',
        // What a screen reader hears: the live region holds the hidden full sentence (score and both parts).
        live: document.querySelector('.sp-score[role=status] .sp-sr')?.textContent ?? '',
        coach: document.querySelector('.sp-coach')?.textContent ?? '',
        submit: document.querySelector('.sl-submit')?.textContent.trim() ?? '',
        partialNote: document.querySelector('.sl-partial')?.textContent ?? '',
        note: [...document.querySelectorAll('.sl-review .note')].map((e) => e.textContent).join(' | '),
        noteText: document.querySelector('.sl-review')?.innerText ?? '',
      }
    }))
    // The engine note (and the online-service note) sit behind the result's "?" (owner, 2026-12: one screen): open it, read, close.
    if (await exists(page, '.sl-review .sp-info')) {
      await page.$eval('.sl-review .sp-info', (b) => b.click())
      state.checks.at(-1).info = await page.evaluate(() => document.querySelector('.sl-review .sp-info-box')?.textContent ?? '')
      await page.$eval('.sl-review .sp-info', (b) => b.click())
    }
    await shot(page, `light-r6-speak-${state.mode ?? 'fake'}-${i}`)
    state.overflow = [...(state.overflow ?? []), await overflow(page)]
  }
  // Continue (one tap): grade the last attempt, whatever its score band, and move on; check the lesson semantics (no heart
  // lost, no sheet, the verdict announced calmly).
  const heartsBefore = await heartsNow(page)
  const stepId = await page.evaluate(() => document.querySelector('.gl-step')?.dataset.stepId ?? '')
  await page.click('.gl-footer .sl-submit')
  const shown = await page.waitForSelector('.gl-sheet', { timeout: 1200 }).then(() => true, () => false)
  const moved = await page.waitForFunction((id) => (document.querySelector('.gl-step')?.dataset.stepId ?? '') !== id || !!document.querySelector('.gl-summary, .gl-teach, .gl-fix-intro'), { timeout: 8000 }, stepId).then(() => true, () => false)
  const said = await page.evaluate(() => document.querySelector('.gl-sr')?.textContent ?? '')
  state.sheet = { shown, moved, title: said, notes: said }
  state.heartsBefore = heartsBefore
  state.heartsAfter = await heartsNow(page)
  throw new Error('SPEAK_DONE')
}

// =====================================================================================
// Slow: plays every lesson in lessons/index.json once (optionally one book: --book=N), all answers correct,
// to cover step types that the target lesson's trimmed plan never shows (listen-pick, comprehension, ...).
export async function coverage({ book } = {}) {
  const lessons = env.index.filter((l) => !book || l.book === book)
  console.log(`\n== coverage: ${lessons.length} lessons${book ? ` (Book ${book})` : ''} ==`)
  const ctx = await env.browser.createBrowserContext()
  const allTypes = new Set()
  for (const l of lessons) {
    const page = await newPage(ctx, { tag: `L${l.id}` })
    try {
      await openLessonPage(page, l.book, l.lesson)
      if (!(await exists(page, '.guided-card'))) { check(`${l.id}: guided card present`, false); continue }
      await page.click('.guided-card .primary')
      await guidedUp(page)
      const log = await playRun(page, { prefix: `cov-${l.id}`, overflow: true, decide: (step) => (step.type === 'speak-line' ? 'skip' : 'correct') })
      log.types.forEach((t) => allTypes.add(t))
      check(`${l.id}: run reaches Summary`, await exists(page, '.gl-summary'), `types=${log.types.join(',')} teach=${log.teach.join(',')}`)
      check(`${l.id}: no horizontal overflow`, log.overflow.length === 0, log.overflow.slice(0, 3).join(' ; '))
    } catch (e) { check(`${l.id}: run completes`, false, e.message) } finally { await page.close() }
  }
  console.log('all step types seen:', [...allTypes].join(', '))
  check('coverage saw listen-pick and comprehension somewhere', allTypes.has('listen-pick') && allTypes.has('comprehension'), [...allTypes].join(','))
  await ctx.close()
}
