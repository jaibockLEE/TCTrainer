// Runs one storyboard against the real app, twice: once recording video with captions (mode 'video'), once taking clean
// screenshots with the tap target outlined (mode 'shots'). Both passes execute the same steps, so the picture for a step always
// matches the video.
//
// Storyboard step: { caption, detail?, pos?, shot?, before?, tap?, action?, highlight?, hold? }
//   before(h)    set the screen up (navigate, seed); runs first, shows no caption yet
//   tap          a selector or {text, sel?, exact?}: the thing to tap. Outlined in the screenshot, dotted + ringed in the video
//   action(h)    anything more (typing, swiping); runs after the tap
//   highlight    outline something else (or an array) in the screenshot when there is nothing to tap
//   shot         file name (no extension); the screenshot is taken BEFORE the tap, so the picture shows what to tap
//   pos          caption position: 'bottom' (default, above the tab bar) or 'top'
//   say          what the narrator reads instead of the caption (rarely needed; the pronunciation map in tts.config.json handles most)
//   hold         ms to keep the caption on screen after the step (default from the caption length; ignored with narration, where the
//                length of the spoken sentence decides how long the screen is held)
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { highlight, openStage, sleep } from './stage.mjs'
import { encode, poster, startRecording } from './recorder.mjs'
import { outFor, TEXT } from './lang.mjs'
import { addNarration, speakable, synthesize } from './tts.mjs'

const readMs = (text) => Math.max(3000, 1500 + text.split(/\s+/).length * 400)
const fmt = (sec) => {
  const t = Math.max(0, sec), ms = Math.round((t % 1) * 1000), s = Math.floor(t) % 60, m = Math.floor(t / 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

async function pass(browser, base, sb, mode, ffmpeg, outDir, narration, lang = 'en') {
  const dirs = outFor(lang)
  const SHOTS = dirs.shots
  const stage = await openStage(browser, { base, mode, fake: sb.fake ?? {}, settings: sb.settings, landing: sb.landing, seed: sb.seed, lang })
  const { page, h } = stage
  const cues = []
  let rec = null, capturedAt = 0
  try {
    if (sb.setup) await sb.setup(h)
    if (mode === 'video') {
      rec = await startRecording(page, resolve(dirs.frames, sb.id)); await sleep(500)
      /** Runs `fn` without recording it (a jump cut), e.g. to answer twenty questions between two steps. */
      h.skip = async (fn) => {
        rec.pause()
        try { await fn() } finally {
          await page.evaluate(() => window.__g.mount()); rec.resume()
          await page.evaluate(() => { document.getElementById('g-cap').style.opacity = '0.999' }); await sleep(500)
          await page.evaluate(() => { document.getElementById('g-cap').style.opacity = '' })
        }
      }
    } else h.skip = (fn) => fn()
    const clock = () => Date.now() / 1000
    const total = sb.steps.length
    for (const [i, st] of sb.steps.entries()) {
      stage.step = i + 1
      const where = `${sb.id} step ${i + 1} ("${st.caption.slice(0, 40)}")`
      try {
        if (st.before) await st.before(h)
        if (mode === 'shots') {
          if (st.shot) {
            const focus = st.tap ?? (st.highlight ? [].concat(st.highlight)[0] : null)
            if (focus) await h.reveal(focus)
            await highlight(stage, focus)
            await sleep(250)
            await page.screenshot({ path: resolve(SHOTS, `${sb.id}-${st.shot}.jpg`), type: 'jpeg', quality: 86 })
            await highlight(stage, null)
          }
        } else {
          if (!rec.frames.length) await sleep(200)
          cues.push({ start: clock(), text: st.caption })
          capturedAt = rec.now()
          await page.evaluate((text, step, pos) => window.__g.caption(text, { step, pos }), st.caption, TEXT[lang].stepOf(i + 1, total), st.pos ?? sb.pos ?? 'bottom')
          await h.hold(1100)
        }
        if (st.tap) await h.tap(st.tap)
        if (st.action) await st.action(h)
        if (mode === 'video') {
          if (narration) {
            // The sentence decides how long the screen stays: hold until it has been spoken, plus a short pause (jump cuts excluded).
            const need = narration.cfg.leadIn + narration.clips[i].seconds + narration.cfg.pause
            await sleep(Math.max(300, (need - (rec.now() - capturedAt)) * 1000))
          } else await h.hold(Math.max(600, (st.hold ?? readMs(st.caption)) - 1100))
        }
      } catch (e) {
        e.message = `${where}: ${e.message}`
        throw e
      }
    }
    if (mode === 'video') {
      await page.evaluate(() => window.__g.caption(''))
      await sleep(500)
      const r = await rec.stop()
      const base0 = r.frames[0].ts
      const video = resolve(outDir, `${sb.id}.mp4`)
      mkdirSync(outDir, { recursive: true })
      const dur = r.end - base0
      const framesDir = resolve(dirs.frames, sb.id)
      let bytes
      if (narration) bytes = encode(ffmpeg, framesDir, r, resolve(framesDir, 'silent.mp4'))
      else bytes = encode(ffmpeg, framesDir, r, video)
      // A cue starts at the first recorded frame after its caption was put up (immune to the jump cuts).
      cues.forEach((c) => { const f = r.frames.find((x) => x.raw >= c.start - 0.02); c.start = Math.max(0, (f ? f.ts : r.end) - base0) })
      if (narration) {
        // Cue times come from the audio: the voice starts shortly after the caption appears and the cue ends when the sentence does.
        const { cfg, clips } = narration
        cues.forEach((c, i) => {
          c.audioStart = c.start + cfg.leadIn
          c.audioEnd = c.audioStart + clips[i].seconds
          c.end = Math.min(c.audioEnd + 0.3, i + 1 < cues.length ? cues[i + 1].start : dur)
        })
        addNarration(ffmpeg, resolve(framesDir, 'silent.mp4'), cues.map((c, i) => ({ wav: clips[i].wav, start: c.audioStart })), video, { bitrate: cfg.bitrate })
        bytes = statSync(video).size
      } else cues.forEach((c, i) => { c.end = i + 1 < cues.length ? cues[i + 1].start : dur - 0.4 })
      writeFileSync(resolve(outDir, `${sb.id}.vtt`), 'WEBVTT\n\n' + cues.map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.text}\n`).join('\n'))
      poster(ffmpeg, video, resolve(outDir, `${sb.id}-poster.jpg`), Math.min(2.4, dur / 3))
      rmSync(resolve(dirs.frames, sb.id), { recursive: true, force: true })
      return { bytes, seconds: Math.round(dur), cues, errors: stage.errors }
    }
    return { errors: stage.errors }
  } finally {
    await stage.ctx.close().catch(() => {})
  }
}

/** The spoken script of a storyboard, one sentence group per step (the caption, or the step's `say`). */
export const scriptOf = (sb, cfg) => sb.steps.map((st) => speakable(st.say ?? st.caption, cfg.pronunciations))

/** `tts`: a loaded tts config (see lib/tts.mjs) for a narrated video, or null for a silent one. */
export async function recordStoryboard(browser, base, sb, ffmpeg, outDir, { video = true, tts = null, lang = 'en' } = {}) {
  mkdirSync(outFor(lang).shots, { recursive: true })
  // Speech first, so the recording can be paced by the real length of every sentence.
  const narration = video && tts ? { cfg: tts, clips: await synthesize(tts, scriptOf(sb, tts)) } : null
  await pass(browser, base, sb, 'shots', ffmpeg, outDir, null, lang)
  if (!video) return null
  return pass(browser, base, sb, 'video', ffmpeg, outDir, narration, lang)
}
