// Maps the files changed on this branch to the browser smoke suites worth running locally.
//
//   node scripts/affected-suites.mjs                 comma list for `smoke.mjs --only=...` ("" = nothing to run)
//   node scripts/affected-suites.mjs --explain       also say which rule matched each file (stderr)
//   node scripts/affected-suites.mjs --base=<ref>    compare against <ref> instead of origin/main
//   node scripts/affected-suites.mjs --json
//
// Changed files = `git diff <base>...HEAD` + uncommitted tracked changes + untracked files.
// GitHub CI always runs every suite in parallel, so this only decides what the *local* gate (`npm run gate`) runs.
//
// How a changed file picks suites (selectSuites):
//  1. CORE files (app shell, database, sync, service worker, build and test plumbing) run ALL suites.
//  2. App source (app/src, shared) with a usable SUITE MAP (scripts/suite-map.mjs: which files each suite really runs,
//     recorded from browser coverage): the suites that ran the file's functions, plus the suites of the files that import
//     one of its non-function VALUES (constants, objects, JSON: coverage cannot see where those are used), plus any suite
//     newer than the map. A file no suite ran is judged by all its importers (followed up through files no suite ran).
//     Reaching a core file that way, or finding nothing, runs ALL. A hand-written rule for the file is added on top.
//  3. Otherwise the hand-written RULES, top to bottom, first match wins; a path that matches no rule runs ALL.
//  The CANARY suite (~2 min, main paths) is added to every selection that touches the app, so a dependency the map
//  misses still cannot break the app unnoticed. Without a map (none, older than 30 days, gh missing) only 1 and 3 apply.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { importGraph, loadSuiteMap } from './suite-map.mjs'

/** Every suite `e2e/smoke.mjs --only=` accepts that belongs to the default CI set (`coverage` = every lesson, nightly only). */
export const ALL_SUITES = ['canary', 'lesson', 'home', 'xp', 'progress', 'mastery', 'write', 'sentences', 'landing', 'intro', 'move', 'update', 'account', 'board', 'invite', 'teacher', 'help', 'feedback', 'settings', 'tools', 'mic', 'dexie', 'offline', 'a11y']
/** Opt-in suites (never in the CI matrix or a default run): only the local gate picks them, by rule. realworker = the real Worker under `wrangler dev` (~75 s). */
export const OPT_SUITES = ['realworker']
const STYLE = ['home', 'sentences', 'xp', 'progress', 'mastery', 'landing', 'intro', 'move', 'a11y']

/** Files every screen depends on: a change runs ALL suites, whatever the map says. */
export const CORE = [
  'app/src/App.tsx', 'app/src/main.tsx', 'app/src/sw.ts', 'app/src/lib/db.ts', 'app/src/lib/settings.ts', 'app/src/lib/sync/**',
  'app/src/index.css', 'app/index.html', 'app/vite.config.ts', 'app/tsconfig*.json', 'app/package.json', 'app/package-lock.json',
  'e2e/smoke.mjs', 'e2e/lib/harness.mjs', 'e2e/lib/server.mjs', 'e2e/lib/coverage.mjs', 'e2e/lib/fitAudit.mjs', 'e2e/package.json', 'e2e/package-lock.json',
  'package.json', 'package-lock.json',
]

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
  ['app/src/lib/labels*', ['teacher', 'board', 'home', 'help', 'intro', 'tools', 'a11y']],
  ['app/src/components/Focus*', ['board', 'invite', 'home']],
  ['app/src/components/Invite*', ['board', 'invite', 'home']],
  // One-time admin invite links (Super admin tools > Admin invites, and the "Become an admin?" dialog anywhere in the app).
  ['app/src/components/AdminInvite*', ['board', 'invite', 'canary']],
  ['app/src/components/adminInvite.css', ['board', 'invite']],
  ['app/src/lib/adminInvite*', ['board', 'invite', 'canary']],
  ['app/src/lib/l10n/adminInvites*', ['board']],
  ['e2e/lib/adminInvites.mjs', ['board']],
  ['guides/**', []], // the guide generator is run by hand, never by CI
  ['app/public/help/**', ['help']],
  ['app/src/components/Feedback*', ['feedback', 'board']],
  ['app/src/components/feedback.css', ['feedback', 'board']],
  ['app/src/lib/feedback*', ['feedback', 'board']],
  ['app/src/lib/i18n*', ['settings', 'feedback', 'help', 'home', 'tools']],
  ['e2e/lib/feedback.mjs', ['feedback']],
  ['app/src/components/ActivePrompt*', ['feedback', 'home']],
  ['app/src/components/activePrompt.css', ['feedback', 'home']],
  ['app/src/lib/activePrompt*', ['feedback', 'home']],
  ['e2e/lib/activePrompt.mjs', ['feedback']],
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
  ['app/src/components/tools.css', ['tools']],
  ['app/src/components/Dictionary*', ['tools']],
  ['app/src/components/ToolsView*', ['tools']],
  ['app/src/lib/dictionary*', ['tools']],
  ['e2e/lib/tools.mjs', ['tools']],
  // The Camera tool: its vendored reader, converted dictionary, the scripts that make them and the test photos.
  ['app/src/components/CameraTool*', ['tools']],
  ['app/src/lib/ocr/**', ['tools']],
  ['app/public/ocr/**', ['tools']],
  ['app/public/cedict/**', ['tools']],
  ['app/scripts/vendor-ocr.mjs', []],
  ['app/scripts/build-cedict.mjs', []],
  ['app/src/components/HandwritingTool*', ['tools']],
  ['app/src/components/ReadOut*', ['tools']],
  ['app/src/components/ToolHead*', ['tools']],
  ['app/src/lib/handwriting/**', ['tools']],
  ['app/src/lib/translate*', ['tools']],
  ['app/public/handwriting/**', ['tools']],
  ['app/scripts/build-handwriting.mjs', []],
  // Stroke files (Writing practice, guided-lesson write steps, Handwriting tool) and the script that adds the AnimCJK ones.
  ['app/public/hanzi/**', ['write', 'tools']],
  ['app/scripts/vendor-animcjk-strokes.mjs', []],
  ['e2e/fixtures/ocr/**', ['tools']],
  ['app/src/lib/helpGuides*', ['help']],
  ['app/src/components/UpdateModal*', ['update', 'settings']],
  ['app/src/components/AboutSection*', ['update', 'settings']],
  ['app/src/components/Changelog*', ['update', 'settings']],
  ['app/src/lib/autoUpdate*', ['update']],
  ['app/src/lib/updateSafety*', ['update']],
  ['app/src/lib/changelog*', ['update', 'settings']],
  // AUTHORITATIVE (the map is not consulted): every user-visible change edits the changelog, and lib/changelog.ts parses
  // it at module load (so the map credits every suite). Its format is unit-tested; it is shown only by What's new and the
  // update dialog, whose suites these are.
  ['app/src/data/changelog.json', ['update', 'settings', 'help', 'a11y'], 'only'],
  ['app/src/lib/pwa.ts', ['update', 'offline', 'settings']],
  ['app/src/components/MoveNotice*', ['move', 'home']],
  ['app/src/lib/moveNotice*', ['move', 'home']],
  ['app/src/lib/xp/**', ['xp', 'progress', 'home', 'lesson']],
  ['app/src/components/exercises/Write*', ['write']],
  // Word-order free groups (which lines accept a list in another order): the guided lesson and Practice -> Sentences.
  ['app/scripts/lesson-overrides/word-order.json', ['lesson', 'sentences', 'home']],
  ['app/scripts/word-order-free.mjs', ['lesson', 'sentences', 'home']],
  ['app/public/lessons/**', ['lesson', 'home']],
  ['app/scripts/lesson-*', ['lesson', 'home']],
  ['app/scripts/lesson-overrides/**', ['lesson', 'home']],
  // The combo badge (components/ComboBadge.tsx): a fixed overlay in lessons and practice sessions.
  ['app/src/components/combo.css', ['lesson', 'sentences', 'mastery', 'a11y']],
  // The streak fire on the session progress bar (components/FireBar.tsx) and its colours: lessons and practice sessions.
  ['app/src/components/fire.css', ['lesson', 'sentences', 'mastery', 'a11y']],
  ['app/src/**/*.css', STYLE],
  ['app/index.html', STYLE],
  // The e2e suite itself: a lib file maps to the suite it implements; shared plumbing runs everything.
  ['e2e/artifacts/**', []],
  ['e2e/lib/canary.mjs', ['canary']],
  ['e2e/lib/lesson.mjs', ['lesson']],
  ['e2e/lib/pinyinpick.mjs', ['lesson']], // run by the lesson suite
  ['e2e/lib/hearts.mjs', ['lesson']], // run by the lesson suite
  ['e2e/lib/lessonzh.mjs', ['lesson']], // run by the lesson suite (the lesson in Chinese)
  ['e2e/lib/comprehension.mjs', ['lesson']], // run by the lesson suite (comprehension questions show their lines)
  ['e2e/lib/practicesfx.mjs', ['lesson']], // run by the lesson suite
  ['e2e/lib/answeraudio.mjs', ['lesson']], // run by the lesson suite (one sound, then the Chinese said, after every answer)
  ['e2e/lib/streak.mjs', ['lesson', 'sentences']], // the streak fire probe (harness playRun, practicesfx, sentences)
  ['e2e/lib/home.mjs', ['home']],
  ['e2e/lib/sessionsize.mjs', ['home']], // run by the home suite (questions per practice session)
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
  ['e2e/lib/speakmore.mjs', ['mic']],
  ['e2e/lib/micresume.mjs', ['mic']],
  ['e2e/lib/a11y.mjs', ['a11y']],
  ['e2e/lib/data.mjs', ['dexie', 'offline']],
  ['e2e/lib/mediacache.mjs', ['offline']], // run by the offline suite (book files kept after their first use, warm-up)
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
// A third element 'only' makes a rule authoritative: for its files the suite map is not consulted.
const compiled = RULES.map(([glob, suites, mode]) => ({ glob, suites, only: mode === 'only', rx: toRegExp(glob) }))
const coreRx = CORE.map(toRegExp)
export const isCore = (file) => coreRx.some((rx) => rx.test(file))
/** App source the suite map can speak for (it records app/src and shared files). */
const isMappable = (file) => /^(app\/src|shared)\/.+\.(tsx?|jsx?|mjs|json)$/.test(file) && !/\.test\.|__tests__/.test(file)
const norm = (raw) => raw.replace(/\\/g, '/').replace(/^\.\//, '')

/** Whether an import edge can carry one of the target's non-function values (see dataExports in suite-map.mjs). */
const carriesData = (info, data) => {
  if (!data || !data.size) return false
  if (info.effect || data.has('*')) return true
  if (info.names === '*') return true
  for (const n of info.names) if (data.has(n)) return true
  return false
}

/**
 * The suites a source file can affect according to the suite map, or null when the map cannot narrow it (run ALL).
 * See the header. `importers`: from importGraph() (target -> Map(importer -> edge), plus .data), or a plain
 * Map(target -> Set(importer)) in which every edge counts as carrying data.
 */
export function mapSuites(file, { map, importers }) {
  const found = new Set(map.files[file] ?? [])
  const seen = new Set([file])
  const queue = [file]
  while (queue.length) {
    const f = queue.shift()
    const ran = !!map.files[f]
    const data = importers?.data?.get(f)
    const edges = importers?.get(f)
    for (const [imp, info] of edges instanceof Map ? edges : [...(edges ?? [])].map((i) => [i, null])) {
      // From a file a suite ran, only an importer of its values can be affected where the file's own functions do not run.
      if (ran && info && !carriesData(info, data) && !info.reexport) continue
      if (seen.has(imp)) continue
      seen.add(imp)
      const own = map.files[imp]
      if (own) {
        own.forEach((s) => found.add(s))
        if (info?.reexport) queue.push(imp) // passes the values on to its own importers
        continue
      }
      if (isCore(imp)) return null // reached the app shell through files no suite ran: cannot narrow
      queue.push(imp) // a file no suite ran (types, constants, glue): look further up
    }
  }
  if (!found.size) return null
  const newer = ALL_SUITES.filter((s) => s !== 'canary' && !map.suites.includes(s))
  return { suites: [...found, ...newer], how: `${(map.files[file] ?? []).length ? 'ran by its suites' : 'not run itself'} + importers${newer.length ? ` + newer suites ${newer.join(',')}` : ''}` }
}

/**
 * Hand-written rules only (no map, no core list): what each file maps to.
 * @returns {{ file: string, rule: string, suites: string[] }[]}
 */
export function classify(files) {
  return files.map((raw) => {
    const file = norm(raw)
    const hit = compiled.find((r) => r.rx.test(file))
    if (!hit) return { file, rule: '(no rule: run everything)', suites: ALL_SUITES }
    return { file, rule: hit.glob, suites: hit.suites }
  })
}

/**
 * The full selection (header 1-3): core files, the suite map when given, the rules. `ctx` = { map, importers } or {}.
 * @returns {{ file: string, rule: string, suites: string[] }[]}
 */
export function classifyWith(files, ctx = {}) {
  return files.map((raw) => {
    const file = norm(raw)
    if (isCore(file)) return { file, rule: 'core file: run everything', suites: ALL_SUITES }
    const hit = compiled.find((r) => r.rx.test(file))
    if (ctx.map && isMappable(file) && !hit?.only) {
      const m = mapSuites(file, ctx)
      if (!m) return { file, rule: 'suite map cannot narrow it (reaches the app shell, or nothing ran it): run everything', suites: ALL_SUITES }
      const suites = [...new Set([...(hit?.suites ?? []), ...m.suites])]
      return { file, rule: `suite map (${m.how})${hit ? ` + rule ${hit.glob}` : ''}`, suites }
    }
    if (!hit) return { file, rule: '(no rule: run everything)', suites: ALL_SUITES }
    return { file, rule: hit.glob, suites: hit.suites }
  })
}

/** Suites for a change with the full selection, in canonical order, with the canary added to anything touching the app. */
export function selectSuites(files, ctx = {}) {
  const classified = classifyWith(files, ctx)
  const set = new Set(classified.flatMap((c) => c.suites))
  const touchesApp = classified.some((c) => c.suites.length && /^(app|e2e|shared)\//.test(c.file))
  if (touchesApp && [...set].some((s) => s !== 'realworker')) set.add('canary')
  return [...ALL_SUITES, ...OPT_SUITES].filter((s) => set.has(s))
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

/** The suites to run for the current checkout (ALL when the base is missing). `useMap: false` = rules only. */
export function currentSuites(base = 'origin/main', explain = false, { useMap = true } = {}) {
  const files = changedFiles(base)
  if (files === null) {
    console.error(`affected-suites: cannot diff against ${base} (run \`git fetch origin\`); running ALL suites`)
    return ALL_SUITES
  }
  let ctx = {}
  if (useMap && files.some((f) => isMappable(norm(f)))) {
    const { map, why } = loadSuiteMap()
    if (map) ctx = { map, importers: importGraph() }
    console.error(`affected-suites: ${map ? 'using' : 'NOT using'} the suite map: ${why}${map ? '' : ' (rules only; unmapped app files run ALL)'}`)
  }
  const classified = classifyWith(files, ctx)
  if (explain) for (const c of classified) console.error(`  ${c.file}  <-  ${c.rule}  =>  ${c.suites.join(',') || '(none)'}`)
  return selectSuites(files, ctx)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const base = args.find((a) => a.startsWith('--base='))?.slice(7) || 'origin/main'
  const suites = currentSuites(base, args.includes('--explain'), { useMap: !args.includes('--no-map') })
  console.log(args.includes('--json') ? JSON.stringify(suites) : suites.join(','))
}
