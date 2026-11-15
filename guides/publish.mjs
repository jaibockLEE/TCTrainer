// Publishes the generated guide media (mp4, vtt, posters, PDFs) as assets of the GitHub release tagged `guides-latest`.
// The media is not in git. The CI deploy job downloads these assets into app/dist/help before `wrangler deploy`.
//
//   npm run guides:publish                 upload what is in app/public/help now (the output of the last `npm run guides`)
//   npm run guides:publish -- --generate   run the generator first (about 15 minutes; needs a fresh app/dist, so `npm run check` first)
//   npm run guides:publish -- --dry-run    show what would be uploaded and deleted, change nothing on GitHub
//
// The release is replaced IN PLACE, so old versions disappear: every file in the manifest is uploaded with --clobber, and every
// release asset that the manifest no longer lists is deleted. Asset names are flat: `pdf/x.pdf` is stored as `pdf--x.pdf`
// (the deploy job turns that back into `pdf/x.pdf`).
//
// Uses the jaibockLEE GitHub account whatever gh's active account is: the token comes from `gh auth token --user jaibockLEE`.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { OUT, ROOT, WORK } from './lib/env.mjs'
import { TAG, expectedAssets, manifests } from './lib/assets.mjs'

const ACCOUNT = process.env.GUIDES_GH_ACCOUNT || 'jaibockLEE'
const REPO = process.env.GUIDES_REPO || 'jaibockLEE/TCTrainer'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const fail = (m) => { console.error('\nguides:publish: ' + m); process.exit(1) }
const mb = (n) => (n / 1e6).toFixed(2) + ' MB'

if (args.includes('--generate')) {
  console.log('Running the generator first ...')
  const r = spawnSync(process.execPath, [resolve(ROOT, 'guides/generate.mjs')], { stdio: 'inherit' })
  if (r.status !== 0) fail('the generator failed; nothing was published.')
}
const manifestFile = resolve(OUT, 'guides.json')
if (!existsSync(manifestFile)) fail(`${manifestFile} is missing. Run \`npm run guides\` first.`)
// Every generated language (guides.json, guides.zh-TW.json): assets of a language not generated here would be deleted as stale.
const assets = expectedAssets(manifests())
const missing = assets.filter((a) => !existsSync(a.file))
if (missing.length) fail(`these files are listed in guides.json but are not on disk (run \`npm run guides\`):\n  ${missing.map((a) => a.name).join('\n  ')}`)
console.log(`${assets.length} files, ${mb(assets.reduce((n, a) => n + statSync(a.file).size, 0))} in total:`)
for (const a of assets) console.log(`  ${mb(statSync(a.file).size).padStart(9)}  ${a.name}`)

let token
try { token = execFileSync('gh', ['auth', 'token', '--user', ACCOUNT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() } catch (e) {
  fail(`could not get a token for the GitHub account "${ACCOUNT}" (\`gh auth token --user ${ACCOUNT}\` failed: ${String(e.stderr || e.message).trim()}).\n  Log it in with \`gh auth login\` (or set GUIDES_GH_ACCOUNT), then try again.`)
}
if (!token) fail(`gh returned no token for "${ACCOUNT}".`)
const gh = (a) => execFileSync('gh', a, { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })

let existing = null // asset names now on the release, or null when the release does not exist yet
try { existing = JSON.parse(gh(['release', 'view', TAG, '--repo', REPO, '--json', 'assets'])).assets.map((a) => a.name) } catch (e) {
  if (!/not found/i.test(String(e.stderr))) fail(`could not read release ${TAG} of ${REPO}: ${String(e.stderr || e.message).trim()}`)
}
const keep = new Set(assets.map((a) => a.name))
const stale = (existing ?? []).filter((n) => !keep.has(n))
console.log(`\nRelease ${TAG} of ${REPO}: ${existing ? `${existing.length} assets now, ${stale.length} stale to delete` : 'does not exist yet, will be created'}.`)
if (dryRun) { console.log(`Dry run: would upload ${assets.length} files${stale.length ? ' and delete ' + stale.join(', ') : ''}. Nothing changed.`); process.exit(0) }

if (!existing) {
  gh(['release', 'create', TAG, '--repo', REPO, '--title', 'Guide media (latest)', '--latest=false', '--target', 'main',
    '--notes', 'Generated user-guide media (narrated videos, captions, posters, PDFs) for the Help page. Replaced in place by `npm run guides:publish`; the deploy job downloads these files. Not a software release.'])
  console.log('Created the release.')
}
// `gh release upload` names an asset after its file, so everything is copied under its flat name first. Small batches: a failure names the batch.
const stage = resolve(WORK, 'publish')
try {
  for (let i = 0; i < assets.length; i += 8) {
    const batch = assets.slice(i, i + 8)
    rmSync(stage, { recursive: true, force: true }); mkdirSync(stage, { recursive: true })
    for (const a of batch) copyFileSync(a.file, resolve(stage, a.name))
    gh(['release', 'upload', TAG, ...batch.map((a) => resolve(stage, a.name)), '--repo', REPO, '--clobber'])
    console.log(`Uploaded ${batch.map((a) => a.name).join(', ')}`)
  }
} finally { rmSync(stage, { recursive: true, force: true }) }
for (const n of stale) { gh(['release', 'delete-asset', TAG, n, '--repo', REPO, '--yes']); console.log(`Deleted stale asset ${n}`) }
const final = JSON.parse(gh(['release', 'view', TAG, '--repo', REPO, '--json', 'assets'])).assets
console.log(`\nPublished: ${final.length} assets, ${mb(final.reduce((n, a) => n + a.size, 0))} on release ${TAG} of ${REPO}.`)
