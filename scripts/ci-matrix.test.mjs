import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ALL_SUITES } from './affected-suites.mjs'

// The e2e matrix in ci.yml must cover every default smoke suite exactly once, or CI silently stops testing something.
describe('ci.yml e2e matrix', () => {
  const yml = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  const groups = [...yml.matchAll(/suites:\s*'([^']+)'/g)].map((m) => m[1].split(','))

  it('has groups', () => expect(groups.length).toBeGreaterThan(1))
  it('covers each default suite exactly once', () => {
    const all = groups.flat()
    expect([...all].sort()).toEqual([...ALL_SUITES].sort())
  })
  it('smoke.mjs registers every suite name', () => {
    const smoke = readFileSync(new URL('../e2e/smoke.mjs', import.meta.url), 'utf8')
    for (const s of ALL_SUITES) expect(smoke).toContain(`['${s}',`)
  })
})
