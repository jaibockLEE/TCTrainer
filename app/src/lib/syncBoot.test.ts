// The wiring between sign-in and the sync engine: boot decision table, conflict flow, mocked engine.
import { describe, expect, it, vi } from 'vitest'
import { bootDecision, conflictReducer, createSyncBoot, sessionEnded, type ConflictPhase } from './syncBoot'

describe('bootDecision', () => {
  const base = { accounts: true, status: 'signed-in' as const, userId: 'u1', activeFor: null as string | null }
  it.each([
    [{ ...base, accounts: false }, 'none'],
    [{ ...base }, 'start'],
    [{ ...base, activeFor: 'u1' }, 'none'],
    [{ ...base, activeFor: 'u0' }, 'start'],
    [{ ...base, userId: undefined }, 'none'],
    [{ ...base, status: 'loading' as const, activeFor: 'u1' }, 'none'],
    [{ ...base, status: 'signed-out' as const, activeFor: 'u1' }, 'stop'],
    [{ ...base, status: 'signed-out' as const }, 'none'],
    [{ ...base, status: 'expired' as const, activeFor: 'u1' }, 'stop'],
    [{ ...base, status: 'expired' as const }, 'none'],
  ])('%j -> %s', (input, want) => { expect(bootDecision(input)).toBe(want) })

  it('a 401 inside the engine means the session ended', () => {
    expect(sessionEnded('signed-out-needed')).toBe(true)
    expect(sessionEnded('idle')).toBe(false)
  })
})

describe('conflictReducer', () => {
  it('walks choose -> confirm-fresh -> back and ends in idle', () => {
    let p: ConflictPhase = { step: 'idle' }
    p = conflictReducer(p, { type: 'found', userId: 'u2' })
    expect(p).toEqual({ step: 'choose', userId: 'u2' })
    p = conflictReducer(p, { type: 'askFresh' })
    expect(p).toEqual({ step: 'confirm-fresh', userId: 'u2' })
    p = conflictReducer(p, { type: 'back' })
    expect(p.step).toBe('choose')
    expect(conflictReducer(p, { type: 'done' })).toEqual({ step: 'idle' })
  })
  it('askFresh and back do nothing outside their step', () => {
    const idle: ConflictPhase = { step: 'idle' }
    expect(conflictReducer(idle, { type: 'askFresh' })).toBe(idle)
    expect(conflictReducer(idle, { type: 'back' })).toBe(idle)
  })
})

function boot(starts: Array<{ ok: true } | { conflict: 'other-account' }>) {
  const start = vi.fn(async (_userId: string, _decision?: string) => starts.shift() ?? { ok: true as const })
  const stop = vi.fn()
  const signOut = vi.fn(async () => undefined)
  return { b: createSyncBoot({ start: start as never, stop, signOut }), start, stop, signOut }
}

describe('createSyncBoot (mocked engine)', () => {
  it('starts once per user', async () => {
    const { b, start } = boot([])
    await b.ensure('u1'); await b.ensure('u1')
    expect(start).toHaveBeenCalledTimes(1)
    expect(b.activeFor()).toBe('u1')
    expect(b.phase().step).toBe('idle')
  })

  it('a conflict waits for a choice; merge resolves it', async () => {
    const { b, start } = boot([{ conflict: 'other-account' }, { ok: true }])
    await b.ensure('u2')
    expect(b.phase()).toEqual({ step: 'choose', userId: 'u2' })
    await b.ensure('u2') // the hook re-running must not restart or reset the question
    expect(start).toHaveBeenCalledTimes(1)
    await b.decide('merge-into-this-account')
    expect(start).toHaveBeenLastCalledWith('u2', 'merge-into-this-account')
    expect(b.phase().step).toBe('idle')
  })

  it('start fresh needs the second confirmation step before the engine is asked', async () => {
    const { b, start } = boot([{ conflict: 'other-account' }, { ok: true }])
    await b.ensure('u2')
    b.askFresh()
    expect(b.phase().step).toBe('confirm-fresh')
    expect(start).toHaveBeenCalledTimes(1)
    await b.decide('start-fresh-on-this-device')
    expect(start).toHaveBeenLastCalledWith('u2', 'start-fresh-on-this-device')
    expect(b.phase().step).toBe('idle')
  })

  it('cancel stops the engine, clears the question and signs out', async () => {
    const { b, stop, signOut } = boot([{ conflict: 'other-account' }])
    await b.ensure('u2')
    await b.cancel()
    expect(stop).toHaveBeenCalled()
    expect(signOut).toHaveBeenCalled()
    expect(b.phase().step).toBe('idle')
    expect(b.activeFor()).toBeNull()
  })

  it('stop during a start in flight discards its result', async () => {
    let release!: (r: { conflict: 'other-account' }) => void
    const start = vi.fn(() => new Promise<{ conflict: 'other-account' }>((r) => { release = r }))
    const b = createSyncBoot({ start, stop: vi.fn(), signOut: vi.fn(async () => undefined) })
    const p = b.ensure('u2')
    b.stop()
    release({ conflict: 'other-account' })
    await p
    expect(b.phase().step).toBe('idle')
  })

  it('an engine that throws never breaks the app and allows a retry', async () => {
    const start = vi.fn().mockRejectedValueOnce(new Error('db')).mockResolvedValue({ ok: true })
    const b = createSyncBoot({ start, stop: vi.fn(), signOut: vi.fn(async () => undefined) })
    await b.ensure('u1')
    expect(b.activeFor()).toBeNull()
    await b.ensure('u1')
    expect(b.activeFor()).toBe('u1')
  })
})
