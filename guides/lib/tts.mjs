// Narration for the guide videos: free, local, neural text-to-speech. Engines: Kokoro (kokoro-onnx, Apache-2.0 model) and Piper
// (piper-tts voices). The choice is guides/tts.config.json (or TTS_ENGINE / TTS_VOICE / TTS_SPEED). Everything the engines need lives in
// the git-ignored .work/tts (a venv, the models), is created on first use, and models are checked against SHA-256 sums in
// guides/tts/models.json. Clips are cached by (engine, voice, speed, text), so a rerun with unchanged captions synthesizes nothing.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { GUIDES, ROOT, WORK } from './env.mjs'

const CONFIG = resolve(GUIDES, 'tts.config.json')
const MODELS = resolve(GUIDES, 'tts/models.json')
const SYNTH = resolve(GUIDES, 'tts/synth.py')
const CACHE_VERSION = 2 // 2: Mandarin through misaki phonemes
const PACKAGES = { kokoro: ['kokoro-onnx==0.4.7', 'soundfile', 'misaki[zh]==0.9.4'], piper: ['piper-tts==1.8.0'] }

export class TtsError extends Error {}

/** Where the venv and models live: TCT_TTS_DIR, else .work/tts of the main checkout (shared by git worktrees), else of this checkout. */
export function ttsDir() {
  if (process.env.TCT_TTS_DIR) return resolve(process.env.TCT_TTS_DIR)
  const roots = [ROOT]
  try {
    const common = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
    if (common) roots.unshift(dirname(resolve(ROOT, common)))
  } catch { /* not a git checkout */ }
  for (const r of roots) if (existsSync(resolve(r, '.work/tts'))) return resolve(r, '.work/tts')
  return resolve(roots[0], '.work/tts')
}

/** The narration settings for a guide language: the top level is English; `languages[lang]` overrides it (e.g. zh-TW). */
export function loadTtsConfig(lang = 'en') {
  const top = JSON.parse(readFileSync(CONFIG, 'utf8'))
  const c = lang === 'en' ? top : { ...top, ...(top.languages?.[lang] ?? {}) }
  if (lang !== 'en' && !top.languages?.[lang]) throw new TtsError(`guides/tts.config.json: no narration settings for ${lang} (add languages.${lang})`)
  const cfg = {
    lang,
    kokoroLang: c.kokoroLang,
    engine: process.env.TTS_ENGINE || c.engine,
    voice: process.env.TTS_VOICE || c.voice,
    speed: Number(process.env.TTS_SPEED || c.speed),
    leadIn: c.leadInSeconds ?? 0.25,
    pause: c.pauseAfterSeconds ?? 0.9,
    bitrate: c.audioBitrateKbps ?? 72,
    pronunciations: c.pronunciations ?? [],
  }
  if (!['kokoro', 'piper'].includes(cfg.engine)) throw new TtsError(`guides/tts.config.json: unknown engine "${cfg.engine}" (use "kokoro" or "piper")`)
  if (!(cfg.speed >= 0.5 && cfg.speed <= 1.5)) throw new TtsError(`TTS speed ${cfg.speed} is outside 0.5-1.5`)
  return cfg
}

/** Caption text -> what the voice should read: pronunciation map, then a few cleanups. */
export function speakable(text, pronunciations = []) {
  let t = text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
  const map = [...pronunciations].sort((a, b) => b[0].length - a[0].length)
  for (const [from, to] of map) {
    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    t = t.replace(new RegExp(`(^|[^A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'g'), (_m, pre) => pre + to)
  }
  t = t.replace(/✕|✖/g, 'X').replace(/…/g, '...').replace(/[–—]/g, ', ')
  if (!/[.!?。！？]$/.test(t)) t += /[㐀-鿿]/.test(t) ? '。' : '.'
  return t
}

const sha256 = (file) => new Promise((res, rej) => {
  const h = createHash('sha256'); const s = createReadStream(file)
  s.on('data', (d) => h.update(d)); s.on('end', () => res(h.digest('hex'))); s.on('error', rej)
})

async function download(file, dest) {
  const part = dest + '.part'
  let res
  try { res = await fetch(file.url, { redirect: 'follow' }) } catch (e) {
    throw new TtsError(`Cannot download the voice model ${file.name} (${e.cause?.code ?? e.message}). Are you offline?\n  Download it from ${file.url}\n  and save it as ${dest}, or run \`npm run guides -- --no-tts\` for silent videos.`)
  }
  if (!res.ok || !res.body) throw new TtsError(`Cannot download ${file.name}: HTTP ${res.status} from ${file.url}`)
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part))
  const got = await sha256(part)
  if (got !== file.sha256) { rmSync(part, { force: true }); throw new TtsError(`Checksum mismatch for ${file.name}: expected ${file.sha256}, got ${got}. The download was discarded.`) }
  renameSync(part, dest)
}

async function ensureModels(cfg) {
  const reg = JSON.parse(readFileSync(MODELS, 'utf8'))
  const files = cfg.engine === 'kokoro' ? reg.kokoro.files : reg.piper.voices[cfg.voice]
  if (!files) throw new TtsError(`Unknown Piper voice "${cfg.voice}". Known: ${Object.keys(reg.piper.voices).join(', ')} (add more to guides/tts/models.json with their SHA-256).`)
  const dir = resolve(ttsDir(), 'models')
  mkdirSync(dir, { recursive: true })
  for (const f of files) {
    const dest = resolve(dir, f.name)
    if (existsSync(dest) && statSync(dest).size > 0) {
      if (!f.verified) {
        const got = await sha256(dest)
        if (got !== f.sha256) throw new TtsError(`${dest} does not match its checksum (expected ${f.sha256}, got ${got}). Delete it to download it again.`)
        f.verified = true
      }
      continue
    }
    console.log(`  downloading voice model ${f.name} ...`)
    await download(f, dest)
  }
  return dir
}

function venvPython() {
  return resolve(ttsDir(), process.platform === 'win32' ? 'venv/Scripts/python.exe' : 'venv/bin/python')
}

/** Creates the venv (Python 3.9-3.14; tries newer-than-3.14-safe launchers first) and installs the engine's packages. */
function ensureRuntime(cfg) {
  const dir = ttsDir()
  const py = venvPython()
  if (!existsSync(py)) {
    mkdirSync(dir, { recursive: true })
    const candidates = process.platform === 'win32'
      ? [['py', ['-3.12']], ['py', ['-3.11']], ['py', ['-3.13']], ['py', ['-3']], ['python', []]]
      : [['python3.12', []], ['python3.11', []], ['python3', []], ['python', []]]
    let made = false
    for (const [cmd, a] of candidates) {
      const r = spawnSync(cmd, [...a, '-m', 'venv', resolve(dir, 'venv')], { encoding: 'utf8' })
      if (r.status === 0 && existsSync(py)) { made = true; break }
    }
    if (!made) throw new TtsError(`Could not create a Python venv in ${dir}/venv (tried ${candidates.map((c) => c[0]).join(', ')}). Install Python 3.11-3.13, or run \`npm run guides -- --no-tts\`.`)
  }
  const marker = resolve(dir, `installed-${cfg.engine}.txt`)
  if (!existsSync(marker)) {
    console.log(`  installing ${PACKAGES[cfg.engine].join(' ')} into ${dir}/venv ...`)
    const r = spawnSync(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', ...PACKAGES[cfg.engine]], { encoding: 'utf8', stdio: ['ignore', 'inherit', 'inherit'] })
    if (r.status !== 0) throw new TtsError(`pip could not install ${PACKAGES[cfg.engine].join(' ')} (offline, or no wheel for this Python?). Use \`npm run guides -- --no-tts\` for silent videos.`)
    writeFileSync(marker, PACKAGES[cfg.engine].join('\n') + '\n')
  }
  return py
}

/** Duration (seconds) of a PCM WAV file, from its header. */
export function wavSeconds(file) {
  const b = readFileSync(file)
  if (b.toString('ascii', 0, 4) !== 'RIFF') throw new TtsError(`${file} is not a WAV file`)
  let rate = 0, ch = 0, bits = 0, p = 12
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4); let size = b.readUInt32LE(p + 4)
    if (id === 'fmt ') { ch = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22) }
    if (id === 'data') { if (size > b.length - p - 8) size = b.length - p - 8; return size / (rate * ch * (bits / 8)) }
    p += 8 + size + (size % 2)
  }
  throw new TtsError(`${file} has no audio data`)
}

/**
 * Synthesizes `texts` (already speakable) and returns [{wav, seconds, text}] in the same order. Missing clips are made in one
 * Python process; the rest come from the cache (WORK/tts-cache).
 */
export async function synthesize(cfg, texts) {
  const cache = resolve(WORK, 'tts-cache')
  mkdirSync(cache, { recursive: true })
  const key = (t) => createHash('sha1').update([CACHE_VERSION, cfg.engine, cfg.voice, cfg.speed, t].join('\u0001')).digest('hex').slice(0, 20)
  const clips = texts.map((text) => ({ text, wav: resolve(cache, `${cfg.engine}-${key(text)}.wav`) }))
  const todo = clips.filter((c, i) => !existsSync(c.wav) && clips.findIndex((x) => x.wav === c.wav) === i)
  if (todo.length) {
    const modelDir = await ensureModels(cfg)
    const py = ensureRuntime(cfg)
    const jobFile = resolve(WORK, 'tts-job.json')
    writeFileSync(jobFile, JSON.stringify({ engine: cfg.engine, modelDir, voice: cfg.voice, speed: cfg.speed, lang: cfg.kokoroLang, items: todo.map((c) => ({ text: c.text, out: c.wav })) }))
    const r = spawnSync(py, [SYNTH, jobFile], { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    if (r.status !== 0) throw new TtsError(`speech synthesis failed (${cfg.engine}/${cfg.voice}):\n${(r.stderr || r.stdout || '').trim().split('\n').slice(-8).join('\n')}`)
  }
  return clips.map((c) => ({ ...c, seconds: wavSeconds(c.wav) }))
}

/** Runs ffmpeg and throws on failure. */
function ff(ffmpeg, args) {
  const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (r.status !== 0) throw new TtsError('ffmpeg failed: ' + r.stderr)
}

/**
 * Puts the narration under a silent video: each clip starts at its `start` (seconds on the video's timeline), the mix is
 * loudness-normalised, and the result is mono AAC. The video stream is copied, not re-encoded.
 */
export function addNarration(ffmpeg, silentVideo, clips, out, { bitrate = 72 } = {}) {
  const inputs = clips.flatMap((c) => ['-i', c.wav])
  const delays = clips.map((c, i) => `[${i + 1}:a]adelay=${Math.round(c.start * 1000)}:all=1[a${i}]`)
  const mix = clips.length > 1 ? `${clips.map((_c, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0[mix]` : '[a0]anull[mix]'
  const filter = `${delays.join(';')};${mix};[mix]loudnorm=I=-17:TP=-2:LRA=7,aresample=24000,aformat=channel_layouts=mono[a]`
  ff(ffmpeg, ['-i', silentVideo, ...inputs, '-filter_complex', filter, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', `${bitrate}k`, '-ac', '1', '-movflags', '+faststart', out])
}
