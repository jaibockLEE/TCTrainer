// Regenerates the user guides: videos + captions + posters + PDFs + guides.json in app/public/help/.
//   npm run guides                      everything (needs app/dist: run `npm run check` first)
//   npm run guides -- --only=first-lesson,sign-in
//   npm run guides -- --no-video        screenshots, PDFs and the manifest only (fast)
// See guides/README.md. Not part of CI or `npm run check`.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startServer } from '../e2e/lib/server.mjs'
import { DIST, GUIDES, OUT, OUT_PDF, SHOTS, WORK, findFfmpeg, loadPuppeteer } from './lib/env.mjs'
import { recordStoryboard } from './lib/run.mjs'
import { renderMock } from './lib/mockups.mjs'
import { buildPdfs } from './lib/pdf.mjs'
import { buildManifest } from './lib/manifest.mjs'

const args = process.argv.slice(2)
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const only = flag('only')?.split(',').map((s) => s.trim()).filter(Boolean)
const noVideo = args.includes('--no-video')
const noPdf = args.includes('--no-pdf')

const fail = (m) => { console.error('\nguides: ' + m); process.exit(1) }

if (!existsSync(resolve(DIST, 'index.html'))) fail(`${DIST} is missing. Build the app first: run \`npm run check\` (or \`npm run build --prefix app\`).`)
let ffmpeg
try { ffmpeg = findFfmpeg() } catch (e) { fail(e.message) }
let puppeteer
try { puppeteer = loadPuppeteer() } catch (e) { fail(e.message) }

// Storyboards, in a fixed order (file name order, prefixed with 01-, 02-... to order them).
const dir = resolve(GUIDES, 'storyboards')
const boards = []
for (const f of readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) boards.push((await import(pathToFileURL(resolve(dir, f)).href)).default)
const ids = boards.map((b) => b.id)
if (new Set(ids).size !== ids.length) fail('duplicate storyboard id')
if (only) for (const o of only) if (!ids.includes(o)) fail(`unknown guide "${o}". Known: ${ids.join(', ')}`)
const chosen = boards.filter((b) => !only || only.includes(b.id))

mkdirSync(OUT, { recursive: true }); mkdirSync(OUT_PDF, { recursive: true }); mkdirSync(SHOTS, { recursive: true }); mkdirSync(WORK, { recursive: true })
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
      await renderMock(browser, sb)
      results[sb.id] = { seconds: 0, bytes: 0 }
      console.log(`illustrated guide, ${sb.steps.length} pictures (${((Date.now() - t) / 1000).toFixed(0)}s)`)
      continue
    }
    const r = await recordStoryboard(browser, server.url, sb, ffmpeg, OUT, { video: !noVideo })
    if (r) results[sb.id] = r
    console.log(r ? `${r.seconds}s video, ${(r.bytes / 1e6).toFixed(2)} MB, ${r.cues.length} captions` : 'screenshots only', `(${((Date.now() - t) / 1000).toFixed(0)}s)`)
    if (r?.errors.length) console.log('  page errors: ' + [...new Set(r.errors)].join(' | '))
    if (r && r.bytes > 3e6) console.log('  !! video is over 3 MB')
    if (r && (r.seconds < 25 || r.seconds > 100)) console.log(`  !! video length ${r.seconds}s is outside 30-90 s`)
  }
  const manifest = buildManifest(boards, results)
  writeFileSync(resolve(OUT, 'guides.json'), JSON.stringify(manifest, null, 2) + '\n')
  if (!noPdf) await buildPdfs(browser, boards, manifest)
} finally {
  await browser.close()
  await server.close()
}
const size = (d) => readdirSync(d).filter((f) => statSync(resolve(d, f)).isFile()).reduce((n, f) => n + statSync(resolve(d, f)).size, 0)
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(0)}s. app/public/help: ${(size(OUT) / 1e6).toFixed(1)} MB media + ${(size(OUT_PDF) / 1e6).toFixed(1)} MB PDF.`)
void readFileSync
