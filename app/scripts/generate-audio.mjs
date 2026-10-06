// Pre-generates Taiwan-accent audio for every word with Azure text-to-speech
// (free tier: 0.5M characters/month; each book is well under 1,000 characters).
//
//   npm run audio            (reads AZURE_SPEECH_KEY / AZURE_SPEECH_REGION from .env.local)
//   npm run audio -- --force (regenerate every file)
//
// See AUDIO_SETUP.md for getting a key.
// Writes public/audio/<wordId>.mp3 and public/audio/manifest.json.
// Existing files are skipped, so you can replace any file with a teacher's
// recording and it will be kept. Use --force to regenerate everything.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(root, 'public/audio')
const words = JSON.parse(readFileSync(resolve(root, 'src/data/words.json'), 'utf8'))
const overrides = JSON.parse(readFileSync(resolve(root, 'src/data/speech-overrides.json'), 'utf8'))
const key = process.env.AZURE_SPEECH_KEY
const region = process.env.AZURE_SPEECH_REGION ?? 'eastasia'
const voice = process.env.AZURE_SPEECH_VOICE ?? 'zh-TW-HsiaoChenNeural'
const force = process.argv.includes('--force')

if (!key) {
  console.error('No Azure key found. Put AZURE_SPEECH_KEY=... in app/.env.local (see AUDIO_SETUP.md).')
  process.exit(1)
}

const CJK = /[㐀-鿿]/
// Keep in sync with writtenForm() and speakableText() in src/lib/vocab.ts.
function speakable(w) {
  if (overrides[w.id]?.say) return overrides[w.id].say
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => CJK.test(x)) ?? variants[0]
  return v.replace(/（.*?）|\(.*?\)/g, '').replace(/[？?！!，,。]/g, '').trim()
}

const escape = (s) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)

mkdirSync(outDir, { recursive: true })
const done = []
for (const w of words.filter((x) => !x.repeatOf)) {
  const file = resolve(outDir, `${w.id}.mp3`)
  if (existsSync(file) && !force) { done.push(w.id); continue }
  const ssml = `<speak version="1.0" xml:lang="zh-TW"><voice name="${voice}"><prosody rate="-10%">${escape(speakable(w))}</prosody></voice></speak>`
  const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'tctrainer',
    },
    body: ssml,
  })
  if (!res.ok) {
    const hint = res.status === 401 ? ' (check the key and region in .env.local)'
      : res.status === 429 ? ' (free-tier rate limit; run again in a minute and it will continue where it stopped)' : ''
    console.error(`${w.id} ${w.hanzi}: ${res.status} ${await res.text()}${hint}`)
    if (res.status === 401) process.exit(1)
    continue
  }
  writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  done.push(w.id)
  console.log(`${w.id} ${w.hanzi}`)
  await new Promise((r) => setTimeout(r, 150)) // stay under the free tier's rate limit
}

writeFileSync(resolve(outDir, 'manifest.json'), JSON.stringify(done) + '\n')
console.log(`${done.length} audio files listed in public/audio/manifest.json`)
