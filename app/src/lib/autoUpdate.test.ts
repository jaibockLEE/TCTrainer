import { describe, expect, it } from 'vitest'
import { updateProgress, APPLY_COOLDOWN_MS, MAX_APPLIES, MIN_IDLE_MS, loopGuardAllows, parseApplies, routeFor, shouldAutoApply, withApply, type AutoApplyInput } from './autoUpdate'

const NOW = 1_000_000_000_000
const base: AutoApplyInput = {
  status: { kind: 'update-ready' }, route: 'home', activeRun: false, typing: false, visibility: 'visible', lastApplied: null, now: NOW,
}
const ok = (o: Partial<AutoApplyInput> = {}) => shouldAutoApply({ ...base, ...o })

describe('shouldAutoApply', () => {
  it('applies a ready update on every quiet screen', () => {
    for (const route of ['home', 'progress', 'friends', 'settings-list'] as const) expect(ok({ route })).toBe(true)
  })
  it('never applies on a screen with work in it', () => {
    for (const route of ['run', 'other'] as const) expect(ok({ route })).toBe(false)
  })
  it('never interrupts an active lesson, exercise or attempt, even on a quiet route', () => {
    expect(ok({ activeRun: true })).toBe(false)
  })
  it('never applies while typing', () => expect(ok({ typing: true })).toBe(false))
  it('waits for the app to be in the foreground', () => {
    expect(ok({ visibility: 'hidden' })).toBe(false)
    expect(ok({ visibility: 'visible' })).toBe(true)
  })
  it('needs a ready update', () => {
    for (const kind of ['idle', 'downloading', 'offline-ready', 'failed', 'applying', 'update-failed']) expect(ok({ status: { kind } })).toBe(false)
  })
  it('does not try offline', () => expect(ok({ online: false })).toBe(false))
  it('waits until the learner has stopped touching the screen', () => {
    expect(ok({ idleMs: MIN_IDLE_MS - 1 })).toBe(false)
    expect(ok({ idleMs: MIN_IDLE_MS })).toBe(true)
  })
  it('blocks within the cooldown after an apply and allows after it', () => {
    expect(ok({ lastApplied: NOW - 1000 })).toBe(false)
    expect(ok({ lastApplied: NOW - APPLY_COOLDOWN_MS + 1 })).toBe(false)
    expect(ok({ lastApplied: NOW - APPLY_COOLDOWN_MS })).toBe(true)
  })
})

describe('loop guard', () => {
  it('stops after too many applies in the window, even when each is past the cooldown', () => {
    const step = APPLY_COOLDOWN_MS + 1000
    const recent = Array.from({ length: MAX_APPLIES }, (_, i) => NOW - (i + 1) * step)
    expect(loopGuardAllows({ lastApplied: recent[0], recentApplies: recent, now: NOW })).toBe(false)
    expect(loopGuardAllows({ lastApplied: null, recentApplies: recent.slice(0, MAX_APPLIES - 1), now: NOW })).toBe(true)
  })
  it('simulated reload loop: each reload leaves a waiting update, yet at most one apply happens', () => {
    let applies: number[] = []
    let t = NOW
    let count = 0
    for (let reload = 0; reload < 50; reload++) {
      t += 4000 // each reload comes back a few seconds later with the update still "waiting"
      if (shouldAutoApply({ ...base, now: t, lastApplied: applies.at(-1) ?? null, recentApplies: applies })) { applies = withApply(applies, t); count++ }
    }
    expect(count).toBe(1)
  })
  it('a clock that moved backwards does not block forever', () => {
    expect(loopGuardAllows({ lastApplied: NOW + 10 * APPLY_COOLDOWN_MS, now: NOW })).toBe(true)
  })
})

describe('updateProgress', () => {
  it('uses real counts while downloading', () => {
    expect(updateProgress({ phase: 'downloading', done: 8, total: 20 })).toEqual({ label: 'Downloading the new version… 40%', percent: 40 })
    expect(updateProgress({ phase: 'downloading', done: 99, total: 100 }).percent).toBe(99)
  })
  it('is honestly indeterminate when no count is known', () => {
    expect(updateProgress({ phase: 'downloading' })).toEqual({ label: 'Downloading the new version…', percent: null })
    expect(updateProgress({ phase: 'downloading', done: 3, total: 0 }).percent).toBeNull()
    expect(updateProgress({ phase: 'installing' })).toEqual({ label: 'Installing…', percent: null })
    expect(updateProgress({ phase: 'restarting' })).toEqual({ label: 'Restarting TC Trainer…', percent: null })
  })
  it('clamps odd counts', () => expect(updateProgress({ phase: 'downloading', done: 50, total: 20 }).percent).toBe(100))
})

describe('helpers', () => {
  it('classifies the views', () => {
    expect(routeFor({ name: 'home' })).toBe('home')
    expect(routeFor({ name: 'progress' })).toBe('progress')
    expect(routeFor({ name: 'friends' })).toBe('friends')
    expect(routeFor({ name: 'settings' })).toBe('settings-list')
    expect(routeFor({ name: 'sentences' })).toBe('run')
    expect(routeFor({ name: 'settings', page: 'sound' })).toBe('other')
    expect(routeFor({ name: 'guided' })).toBe('run')
    expect(routeFor({ name: 'review' })).toBe('run')
    for (const name of ['lesson', 'help', 'teachers', 'something-new']) expect(routeFor({ name })).toBe('other')
  })
  it('keeps ten recent applies, dropping old ones', () => {
    let list: number[] = []
    for (let i = 0; i < 20; i++) list = withApply(list, NOW + i)
    expect(list.length).toBe(10)
    expect(withApply([NOW - 10 * 60 * 60_000], NOW)).toEqual([NOW])
  })
  it('reads stored applies defensively', () => {
    expect(parseApplies(null)).toEqual([])
    expect(parseApplies('nope')).toEqual([])
    expect(parseApplies('{"a":1}')).toEqual([])
    expect(parseApplies('[1,"x",2]')).toEqual([1, 2])
  })
})
