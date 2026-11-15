// Regenerates the user guides: narrated videos + captions + posters + PDFs + guides.json in app/public/help/.
// Only guides.json is committed; the media is published to the `guides-latest` release by `npm run guides:publish`.
//   npm run guides                      everything (needs app/dist: run `npm run check` first)
//   npm run guides -- --only=first-lesson,sign-in
//   npm run guides -- --no-video        screenshots, PDFs and the manifest only (fast)
//   npm run guides -- --no-tts          silent videos (no speech engine needed)
//   npm run guides -- --lang=zh-TW      the Mandarin (Taiwan) guides: app in 繁體中文, output in app/public/help/zh-TW/
// See guides/README.md. Not part of CI or `npm run check`.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startServer } from '../e2e/lib/server.mjs'
import { DIST, GUIDES, OUT, WORK, findFfmpeg, loadPuppeteer } from './lib/env.mjs'
import { LANGS, localize, outFor } from './lib/lang.mjs'
import { recordStoryboard } from './lib/run.mjs'
import { renderMock } from './lib/mockups.mjs'
import { buildPdfs } from './lib/pdf.mjs'
import { buildManifest } from './lib/manifest.mjs'
import { TtsError, loadTtsConfig } from './lib/tts.mjs'

const args = process.argv.slice(2)
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const only = flag('only')?.split(',').map((s) => s.trim()).filter(Boolean)
const noVideo = args.includes('--no-video')
const noPdf = args.includes('--no-pdf')
const noTts = args.includes('--no-tts')
const lang = flag('lang') ?? 'en'
if (!LANGS.includes(lang)) { console.error(`guides: unknown --lang=${lang} (use ${LANGS.join(' or ')})`); process.exit(1) }
const dirs = outFor(lang)

const fail = (m) => { console.error('\nguides: ' + m); process.exit(1) }

if (!existsSync(resolve(DIST, 'index.html'))) fail(`${DIST} is missing. Build the app first: run \`npm run check\` (or \`npm run build --prefix app\`).`)
let ffmpeg
try { ffmpeg = findFfmpeg() } catch (e) { fail(e.message) }
let tts = null
if (!noVideo && !noTts) {
  try { tts = loadTtsConfig(lang) } catch (e) { fail(e.message) }
  console.log(`Narration: ${tts.engine} / ${tts.voice} / speed ${tts.speed} (change in guides/tts.config.json; --no-tts for silent videos)`)
}
let puppeteer
try { puppeteer = loadPuppeteer() } catch (e) { fail(e.message) }

// Storyboards, in a fixed order (file name order, prefixed with 01-, 02-... to order them).
const dir = resolve(GUIDES, 'storyboards')
const boards = []
for (const f of readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) boards.push((await import(pathToFileURL(resolve(dir, f)).href)).default)
try { boards.splice(0, boards.length, ...boards.map((b) => localize(b, lang))) } catch (e) { fail(e.message) }
const ids = boards.map((b) => b.id)
if (new Set(ids).size !== ids.length) fail('duplicate storyboard id')
if (only) for (const o of only) if (!ids.includes(o)) fail(`unknown guide "${o}". Known: ${ids.join(', ')}`)
const chosen = boards.filter((b) => !only || only.includes(b.id))

mkdirSync(OUT, { recursive: true }); mkdirSync(dirs.out, { recursive: true }); mkdirSync(dirs.pdf, { recursive: true }); mkdirSync(dirs.shots, { recursive: true }); mkdirSync(WORK, { recursive: true })
const server = await startServer(DIST)
const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--hide-scrollbars'],
})
const t0 = Date.now()
const results = {}
try {
  for (const sb of chosen) {
    const t = Date.now()
    process.stdout.write(`${sb.id}: `)
    if (sb.mock) {
      await renderMock(browser, sb, lang)
      results[sb.id] = { seconds: 0, bytes: 0 }
      console.log(`illustrated guide, ${sb.steps.length} pictures (${((Date.now() - t) / 1000).toFixed(0)}s)`)
      continue
    }
    const r = await recordStoryboard(browser, server.url, sb, ffmpeg, dirs.out, { video: !noVideo, tts, lang })
    if (r) results[sb.id] = r
    console.log(r ? `${r.seconds}s video, ${(r.bytes / 1e6).toFixed(2)} MB, ${r.cues.length} captions` : 'screenshots only', `(${((Date.now() - t) / 1000).toFixed(0)}s)`)
    if (r?.errors.length) console.log('  page errors: ' + [...new Set(r.errors)].join(' | '))
    if (r && r.bytes > 4e6) console.log('  !! video is over 4 MB: lower VIDEO.crf/width in lib/recorder.mjs')
    if (r && (r.seconds < 25 || r.seconds > (tts ? 180 : 100))) console.log(`  !! video length ${r.seconds}s is outside ${tts ? '25-180' : '25-100'} s`)
    if (r && r.cues.length !== sb.steps.length) console.log(`  !! ${r.cues.length} captions for ${sb.steps.length} steps`)
  }
  const manifest = buildManifest(boards, results, lang)
  writeFileSync(dirs.manifest, JSON.stringify(manifest, null, 2) + '\n')
  if (!noPdf) await buildPdfs(browser, boards, manifest, lang)
} catch (e) {
  if (e instanceof TtsError) console.error('\nguides: ' + e.message)
  else throw e
  process.exitCode = 1
} finally {
  await browser.close()
  await server.close()
}
const size = (d) => readdirSync(d).filter((f) => statSync(resolve(d, f)).isFile()).reduce((n, f) => n + statSync(resolve(d, f)).size, 0)
if (!process.exitCode) console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(0)}s (${lang}). ${dirs.out}: ${(size(dirs.out) / 1e6).toFixed(1)} MB media + ${(size(dirs.pdf) / 1e6).toFixed(1)} MB PDF.`)
void readFileSync
