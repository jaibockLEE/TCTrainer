// "After every graded answer: one right/wrong sound, then the Chinese said, right or wrong" (lib/lesson/answerAudio.ts),
// run by the lesson suite. A timeline of what the page plays is recorded (window.__tl): every synthesized tone (lib/sfx.ts,
// first frequency), every media play (lesson recording with its start position, or a word recording) and every computer-voice
// utterance, each with its time. For a right and a wrong answer of cloze, comprehension, translate-choice and word order (the
// listening and the English-prompt kind) in a seeded run of Book 1 Lesson 1, and of Practice by skill > Meaning: exactly one
// verdict sound, nothing said before it, then the expected Chinese (the line's own recording at its start, the asked lines of a
// comprehension question, the word) starting after it. Continue stops the speech. Hearts are off in the seeded run so a wrong
// answer makes the plain "wrong" sound.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP, check, clickText, env, loadLessonJson, nap, newPage, seedReturning, wait } from './harness.mjs'
import { orderSteps, place, resume, seed, seededRow } from './comprehension.mjs'

const CORRECT = 523.25, WRONG = 311.13
/** First tones of every verdict sound (lib/sfx.ts): correct, wrong, heart-lost, heart-break. */
const STARTS = [CORRECT, WRONG, 220, 196]
/** The speech waits SPEAK_AFTER_SFX_MS (550) after the sound; allow for timer and event-loop slack. */
const MIN_GAP = 350
const LESSON = '1-1'

/** Records the page's audio timeline from the first script on (window.__tl). */
export const recordTimeline = (page) => page.evaluateOnNewDocument(() => {
  window.__tl = []
  const log = (e) => window.__tl.push({ ...e, t: Math.round(performance.now()) })
  const AC = window.AudioContext || window.webkitAudioContext
  if (AC) {
    const make = AC.prototype.createOscillator
    AC.prototype.createOscillator = function () {
      const o = make.call(this)
      const set = o.frequency.setValueAtTime.bind(o.frequency)
      o.frequency.setValueAtTime = (f, t) => { log({ k: 'tone', f: Math.round(f * 100) / 100 }); return set(f, t) }
      return o
    }
  }
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...a) {
    const src = String(this.currentSrc || this.src)
    log({ k: src.includes('lessons/audio') ? 'clip' : 'word', src, at: Math.round(this.currentTime * 100) / 100 })
    return play.apply(this, a)
  }
  if (window.speechSynthesis) {
    const speak = speechSynthesis.speak.bind(speechSynthesis)
    speechSynthesis.speak = (u) => { log({ k: 'tts', text: u.text }); return speak(u) }
  }
})

const mark = (page) => page.evaluate(() => window.__tl.length)
const since = (page, i) => page.evaluate((i) => window.__tl.slice(i), i)
const isSpeech = (e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts'
const short = (es) => es.map((e) => (e.k === 'tone' ? `tone ${e.f}` : e.k === 'clip' ? `clip@${e.at}` : e.k === 'tts' ? `tts ${e.text}` : `word ${e.src.split('/').pop()}`) + ` +${e.t}`)

/**
 * Waits until something is said after the verdict sound (or 4 s), then judges the events since `from`: exactly one verdict
 * sound (`want` = CORRECT or WRONG), no speech before it, and the speech `expect` (a list of matchers, in order) starting at
 * least MIN_GAP after it.
 */
async function judge(page, from, name, want, expect) {
  await page.waitForFunction((i, n) => {
    const es = window.__tl.slice(i)
    const s = es.findIndex((e) => e.k === 'tone')
    return s >= 0 && es.slice(s).filter((e) => e.k === 'clip' || e.k === 'word' || e.k === 'tts').length >= n
  }, { timeout: 4000 }, from, expect.length).catch(() => {})
  await wait(150)
  const es = await since(page, from)
  const starts = es.filter((e) => e.k === 'tone' && STARTS.includes(e.f))
  const sfx = starts[0]
  const said = es.filter(isSpeech)
  const early = sfx ? said.filter((e) => e.t < sfx.t) : said
  const after = sfx ? said.filter((e) => e.t >= sfx.t) : []
  const matched = expect.every((m, i) => after[i] && m(after[i]))
  const how = want === CORRECT ? 'right' : 'wrong'
  check(`${name} (${how}): exactly one right/wrong sound, the ${how === 'right' ? 'chime' : 'soft "not quite"'}`,
    starts.length === 1 && sfx.f === want, JSON.stringify(short(es)))
  check(`${name} (${how}): then the Chinese is said, after the sound (not overlapping it), nothing before it`,
    !!sfx && early.length === 0 && matched && after[0].t - sfx.t >= MIN_GAP, JSON.stringify(short(es)))
}

/** A lesson recording played from (about) this line's start. */
const clipOf = (line) => (e) => e.k === 'clip' && Math.abs(e.at - line.audio.start) < 0.4
const ttsOf = (text) => (e) => e.k === 'tts' && e.text.replace(/\s/g, '') === text.replace(/\s/g, '')

/** The steps: each question twice (a right and a wrong answer), as lib/lesson/generate.ts shapes them. */
function plan(lesson) {
  const d = lesson.dialogues[0]
  const L = (id) => d.lines.find((l) => l.id === id)
  const base = { phase: 'dialogue', attempt: 0 }
  const authored = lesson.steps.find((s) => s.type === 'comprehension' && s.lineRefs?.length === 1)
  const askedC = L(authored.lineRefs[0])
  const cl = L('d1-5')
  const segs = cl.segs.map((s) => ({ h: s.h, p: s.p, ...(s.wordId ? { wordId: s.wordId } : {}) }))
  const cloze = { ...base, type: 'cloze', lineId: cl.id, segs, blank: 1, options: ['叫', '姓', '是'], english: cl.english, audio: { ...cl.audio }, ...(cl.tts ? { tts: cl.tts } : {}) }
  const tl = L('d1-6')
  const translate = { ...base, type: 'translate-choice', lineId: tl.id, hanzi: tl.hanzi, pinyin: tl.pinyin, options: [tl.english, L('d1-3').english, L('d1-4').english], answer: tl.english }
  const { heard, credit, line: heardLine } = orderSteps(lesson)
  const extra = (st) => st.bank.find((b) => b.p && !st.answer.some((a) => a.h === b.h)).h
  const creditText = credit.answer.map((a) => a.h).join('')
  return [
    { step: { ...authored, ...base, id: 'comprehension:e2e-right' }, name: 'lesson comprehension', choice: authored.answerIndex, ok: true, expect: [clipOf(askedC)] },
    { step: { ...authored, ...base, id: 'comprehension:e2e-wrong' }, name: 'lesson comprehension', choice: (authored.answerIndex + 1) % authored.options.length, ok: false, expect: [clipOf(askedC)] },
    { step: { ...cloze, id: 'cloze:e2e-right' }, name: 'lesson cloze', choice: 0, ok: true, expect: [clipOf(cl)] },
    { step: { ...cloze, id: 'cloze:e2e-wrong' }, name: 'lesson cloze', choice: 1, ok: false, expect: [clipOf(cl)] },
    { step: { ...translate, id: 'translate-choice:e2e-right' }, name: 'lesson translate-choice', choice: 0, ok: true, expect: [clipOf(tl)] },
    // The wrong one is left with Continue while its line is said: the speech stops at once.
    { step: { ...translate, id: 'translate-choice:e2e-wrong' }, name: 'lesson translate-choice', choice: 2, ok: false, expect: [clipOf(tl)], stopWithContinue: true, stopLine: tl },
    { step: { ...heard, id: 'word-order:e2e-heard-right' }, name: 'lesson word order (listening)', tiles: heard.answer.map((a) => a.h), ok: true, expect: [clipOf(heardLine)] },
    { step: { ...heard, id: 'word-order:e2e-heard-wrong' }, name: 'lesson word order (listening)', tiles: [extra(heard)], ok: false, expect: [clipOf(heardLine)] },
    { step: { ...credit, id: 'word-order:e2e-english-right' }, name: 'lesson word order (English prompt, no recording)', tiles: credit.answer.map((a) => a.h), ok: true, expect: [ttsOf(creditText)] },
    { step: { ...credit, id: 'word-order:e2e-english-wrong' }, name: 'lesson word order (English prompt, no recording)', tiles: [extra(credit)], ok: false, expect: [ttsOf(creditText)] },
  ]
}

/** The right answer of whatever step is up (a retry of a missed step, which this test does not judge). */
async function answerRight(page, step) {
  if (step.type === 'word-order') return place(page, step, step.answer.map((a) => a.h))
  const i = step.type === 'comprehension' ? step.answerIndex : step.type === 'cloze' ? step.options.indexOf(step.segs[step.blank].h) : step.options.indexOf(step.answer)
  await (await page.$$('.st-choices .choice'))[i].click()
}

async function lessonAnswers(ctx, template) {
  const items = plan(loadLessonJson(LESSON))
  const byId = new Map(items.map((x) => [x.step.id, x]))
  const done = new Set()
  const page = await newPage(ctx, { tag: 'ANSWER-AUDIO' })
  try {
    await recordTimeline(page)
    const row = seededRow(template, items.map((x) => x.step))
    row.snapshot.state = { ...row.snapshot.state, heartsEnabled: false }
    await seed(page, row)
    await resume(page, '.gl-step')
    for (let n = 0; n < 30 && done.size < items.length; n++) {
      await page.waitForSelector('.gl-step, .gl-fix-intro', { timeout: 8000 })
      if (await page.$('.gl-fix-intro')) { await wait(300); await page.click('.gl-continue'); await nap(page, 150, 300); continue }
      const id = await page.$eval('.gl-step', (e) => e.dataset.stepId)
      const item = byId.get(id)
      await nap(page, 150, 300)
      const from = await mark(page)
      const fresh = item && !done.has(id)
      if (!fresh) {
        const step = item?.step ?? [...byId.values()].find((x) => id.startsWith(x.step.id))?.step
        if (!step) throw new Error(`unexpected step ${id}`)
        await answerRight(page, step)
      } else if (item.tiles) await place(page, item.step, item.tiles)
      else await (await page.$$('.st-choices .choice'))[item.choice].click()
      await page.waitForSelector('.gl-sheet', { timeout: 5000 })
      if (await page.$('.gl-sheet-almost')) throw new Error(`"So close!" on ${id}: pick a clearer wrong answer`)
      if (fresh) {
        done.add(id)
        await judge(page, from, item.name, item.ok ? CORRECT : WRONG, item.expect)
        if (item.stopWithContinue) {
          // The line is being said now: Continue stops it, and nothing more of it is said.
          await page.click('.gl-sheet .gl-continue')
          await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 })
          const m = await mark(page)
          await wait(400)
          // (the next question may start its own recording: only this line's part of the track counts)
          const { start, end } = item.stopLine.audio
          const playing = await page.evaluate((start, end) => [...(window.__media ?? [])]
            .filter((a) => String(a.src).includes('lessons/audio') && !a.paused && a.currentTime > start + 0.05 && a.currentTime < end + 0.3).map((a) => a.currentTime), start, end)
          const again = (await since(page, m)).filter((e) => item.expect[0](e))
          check(`${item.name}: Continue stops the answer's speech at once (no overlap with the next question)`, playing.length === 0 && again.length === 0, JSON.stringify({ playing, again: short(again) }))
          continue
        }
      } else await wait(200)
      await wait(300)
      await page.click('.gl-sheet .gl-continue')
      await page.waitForFunction(() => !document.querySelector('.gl-sheet'), { timeout: 5000 })
    }
    check('answer audio: every planned lesson question was answered and judged', done.size === items.length, JSON.stringify([...done]))
  } catch (e) { check('answer audio: lesson steps run', false, e.message) } finally { await page.close() }
}

/** Practice by skill > Meaning: a right and a wrong answer, each the sound and then the word. */
async function practiceAnswers(ctx) {
  const words = JSON.parse(readFileSync(resolve(APP, 'src/data/words.json'), 'utf8'))
  const english = (hanzi) => new Set(words.filter((w) => w.hanzi === hanzi).map((w) => w.english))
  const page = await newPage(ctx, { tag: 'ANSWER-AUDIO-PRACTICE' })
  try {
    await recordTimeline(page)
    await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home[data-ready]', { timeout: 15000 })
    await seedReturning(page)
    await page.waitForSelector('.exercise-list', { timeout: 8000 })
    await clickText(page, 'Meaning', '.exercise')
    for (const ok of [false, true]) {
      await page.waitForSelector('.choice:not([disabled])', { timeout: 8000 })
      const hanzi = await page.$eval('.card-front .hanzi', (e) => e.textContent)
      const options = await page.$$eval('.choice', (bs) => bs.map((b) => b.querySelector('span:last-child').textContent))
      const right = english(hanzi)
      const i = options.findIndex((o) => right.has(o) === ok)
      if (i < 0) throw new Error(`no ${ok ? 'right' : 'wrong'} option found for ${hanzi}: ${JSON.stringify(options)}`)
      const from = await mark(page)
      await (await page.$$('.choice'))[i].click()
      await page.waitForSelector('.verdict')
      const v = await page.$eval('.verdict', (e) => e.textContent)
      check(`Practice > Meaning: the ${ok ? 'right' : 'wrong'} answer was picked`, /^Correct/.test(v) === ok, v)
      await judge(page, from, 'Practice > Meaning', ok ? CORRECT : WRONG, [(e) => e.k === 'word' || e.k === 'tts'])
      await wait(200)
      await page.click('.next-area button.show')
    }
  } catch (e) { check('answer audio: Practice > Meaning runs', false, e.message) } finally { await page.close() }
}

export async function answerAudioChecks(ctx, template) {
  console.log('\n== After an answer: one right/wrong sound, then the Chinese said (right or wrong) ==')
  if (!template?.snapshot?.state) { check('answer audio: a saved run to build on (R1 captured one)', false); return }
  await lessonAnswers(ctx, template)
  await practiceAnswers(ctx)
}
