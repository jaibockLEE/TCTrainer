// Paths and tool discovery for the guide generator.
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const GUIDES = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const ROOT = resolve(GUIDES, '..')
export const APP = resolve(ROOT, 'app')
export const E2E = resolve(ROOT, 'e2e')
export const DIST = process.env.E2E_DIST ? resolve(process.env.E2E_DIST) : resolve(APP, 'dist')
/** Everything the app serves for the Help page. Committed. */
export const OUT = resolve(APP, 'public/help')
export const OUT_PDF = resolve(OUT, 'pdf')
/** Intermediate files (screenshots, frames); git-ignored, safe to delete. */
export const WORK = resolve(GUIDES, '.work')
export const SHOTS = resolve(WORK, 'shots')

export const SITE = 'https://tctrainer.app'

/** Chrome via the puppeteer that lives in e2e/ (the root and app package.json must not depend on it). */
export function loadPuppeteer() {
  if (!existsSync(resolve(E2E, 'node_modules/puppeteer'))) {
    throw new Error('puppeteer is missing: run `npm ci --prefix e2e` first (it also downloads Chromium).')
  }
  return createRequire(resolve(E2E, 'package.json'))('puppeteer')
}

/** FFMPEG env, then .work/lessonmode/ffmpeg.exe (this checkout, or the main checkout when run from a git worktree), then PATH. */
export function findFfmpeg() {
  const tried = []
  const ok = (p) => { tried.push(p); return p && existsSync(p) }
  if (process.env.FFMPEG && ok(process.env.FFMPEG)) return process.env.FFMPEG
  const roots = [ROOT]
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    roots.push(dirname(resolve(ROOT, common)))
  } catch { /* not a git checkout */ }
  for (const r of roots) for (const n of ['ffmpeg.exe', 'ffmpeg']) if (ok(resolve(r, '.work/lessonmode', n))) return resolve(r, '.work/lessonmode', n)
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return 'ffmpeg' } catch { /* not on PATH */ }
  throw new Error(
    'ffmpeg not found. Set the FFMPEG env var to its path, put ffmpeg on PATH, or place it at .work/lessonmode/ffmpeg.exe.\n  looked at: ' +
      tried.filter(Boolean).join(', '),
  )
}
