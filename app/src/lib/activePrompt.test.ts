import { describe, expect, it } from 'vitest'
import { activePromptAudience, markShown, shouldShowActivePrompt, shownThisLaunch, type ShowInput } from './activePrompt'

const base: ShowInput = { status: 'signed-in', role: 'super', shownThisLaunch: false, onStudyToday: true, blocked: false }

describe('activePromptAudience (who is asked for feedback)', () => {
  it('the owner (signed in, role super) is in the audience', () => {
    expect(activePromptAudience({ status: 'signed-in', role: 'super' })).toBe('yes')
  })
  it('nobody else: plain users, admins (teachers), and accounts whose server sent no role', () => {
    expect(activePromptAudience({ status: 'signed-in', role: 'user' })).toBe('no')
    expect(activePromptAudience({ status: 'signed-in', role: 'admin' })).toBe('no')
    expect(activePromptAudience({ status: 'signed-in' })).toBe('no')
  })
  it('signed out or an expired session is never asked, even with a stale role', () => {
    expect(activePromptAudience({ status: 'signed-out' })).toBe('no')
    expect(activePromptAudience({ status: 'expired', role: 'super' })).toBe('no')
    expect(activePromptAudience({ status: 'signed-out', role: 'super' })).toBe('no')
  })
  it('while the session is loading the answer is "wait" (so nothing flashes)', () => {
    expect(activePromptAudience({ status: 'loading' })).toBe('wait')
    expect(activePromptAudience({ status: 'loading', role: 'super' })).toBe('wait')
  })
})

describe('shouldShowActivePrompt', () => {
  it('shows for the owner on Study (Today) when nothing else is open', () => {
    expect(shouldShowActivePrompt(base)).toBe(true)
  })
  it('only once per launch', () => {
    expect(shouldShowActivePrompt({ ...base, shownThisLaunch: true })).toBe(false)
  })
  it('only on the Study screen\'s Today part', () => {
    expect(shouldShowActivePrompt({ ...base, onStudyToday: false })).toBe(false)
  })
  it('never on top of another dialog (update, onboarding, a celebration) or while the page is hidden', () => {
    expect(shouldShowActivePrompt({ ...base, blocked: true })).toBe(false)
  })
  it('never for anyone outside the audience, or while loading', () => {
    expect(shouldShowActivePrompt({ ...base, role: 'user' })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, role: 'admin' })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, role: undefined })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, status: 'signed-out' })).toBe(false)
    expect(shouldShowActivePrompt({ ...base, status: 'loading' })).toBe(false)
  })
})

describe('once per launch', () => {
  it('starts unshown and stays shown after markShown (until the page reloads)', () => {
    expect(shownThisLaunch()).toBe(false)
    markShown()
    expect(shownThisLaunch()).toBe(true)
  })
})
