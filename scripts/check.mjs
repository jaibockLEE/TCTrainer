// `npm run check` entry point: runs the real gate (`npm run check:run`) and, only when it passes, records a stamp that
// .githooks/pre-push uses to avoid running the same ~3 minute check twice.
//
//   node scripts/check.mjs               run the gate; stamp on success
//   node scripts/check.mjs --for-push    pre-push hook mode: reads the push list on stdin, skips the gate if every pushed commit's
//                                        tree was already stamped as passing, otherwise runs it
//
// The stamp is a git TREE hash of the whole working directory (tracked + untracked-but-not-ignored files, computed with a
// throwaway copy of the index, so the real index is untouched). A pushed commit is only skipped when its tree equals a stamped
// tree, i.e. the byte-for-byte content that passed. Any difference (even one character, or a file the check itself rewrote)
// means no skip. Stored in the git dir (never committed, per worktree): .git/tct-check-stamp.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const git = (args, env = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } }).trim()
const ZERO = /^0+$/
const MAX_STAMPS = 20

/** Tree hash of the current working directory content, or null if it cannot be determined. */
export function workingTree() {
  const tmp = join(tmpdir(), `tct-index-${process.pid}-${Date.now()}`)
  try {
    const root = git(['rev-parse', '--show-toplevel'])
    const index = resolve(root, git(['rev-parse', '--git-path', 'index']))
    if (existsSync(index)) copyFileSync(index, tmp) // keeps the stat cache so `add -A` stays fast
    process.chdir(root)
    const env = { GIT_INDEX_FILE: tmp }
    git(['add', '-A'], env)
    return git(['write-tree'], env)
  } catch {
    return null
  } finally {
    rmSync(tmp, { force: true })
  }
}

const stampFile = () => resolve(git(['rev-parse', '--git-path', 'tct-check-stamp']))
const readStamps = () => {
  try {
    return readFileSync(stampFile(), 'utf8').split(/\r?\n/).map((l) => l.split(' ')[0]).filter((t) => /^[0-9a-f]{40,64}$/.test(t))
  } catch {
    return []
  }
}
export function writeStamp(tree) {
  const f = stampFile()
  mkdirSync(dirname(f), { recursive: true })
  const lines = [tree, ...readStamps().filter((t) => t !== tree)].slice(0, MAX_STAMPS)
  writeFileSync(f, lines.map((t, i) => (i === 0 ? `${t} ${new Date().toISOString()}` : t)).join('\n') + '\n')
}

/** Trees of the commits a push would send, from the pre-push hook's stdin. [] when nothing is being pushed (e.g. only deletes). */
export function pushedTrees(stdinText) {
  const trees = []
  for (const line of stdinText.split(/\r?\n/).filter(Boolean)) {
    const sha = line.split(' ')[1]
    if (!sha || ZERO.test(sha)) continue // branch deletion
    trees.push(git(['rev-parse', `${sha}^{tree}`])) // throws -> caller runs the gate
  }
  return trees
}

function runGate() {
  const before = workingTree()
  const r = spawnSync('npm', ['run', 'check:run'], { stdio: 'inherit', shell: true })
  if (r.status !== 0) return r.status ?? 1
  const after = workingTree()
  // The gate rewrites generated files; if it changed anything the content that passed is not what was fingerprinted, so no stamp.
  if (before && after && before === after) {
    writeStamp(after)
    console.log(`check: passed; stamped tree ${after.slice(0, 12)} (pre-push will skip re-running for this exact content)`)
  } else {
    console.log('check: passed, but the working tree changed while it ran (generated files?); not stamping, pre-push will re-run it')
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.includes('--for-push')) {
    let stdin = ''
    try { stdin = readFileSync(0, 'utf8') } catch { /* no stdin: run the gate */ }
    let skip = false
    try {
      const trees = pushedTrees(stdin)
      const stamped = new Set(readStamps())
      skip = trees.length > 0 && trees.every((t) => stamped.has(t))
    } catch { skip = false }
    if (skip) {
      console.log('pre-push: `npm run check` already passed on exactly this content; skipping')
      process.exit(0)
    }
  }
  process.exit(runGate())
}
