import { describe, expect, it } from 'vitest'
import { ALL_SUITES, classify, suitesFor } from './affected-suites.mjs'

describe('affected-suites mapper', () => {
  it('runs nothing for docs, research and notes only', () => {
    expect(suitesFor(['docs/x.md', 'research/a/b.pdf', 'CLAUDE.md', 'app/README.md'])).toEqual([])
    expect(suitesFor([])).toEqual([])
  })
  it('worker and shared run the account-backed suites', () => {
    expect(suitesFor(['worker/index.ts'])).toEqual(['account', 'board', 'invite', 'teacher', 'realworker'])
    expect(suitesFor(['shared/types.ts', 'worker/migrations/0001.sql'])).toEqual(['account', 'board', 'invite', 'teacher', 'realworker'])
  })
  it('realworker is opt-in: never part of ALL_SUITES, mapped from worker/shared and its own files', () => {
    expect(ALL_SUITES).not.toContain('realworker')
    expect(suitesFor(['e2e/lib/twodevice.mjs', 'e2e/lib/realworker.mjs'])).toEqual(['realworker'])
  })
  it('maps leaderboard / focus / invite components', () => {
    expect(suitesFor(['app/src/components/LeaderboardPanel.tsx'])).toEqual(['home', 'board', 'invite', 'teacher'])
  })
  it('maps the first-launch intro to its suites', () => {
    expect(suitesFor(['app/src/components/Onboarding.tsx'])).toEqual(['home', 'landing', 'intro', 'invite', 'teacher', 'help'])
    expect(suitesFor(['app/src/lib/intro.ts', 'e2e/lib/intro.mjs'])).toEqual(['landing', 'intro', 'invite'])
  })
  it('maps the Settings pages to the suites that drive their controls, and the settings suite to itself', () => {
    const s = suitesFor(['app/src/components/SettingsPages.tsx'])
    for (const n of ['settings', 'account', 'a11y', 'progress', 'mastery', 'xp', 'write', 'dexie']) expect(s).toContain(n)
    expect(suitesFor(['e2e/lib/settings.mjs'])).toEqual(['settings'])
    expect(suitesFor(['app/src/lib/settingsSummaries.ts'])).toEqual(['settings'])
  })

  it('maps teacher access (components, client lib, fake server, suite) to the teacher suite and its neighbours', () => {
    expect(suitesFor(['app/src/components/TeachersView.tsx'])).toEqual(['account', 'board', 'teacher'])
    expect(suitesFor(['app/src/lib/teacher.ts'])).toEqual(['board', 'teacher'])
    expect(suitesFor(['e2e/lib/teacher.mjs'])).toEqual(['teacher'])
    expect(suitesFor(['e2e/lib/board.mjs'])).toEqual(['intro', 'board', 'invite', 'teacher'])
    expect(suitesFor(['worker/routes/teacher.ts'])).toContain('teacher')
    expect(suitesFor(['worker/test/teacher.test.ts'])).toEqual([])
  })
  it('maps xp, write and lesson content', () => {
    expect(suitesFor(['app/src/lib/xp/levels.ts'])).toEqual(['lesson', 'home', 'xp', 'progress'])
    expect(suitesFor(['app/src/components/exercises/WriteExercise.tsx'])).toEqual(['write'])
    expect(suitesFor(['app/public/lessons/4-5.json'])).toEqual(['lesson', 'home'])
  })
  it('css maps to the styled screens; unit tests map to nothing', () => {
    expect(suitesFor(['app/src/styles/home.css'])).toEqual(['home', 'xp', 'progress', 'mastery', 'sentences', 'landing', 'intro', 'move', 'a11y'])
    expect(suitesFor(['app/src/lib/xp/levels.test.ts'])).toEqual([])
  })
  it('e2e lib edits run the suite they implement; shared plumbing runs all', () => {
    expect(suitesFor(['e2e/lib/data.mjs'])).toEqual(['dexie', 'offline'])
    expect(suitesFor(['e2e/lib/xp.mjs', 'e2e/lib/write.mjs'])).toEqual(['xp', 'write'])
    expect(suitesFor(['e2e/lib/harness.mjs'])).toEqual(ALL_SUITES)
    expect(suitesFor(['e2e/smoke.mjs'])).toEqual(ALL_SUITES)
  })
  it('an unknown path runs ALL suites, even next to docs', () => {
    expect(suitesFor(['app/src/lib/db.ts'])).toEqual(ALL_SUITES)
    expect(suitesFor(['package.json'])).toEqual(ALL_SUITES)
    expect(suitesFor(['docs/x.md', 'totally/new/place.bin'])).toEqual(ALL_SUITES)
  })
  it('normalises Windows separators and unions the results', () => {
    expect(suitesFor(['worker\\index.ts', 'app\\src\\components\\exercises\\WriteX.tsx'])).toEqual(['write', 'account', 'board', 'invite', 'teacher', 'realworker'])
  })
  it('glob semantics: * stays inside a folder, ** crosses folders', () => {
    expect(classify(['app/src/components/exercises/Write/deep.tsx'])[0].rule).toMatch(/no rule/)
    expect(classify(['app/src/deep/nested/x.css'])[0].rule).toBe('app/src/**/*.css')
    expect(classify(['docs/a/b/c.txt'])[0].rule).toBe('docs/**')
  })
})
