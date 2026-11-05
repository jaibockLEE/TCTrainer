// Makes the listening samples in research/tts-samples/: the same guide sentence read by several voices (small mono MP3s).
//   node guides/tts/samples.mjs
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { ROOT, findFfmpeg } from '../lib/env.mjs'
import { loadTtsConfig, speakable, synthesize } from '../lib/tts.mjs'

const SENTENCE = 'Tap Settings, then tap Help and guides. Choose the guide you want, and tap Play. The steps are also written below the video, so you can read along at your own speed.'
const VOICES = [
  ['kokoro', 'af_heart', 'kokoro-af_heart'],
  ['kokoro', 'am_michael', 'kokoro-am_michael'],
  ['kokoro', 'bf_emma', 'kokoro-bf_emma'],
  ['piper', 'en_US-lessac-high', 'piper-en_US-lessac-high'],
]
const out = resolve(ROOT, 'research/tts-samples')
mkdirSync(out, { recursive: true })
const ffmpeg = findFfmpeg()
const base = loadTtsConfig()
for (const [engine, voice, name] of VOICES) {
  const cfg = { ...base, engine, voice }
  const [clip] = await synthesize(cfg, [speakable(SENTENCE, base.pronunciations)])
  const mp3 = resolve(out, `${name}.mp3`)
  const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', clip.wav, '-af', 'loudnorm=I=-17:TP=-2:LRA=7', '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '48k', mp3], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  console.log(`${name}.mp3  ${clip.seconds.toFixed(1)} s`)
}
