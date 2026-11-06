// Maps the files changed on this branch to the browser smoke suites worth running locally.
//
//   node scripts/affected-suites.mjs                 comma list for `smoke.mjs --only=...` ("" = nothing to run)
//   node scripts/affected-suites.mjs --explain       also say which rule matched each file (stderr)
//   node scripts/affected-suites.mjs --base=<ref>    compare against <ref> instead of origin/main
//   node scripts/affected-suites.mjs --json
//
// Changed files = `git diff <base>...HEAD` + uncommitted tracked changes + untracked files.
// Rules are checked top to bottom, first match wins. A path that matches no rule runs ALL suites (the safe default).
// GitHub CI always runs every suite in parallel, so this only decides what the *local* gate (`npm run gate`) runs.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/** Every suite `e2e/smoke.mjs --only=` accepts that belongs to the default CI set (`coverage` = every lesson, nightly only). */
export const ALL_SUITES = ['lesson', 'home', 'xp', 'progress', 'mastery', 'write', 'sentences', 'landing', 'intro', 'move', 'update', 'account', 'board', 'invite', 'teacher', 'help', 'settings', 'mic', 'dexie', 'offline', 'a11y']
/** Opt-in suites (never in the CI matrix or a default run): only the local gate picks them, by rule. realworker = the real Worker under `wrangler dev` (~75 s). */
export const OPT_SUITES = ['realworker']
const STYLE = ['home', 'sentences', 'xp', 'progress', 'mastery', 'landing', 'intro', 'move', 'a11y']

/** [glob, suites]. `**` crosses folders, `*` does not. Documented in CLAUDE.md. */
export const RULES = [
  // Nothing a browser test can see.
  ['**/*.md', []],
  ['docs/**', []],
  ['research/**', []],
  ['sources/**', []],
  ['.claude/**', []],
  ['.github/**', []], // workflows can only be tested by Actions itself
  ['.githooks/**', []],
  ['.gitignore', []],
  ['.gitattributes', []],
  ['scripts/**', []],
  ['app/src/**/*.test.*', []], // unit tests run in `npm run check`
  ['app/src/**/__tests__/**', []],
  ['worker/**/*.test.*', []],
  ['shared/**/*.test.*', []],
  // Worker / shared contract: the account-backed suites.
  ['worker/**', ['account', 'board', 'invite', 'teacher', 'realworker']],
  ['shared/**', ['account', 'board', 'invite', 'teacher', 'realworker']],
  ['wrangler*.jsonc', ['account', 'board', 'invite', 'teacher', 'realworker']],
  // App features.
  ['app/src/components/Leaderboard*', ['board', 'invite', 'teacher', 'home']],
  ['app/src/components/AdminTools*', ['board', 'teacher', 'invite', 'a11y']],
  ['app/src/components/SuperAdminTools*', ['board', 'teacher']],
  ['app/src/components/lbParts*', ['board', 'invite', 'teacher']],
  ['app/src/components/useDepthHistory*', ['board', 'teacher', 'settings']],
  ['app/src/lib/adminUsers*', ['board', 'teacher']],
  ['app/src/components/Teacher*', ['teacher', 'board', 'account']],
  ['app/src/components/teachers.css', ['teacher', 'board', 'a11y']],
  ['app/src/components/AdminsSection*', ['teacher', 'board', 'account']],
  ['app/src/lib/teacher*', ['teacher', 'board']],
  ['app/src/lib/admins*', ['teacher', 'board', 'account']],
  ['app/src/lib/labels*', ['teacher', 'board', 'home', 'help', 'intro', 'a11y']],
  ['app/src/components/Focus*', ['board', 'invite', 'home']],
  ['app/src/components/Invite*', ['board', 'invite', 'home']],
  ['guides/**', []], // the guide generator is run by hand, never by CI
  ['app/public/help/**', ['help']],
  ['app/src/components/Onboarding*', ['intro', 'landing', 'invite', 'help', 'home', 'teacher']],
  ['app/src/components/Landing*', ['intro', 'landing', 'invite', 'home', 'teacher']],
  ['app/src/lib/intro*', ['intro', 'landing', 'invite']],
  ['app/src/lib/landing*', ['intro', 'landing', 'invite']],
  ['app/src/components/Help*', ['help', 'home', 'intro', 'teacher']],
  // Settings pages hold controls many suites drive (goal, mastery, XP, writing, backup, account, board admins).
  ['app/src/components/Settings*', ['settings', 'account', 'board', 'help', 'a11y', 'progress', 'mastery', 'xp', 'write', 'home', 'dexie', 'offline', 'landing']],
  ['app/src/components/settings.css', ['settings', 'help', 'intro', 'progress', 'home', 'a11y']],
  ['app/src/components/settingsFocus.ts', ['settings', 'help', 'intro', 'progress', 'home', 'a11y']],
  ['app/src/components/useSettingsHistory.ts', ['settings', 'help', 'intro', 'progress', 'home', 'a11y']],
  ['app/src/components/ReplayIntro.tsx', ['settings', 'help', 'intro', 'progress', 'home', 'a11y']],
  ['app/src/components/WeeklyGoalPicker.tsx', ['settings', 'help', 'intro', 'progress', 'home', 'a11y']],
  ['app/src/lib/settingsSummaries*', ['settings']],
  ['app/src/components/help.css', ['help']],
  ['app/src/lib/helpGuides*', ['help']],
  ['app/src/components/UpdateModal*', ['update', 'settings']],
  ['app/src/components/AboutSection*', ['update', 'settings']],
  ['app/src/components/Changelog*', ['update', 'settings']],
  ['app/src/lib/autoUpdate*', ['update']],
  ['app/src/lib/updateSafety*', ['update']],
  ['app/src/lib/changelog*', ['update', 'settings']],
  ['app/src/data/changelog.json', ['update', 'settings']],
  ['app/src/lib/pwa.ts', ['update', 'offline', 'settings']],
  ['app/src/components/MoveNotice*', ['move', 'home']],
  ['app/src/lib/moveNotice*', ['move', 'home']],
  ['app/src/lib/xp/**', ['xp', 'progress', 'home', 'lesson']],
  ['app/src/components/exercises/Write*', ['write']],
  ['app/public/lessons/**', ['lesson', 'home']],
  ['app/scripts/lesson-*', ['lesson', 'home']],
  ['app/scripts/lesson-overrides/**', ['lesson', 'home']],
  ['app/src/**/*.css', STYLE],
  ['app/index.html', STYLE],
  // The e2e suite itself: a lib file maps to the suite it implements; shared plumbing runs everything.
  ['e2e/artifacts/**', []],
  ['e2e/lib/lesson.mjs', ['lesson']],
  ['e2e/lib/pinyinpick.mjs', ['lesson']], // run by the lesson suite
  ['e2e/lib/hearts.mjs', ['lesson']], // run by the lesson suite
  ['e2e/lib/practicesfx.mjs', ['lesson']], // run by the lesson suite
  ['e2e/lib/home.mjs', ['home']],
  ['e2e/lib/xp.mjs', ['xp']],
  ['e2e/lib/progress.mjs', ['progress']],
  ['e2e/lib/mastery.mjs', ['mastery']],
  ['e2e/lib/write.mjs', ['write']],
  ['e2e/lib/sentences.mjs', ['sentences']],
  ['e2e/lib/landing.mjs', ['landing']],
  ['e2e/lib/intro.mjs', ['intro']],
  ['e2e/lib/move.mjs', ['move']],
  ['e2e/lib/update.mjs', ['update']],
  ['e2e/lib/account.mjs', ['account']],
  ['e2e/lib/board.mjs', ['board', 'teacher', 'intro', 'invite']],
  ['e2e/lib/invite.mjs', ['invite']],
  ['e2e/lib/teacher.mjs', ['teacher']],
  ['e2e/lib/help.mjs', ['help']],
  ['e2e/fixtures/help/**', ['help']],
  ['e2e/lib/settings.mjs', ['settings']],
  ['e2e/lib/mic.mjs', ['mic']],
  ['e2e/lib/a11y.mjs', ['a11y']],
  ['e2e/lib/data.mjs', ['dexie', 'offline']],
  ['e2e/lib/realworker.mjs', ['realworker']],
  ['e2e/lib/twodevice.mjs', ['realworker']],
  // Anything else (harness.mjs, server.mjs, smoke.mjs, fixtures, lockfiles, other app/src/**, package.json, ...) falls through to ALL.
]

const toRegExp = (glob) =>
  new RegExp(
    '^' +
      glob
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\//g, '\u0001')
        .replace(/\*\*/g, '\u0002')
        .replace(/\*/g, '[^/]*')
        .replace(/\u0001/g, '(?:.*/)?')
        .replace(/\u0002/g, '.*') +
      '$',
  )
const compiled = RULES.map(([glob, suites]) => ({ glob, suites, rx: toRegExp(glob) }))

/** @returns {{ file: string, rule: string, suites: string[] }[]} */
export function classify(files) {
  return files.map((raw) => {
    const file = raw.replace(/\\/g, '/').replace(/^\.\//, '')
    const hit = compiled.find((r) => r.rx.test(file))
    if (!hit) return { file, rule: '(no rule: run everything)', suites: ALL_SUITES }
    return { file, rule: hit.glob, suites: hit.suites }
  })
}

/** Suites to run for a list of changed files, in canonical (smoke.mjs) order. */
export function suitesFor(files) {
  const set = new Set(classify(files).flatMap((c) => c.suites))
  return [...ALL_SUITES, ...OPT_SUITES].filter((s) => set.has(s))
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).filter(Boolean)

/** Files changed vs. base (committed on this branch), plus uncommitted and untracked. Returns null when the base ref does not exist. */
export function changedFiles(base = 'origin/main') {
  let committed
  try {
    committed = git(['diff', '--name-only', `${base}...HEAD`])
  } catch {
    return null
  }
  return [...new Set([...committed, ...git(['diff', '--name-only', 'HEAD']), ...git(['ls-files', '--others', '--exclude-standard'])])]
}

/** The suites to run for the current checkout (ALL when the base is missing). */
export function currentSuites(base = 'origin/main', explain = false) {
  const files = changedFiles(base)
  if (files === null) {
    console.error(`affected-suites: cannot diff against ${base} (run \`git fetch origin\`); running ALL suites`)
    return ALL_SUITES
  }
  if (explain) for (const c of classify(files)) console.error(`  ${c.file}  <-  ${c.rule}  =>  ${c.suites.join(',') || '(none)'}`)
  return suitesFor(files)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const base = args.find((a) => a.startsWith('--base='))?.slice(7) || 'origin/main'
  const suites = currentSuites(base, args.includes('--explain'))
  console.log(args.includes('--json') ? JSON.stringify(suites) : suites.join(','))
}
