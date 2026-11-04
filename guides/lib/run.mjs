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
//   hold         ms to keep the caption on screen after the step (default from the caption length)
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { highlight, openStage, sleep } from './stage.mjs'
import { encode, poster, startRecording } from './recorder.mjs'
import { SHOTS, WORK } from './env.mjs'

const readMs = (text) => Math.max(3000, 1500 + text.split(/\s+/).length * 400)
const fmt = (sec) => {
  const t = Math.max(0, sec), ms = Math.round((t % 1) * 1000), s = Math.floor(t) % 60, m = Math.floor(t / 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

async function pass(browser, base, sb, mode, ffmpeg, outDir) {
  const stage = await openStage(browser, { base, mode, fake: sb.fake ?? {}, settings: sb.settings, landing: sb.landing, seed: sb.seed })
  const { page, h } = stage
  const cues = []
  let rec = null, t0 = 0
  try {
    if (sb.setup) await sb.setup(h)
    if (mode === 'video') {
      rec = await startRecording(page, resolve(WORK, 'frames', sb.id)); await sleep(500)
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
          await page.evaluate((text, step, pos) => window.__g.caption(text, { step, pos }), st.caption, `STEP ${i + 1} OF ${total}`, st.pos ?? sb.pos ?? 'bottom')
          await h.hold(1100)
        }
        if (st.tap) await h.tap(st.tap)
        if (st.action) await st.action(h)
        if (mode === 'video') await h.hold(Math.max(600, (st.hold ?? readMs(st.caption)) - 1100))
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
      const bytes = encode(ffmpeg, resolve(WORK, 'frames', sb.id), r, video)
      const dur = r.end - base0
      // A cue starts at the first recorded frame after its caption was put up (immune to the jump cuts).
      cues.forEach((c) => { const f = r.frames.find((x) => x.raw >= c.start - 0.02); c.start = Math.max(0, (f ? f.ts : r.end) - base0) })
      cues.forEach((c, i) => { c.end = i + 1 < cues.length ? cues[i + 1].start : dur - 0.4 })
      writeFileSync(resolve(outDir, `${sb.id}.vtt`), 'WEBVTT\n\n' + cues.map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.text}\n`).join('\n'))
      poster(ffmpeg, video, resolve(outDir, `${sb.id}-poster.jpg`), Math.min(2.4, dur / 3))
      rmSync(resolve(WORK, 'frames', sb.id), { recursive: true, force: true })
      return { bytes, seconds: Math.round(dur), cues, errors: stage.errors }
    }
    return { errors: stage.errors }
  } finally {
    await stage.ctx.close().catch(() => {})
  }
}

export async function recordStoryboard(browser, base, sb, ffmpeg, outDir, { video = true } = {}) {
  mkdirSync(SHOTS, { recursive: true })
  await pass(browser, base, sb, 'shots', ffmpeg, outDir)
  if (!video) return null
  return pass(browser, base, sb, 'video', ffmpeg, outDir)
}
