import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COPY, RESEND_SECONDS, cleanCode, codeComplete, deleteReducer, errorCopy, flowReducer, initialDelete, initialFlow, isEmail,
  lastUsedText, secondsLeft, type Flow,
} from './accountModel'
import { CODE_MAX_ATTEMPTS, CODE_TTL_MS } from '@shared'

afterEach(() => vi.useRealTimers())

describe('sign-in flow state machine', () => {
  const sent = flowReducer(initialFlow, { type: 'codeSent', email: 'a@b.co', at: 1000 })
  it('email -> code, with the resend time 30 s out', () => {
    expect(sent).toEqual({ ...initialFlow, step: 'code', email: 'a@b.co', resendAt: 1000 + RESEND_SECONDS * 1000, sentAt: 1000 })
  })
  it('there is no separate age step any more: Step is email | code', () => {
    const f = flowReducer(sent, { type: 'verifyFailed', kind: 'age_required' })
    expect(f.step).toBe('code')
  })
  it('a wrong code stays on the code step with a calm specific message', () => {
    const f = flowReducer(sent, { type: 'verifyFailed', kind: 'bad_code', at: 5000 })
    expect(f.step).toBe('code')
    expect(errorCopy(f.error, f.issue)).toBe(COPY.wrongCode)
  })
  it('a failure after the 10 minute lifetime is worded as expired', () => {
    const f = flowReducer(sent, { type: 'verifyFailed', kind: 'bad_code', at: 1000 + CODE_TTL_MS })
    expect(f).toMatchObject({ error: 'bad_code', issue: 'expired' })
    expect(errorCopy(f.error, f.issue)).toBe(COPY.expired)
  })
  it('the 5th wrong code is worded as too many attempts; a new code resets the count', () => {
    let f = sent
    for (let i = 0; i < CODE_MAX_ATTEMPTS - 1; i++) f = flowReducer(f, { type: 'verifyFailed', kind: 'bad_code', at: 2000 })
    expect(f.issue).toBeNull()
    f = flowReducer(f, { type: 'verifyFailed', kind: 'bad_code', at: 2000 })
    expect(errorCopy(f.error, f.issue)).toBe(COPY.attempts)
    expect(flowReducer(f, { type: 'codeSent', email: 'a@b.co', at: 9000 })).toMatchObject({ failures: 0, issue: null, error: null })
  })
  it('network, 503 and rate failures keep the step and have their own copy', () => {
    for (const [kind, copy] of [['network', COPY.network], ['unavailable', COPY.unavailable], ['rate', COPY.rate]] as const) {
      const f = flowReducer(sent, { type: 'verifyFailed', kind })
      expect(f.step).toBe('code')
      expect(errorCopy(f.error, f.issue)).toBe(copy)
    }
  })
  it('age_required (fallback) asks for the tick on the code screen: no new code, no error, same step', () => {
    const f = flowReducer(sent, { type: 'verifyFailed', kind: 'age_required' })
    expect(f).toMatchObject({ step: 'code', needAge: true, error: null, resendAt: sent.resendAt, sentAt: sent.sentAt })
    const ticked = flowReducer(f, { type: 'ageTicked' })
    expect(ticked).toMatchObject({ step: 'code', needAge: false, confirm13: true, resendAt: sent.resendAt })
  })
  it('age_required after the tick was already sent is a bad code, not a loop', () => {
    const f = flowReducer({ ...sent, confirm13: true }, { type: 'verifyFailed', kind: 'age_required' })
    expect(f.step).toBe('code')
    expect(f.error).toBe('bad_code')
    expect(f.needAge).toBe(false)
  })
  it('a resend keeps the confirm13 tick', () => {
    const f: Flow = { ...sent, confirm13: true }
    expect(flowReducer(f, { type: 'codeSent', email: 'a@b.co', at: 9 }).confirm13).toBe(true)
  })
  it('network and rate errors keep the step; "different email" starts over', () => {
    expect(flowReducer(initialFlow, { type: 'sendFailed', kind: 'network' })).toMatchObject({ step: 'email', error: 'network' })
    expect(flowReducer(sent, { type: 'verifyFailed', kind: 'rate' }).step).toBe('code')
    expect(flowReducer(sent, { type: 'changeEmail' })).toEqual(initialFlow)
  })
})

describe('resend countdown', () => {
  it('counts down in whole seconds and reaches 0', () => {
    const at = 10_000 + RESEND_SECONDS * 1000
    expect(secondsLeft(at, 10_000)).toBe(30)
    expect(secondsLeft(at, 10_001)).toBe(30)
    expect(secondsLeft(at, 25_000)).toBe(15)
    expect(secondsLeft(at, at - 1)).toBe(1)
    expect(secondsLeft(at, at)).toBe(0)
    expect(secondsLeft(at, at + 5000)).toBe(0)
    expect(secondsLeft(null, 5)).toBe(0)
  })
  it('works with fake timers driving a clock', () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const at = RESEND_SECONDS * 1000
    const seen: number[] = []
    const t = setInterval(() => seen.push(secondsLeft(at, Date.now())), 1000)
    vi.advanceTimersByTime(31_000)
    clearInterval(t)
    expect(seen[0]).toBe(29)
    expect(seen[28]).toBe(1)
    expect(seen[29]).toBe(0)
    expect(seen.at(-1)).toBe(0)
  })
})

describe('inputs and copy', () => {
  it('cleanCode keeps only the first 6 digits (paste with spaces or dashes)', () => {
    expect(cleanCode('12 34-56')).toBe('123456')
    expect(cleanCode('1234567')).toBe('123456')
    expect(cleanCode('ab')).toBe('')
    expect(codeComplete('123 456')).toBe(true)
    expect(codeComplete('12345')).toBe(false)
  })
  it('isEmail', () => {
    expect(isEmail(' a@b.co ')).toBe(true)
    expect(isEmail('a@b')).toBe(false)
    expect(isEmail('a b@c.de')).toBe(false)
  })
  it('error copy is the agreed constants', () => {
    expect(errorCopy('network')).toBe("Couldn't reach the server. Check your connection and try again.")
    expect(errorCopy('rate')).toBe('Too many tries. Please wait a little and try again.')
    expect(errorCopy(null)).toBe('')
    expect(COPY.badCode).not.toMatch(/account|exist|regist/i)
  })
  it('lastUsedText', () => {
    const now = Date.UTC(2026, 10, 10, 12)
    expect(lastUsedText(now - 3600_000, now)).toBe('today')
    expect(lastUsedText(now - 86_400_000, now)).toBe('yesterday')
    expect(lastUsedText(now - 3 * 86_400_000, now)).toBe('3 days ago')
  })
})

describe('delete flow', () => {
  it('idle -> explain -> code, cancel returns to idle', () => {
    let d = deleteReducer(initialDelete, { type: 'open' })
    expect(d.step).toBe('explain')
    d = deleteReducer(d, { type: 'codeSent' })
    expect(d.step).toBe('code')
    d = deleteReducer(d, { type: 'failed', kind: 'bad_code' })
    expect(d).toEqual({ step: 'code', error: 'bad_code' })
    expect(deleteReducer(d, { type: 'cancel' })).toEqual(initialDelete)
  })
})
