// Local gate: `npm run check`, then only the browser smoke suites the change can affect.
//
//   npm run gate               check + affected suites (scripts/affected-suites.mjs: core files, the suite map, the rules;
//                              the canary suite is added to any app change)
//   npm run gate -- --no-map   the same without the suite map (hand-written rules only)
//   npm run gate -- --all      check + every default suite (same as `cd e2e && npm run smoke`)
//   npm run gate -- --base=<ref>   diff against <ref> instead of origin/main
//
// Sequential, stops at the first failure, exits non-zero on any failure. GitHub Actions runs the full suite in parallel anyway.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { currentSuites } from './affected-suites.mjs'

const args = process.argv.slice(2)
const run = (cmd, cmdArgs, opts = {}) => {
  console.log(`\n$ ${cmd} ${cmdArgs.join(' ')}`)
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: true, ...opts })
  if (r.status !== 0) {
    console.error(`\ngate: FAILED at "${cmd} ${cmdArgs.join(' ')}"`)
    process.exit(r.status ?? 1)
  }
}

run('npm', ['run', 'check'])

const all = args.includes('--all')
const base = args.find((a) => a.startsWith('--base='))?.slice(7) || 'origin/main'
const suites = all ? null : currentSuites(base, true, { useMap: !args.includes('--no-map') })
if (!all && suites.length === 0) {
  console.log('\ngate: check passed; no browser suites affected by this change (docs/tooling only). Done.')
  process.exit(0)
}
if (!existsSync('e2e/node_modules/puppeteer')) run('npm', ['ci', '--prefix', 'e2e'])
console.log(`\ngate: running ${all ? 'ALL default' : 'affected'} suites: ${all ? '(everything)' : suites.join(', ')}`)
run('node', ['smoke.mjs', ...(all ? [] : [`--only=${suites.join(',')}`])], { cwd: 'e2e' })
console.log(`\ngate: PASSED (check + ${all ? 'all' : suites.join(',')} suites)`)
