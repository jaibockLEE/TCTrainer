// Points git at the committed .githooks/ folder (runs from the root `prepare` script).
// Does nothing outside a git checkout, e.g. in the Cloudflare build or a tarball.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

if (existsSync('.git') && existsSync('.githooks')) {
  try {
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' })
    console.log('git hooks: using .githooks (pre-push runs `npm run check`)')
  } catch {
    // git not installed; hooks are optional
  }
}
