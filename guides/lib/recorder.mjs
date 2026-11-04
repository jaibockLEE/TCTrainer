// Silent screen recording: CDP screencast frames -> numbered JPEGs with their real timestamps -> ffmpeg (concat with durations,
// resampled to a constant frame rate, H.264 + yuv420p + faststart). Frames only arrive when the page repaints, so a still
// screen costs nothing; ffmpeg holds the last frame for as long as it lasted.
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export const VIDEO = { width: 540, fps: 20, crf: 27 }

export async function startRecording(page, dir, { quality = 82 } = {}) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const cdp = await page.createCDPSession()
  const frames = [] // {file, ts}
  let n = 0
  const writes = []
  // pause()/resume() cut a stretch out of the video (a jump cut): frames in it are dropped and later times shift back.
  let paused = false, justResumed = false, skew = 0, lastTs = 0
  cdp.on('Page.screencastFrame', (f) => {
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    const raw = f.metadata.timestamp
    if (paused) { lastTs = raw; return }
    if (justResumed) { skew += raw - lastTs - 0.05; justResumed = false }
    lastTs = raw
    const file = `f${String(++n).padStart(6, '0')}.jpg`
    frames.push({ file, ts: raw - skew, raw })
    writes.push(writeFile(resolve(dir, file), Buffer.from(f.data, 'base64')))
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality, everyNthFrame: 1 })
  return {
    frames,
    pause() { paused = true },
    resume() { paused = false; justResumed = true },
    /** Wall-clock seconds on the (cut-adjusted) video timeline. */
    now: () => Date.now() / 1000 - skew,
    /** The screencast clock (seconds) now, for trimming: the first frame's timestamp is the zero of the video. */
    async stop() {
      await new Promise((r) => setTimeout(r, 250)) // let the last repaint arrive
      const end = frames.length ? frames.at(-1).ts + 0.3 : 0
      await cdp.send('Page.stopScreencast').catch(() => {})
      await Promise.all(writes)
      await cdp.detach().catch(() => {})
      return { frames, end }
    },
  }
}

/** Encodes a stopped recording to `out`; returns its size in bytes. */
export function encode(ffmpeg, dir, rec, out) {
  const fr = rec.frames
  if (fr.length < 2) throw new Error('screencast produced no frames (is the page painting?)')
  const lines = []
  for (let i = 0; i < fr.length; i++) {
    const next = i + 1 < fr.length ? fr[i + 1].ts : Math.max(rec.end, fr[i].ts + 0.5)
    lines.push(`file '${fr[i].file}'`, `duration ${Math.max(0.02, next - fr[i].ts).toFixed(4)}`)
  }
  lines.push(`file '${fr.at(-1).file}'`) // the concat demuxer needs the last file repeated
  writeFileSync(resolve(dir, 'frames.txt'), lines.join('\n'))
  const args = [
    '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt',
    '-vf', `fps=${VIDEO.fps},scale=${VIDEO.width}:-2:flags=lanczos,format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'main', '-preset', 'slow', '-crf', String(VIDEO.crf), '-movflags', '+faststart', '-an', out,
  ]
  const r = spawnSync(ffmpeg, args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26 })
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + r.stderr)
  return statSync(out).size
}

/** One still (the poster) from a video at `sec`, as a JPEG. */
export function poster(ffmpeg, video, out, sec) {
  const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(sec), '-i', video, '-frames:v', '1', '-q:v', '4', out], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('ffmpeg poster failed: ' + r.stderr)
}
