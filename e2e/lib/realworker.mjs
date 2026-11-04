// Starts the REAL Worker (worker/index.ts) locally with `wrangler dev --local` and a real local D1 (SQLite via workerd/miniflare),
// serving the built app/dist through the Worker's assets binding. Used by the opt-in "realworker" suite (lib/twodevice.mjs).
//
// Safety: only ever local. The repo's wrangler.jsonc is never modified and never passed to wrangler: a temp copy (absolute paths, no cron
// triggers) goes to a temp dir together with the D1 state (--persist-to), and nothing here uses --remote. Random ports, no fixed 8787.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DIST } from './harness.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const WRANGLER = resolve(REPO, 'node_modules/wrangler/bin/wrangler.js')

/** Parses JSONC (comments and trailing commas), leaving "//" inside strings alone. */
export function parseJsonc(text) {
  let out = ''
  let inStr = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      out += c
      if (c === '\\') out += text[++i]
      else if (c === '"') inStr = false
    } else if (c === '"') { inStr = true; out += c }
    else if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n' }
    else if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++ }
    else out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

export const freePort = () => new Promise((res, rej) => {
  const s = createServer()
  s.once('error', rej)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)) })
})

const live = new Set()
/** Kills a process and everything it started (workerd is a grandchild). */
function killTree(child) {
  if (!child || child.pid === undefined) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } }
  } catch { /* already gone */ }
}
process.on('exit', () => { for (const c of live) killTree(c) })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const c of live) killTree(c); process.exit(130) })

const wranglerEnv = (home) => ({
  ...process.env,
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_HIDE_BANNER: 'true',
  CI: '1', // no prompts, no update check
  NO_COLOR: '1',
  XDG_CONFIG_HOME: home, // keep wrangler's own state away from the user's real config (and its login)
  CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '', // belt and braces: nothing here can reach a real account
})

/**
 * Starts the Worker. Returns { url, dir, stop(), log(), vars }.
 * Env knobs: E2E_REALWORKER_KEEP=1 keeps the temp dir (state + log) for debugging.
 */
export async function startRealWorker({ superAdminEmail, extraVars = {}, timeoutMs = 120_000 } = {}) {
  if (!superAdminEmail) throw new Error('startRealWorker needs superAdminEmail')
  const dir = mkdtempSync(join(tmpdir(), 'tct-realworker-'))
  const persist = join(dir, 'state')
  const home = join(dir, 'home')
  const base = parseJsonc(readFileSync(resolve(REPO, 'wrangler.jsonc'), 'utf8'))
  if (!base.d1_databases?.some((d) => d.binding === 'DB')) throw new Error('wrangler.jsonc has no DB binding')
  const config = {
    ...base,
    main: resolve(REPO, 'worker/index.ts'),
    assets: { ...base.assets, directory: DIST },
    d1_databases: base.d1_databases.map((d) => ({ ...d, migrations_dir: resolve(REPO, 'worker/migrations') })),
    triggers: { crons: [] }, // no scheduled pushes or retention while the test runs
  }
  const configPath = join(dir, 'wrangler.test.jsonc')
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const vars = {
    EMAIL_PROVIDER: 'dev',
    ENVIRONMENT: 'dev', // dev: sign-in codes come back in the X-Dev-Code header and the cookie is not Secure
    FEATURE_ACCOUNTS: '1',
    FEATURE_LEADERBOARD: '1',
    ALLOW_CUSTOM_NAMES: '1',
    AUTH_SECRET: randomBytes(24).toString('hex'),
    SUPER_ADMIN_EMAIL: superAdminEmail,
    ...extraVars,
  }
  const varArgs = Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])
  const env = wranglerEnv(home)
  let logText = ''
  const addLog = (b) => { logText = (logText + b.toString()).slice(-20_000) }

  // 1. the schema, into a local D1 in the temp dir (--local: a SQLite file; the remote database is never contacted)
  const mig = spawnSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'tctrainer', '--local', '--persist-to', persist, '--config', configPath], { env, cwd: dir, encoding: 'utf8', timeout: 120_000 })
  if (mig.status !== 0) throw new Error(`wrangler d1 migrations apply failed (${mig.status}): ${(mig.stdout + mig.stderr).slice(-1500)}`)

  // 2. the Worker
  const port = await freePort()
  const inspector = await freePort()
  const args = [WRANGLER, 'dev', '--local', '--config', configPath, '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspector), '--persist-to', persist, ...varArgs]
  const child = spawn(process.execPath, args, { env, cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
  live.add(child)
  child.stdout.on('data', addLog)
  child.stderr.on('data', addLog)
  let exited = null
  child.on('exit', (code) => { exited = code ?? -1 })
  const url = `http://127.0.0.1:${port}`

  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    killTree(child)
    live.delete(child)
    if (!process.env.E2E_REALWORKER_KEEP) {
      // Windows can hold the SQLite files for a moment after the kill.
      for (let i = 0; i < 10; i++) {
        try { rmSync(dir, { recursive: true, force: true }); break } catch { await new Promise((r) => setTimeout(r, 300)) }
      }
    } else console.log(`  (kept ${dir})`)
  }

  // 3. readiness: /api/config answers and reports both features on (so the DB binding is live)
  const t0 = Date.now()
  try {
    for (;;) {
      if (exited !== null) throw new Error(`wrangler dev exited with ${exited} before it was ready:\n${logText.slice(-1500)}`)
      if (Date.now() - t0 > timeoutMs) throw new Error(`wrangler dev not ready after ${timeoutMs} ms:\n${logText.slice(-1500)}`)
      try {
        const r = await fetch(`${url}/api/config`, { signal: AbortSignal.timeout(3000) })
        if (r.ok) {
          const cfg = await r.json()
          if (cfg.accounts === true && cfg.leaderboard === true) break
          throw new Error(`Worker is up but /api/config says ${JSON.stringify(cfg)}`)
        }
      } catch (e) {
        if (/Worker is up/.test(e?.message ?? '')) throw e
      }
      await new Promise((r) => setTimeout(r, 400))
    }
  } catch (e) {
    await stop()
    throw e
  }
  return { url, dir, port, vars, stop, log: () => logText }
}
