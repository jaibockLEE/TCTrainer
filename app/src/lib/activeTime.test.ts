import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActiveTimer, FLUSH_EVERY_MS, IDLE_CAP_MS } from './activeTime'

describe('createActiveTimer', () => {
  it('counts continuous activity in full', () => {
    const t = createActiveTimer(0)
    for (let s = 10_000; s <= 120_000; s += 10_000) t.activity(s)
    expect(t.take(120_000)).toBe(120_000)
    expect(t.take(120_000)).toBe(0)
  })
  it('caps a gap with no activity', () => {
    const t = createActiveTimer(0)
    t.activity(5_000)
    // 10 minutes of nothing, then a tap
    t.activity(605_000)
    expect(t.take(605_000)).toBe(5_000 + IDLE_CAP_MS)
  })
  it('stops counting while idle at take time', () => {
    const t = createActiveTimer(0)
    expect(t.take(10 * 60_000)).toBe(IDLE_CAP_MS)
  })
  it('does not count while the page is hidden, and returning is activity', () => {
    const t = createActiveTimer(0)
    t.activity(20_000)
    t.setVisible(30_000, false)
    t.setVisible(500_000, true)
    expect(t.take(510_000)).toBe(30_000 + 10_000)
  })
  it('ignores a clock that goes backwards', () => {
    const t = createActiveTimer(1000)
    t.activity(500)
    expect(t.take(400)).toBe(0)
  })
})

const mocks = vi.hoisted(() => ({ flush: vi.fn() }))

describe('useActiveTimer', () => {
  beforeEach(() => { vi.useFakeTimers(); mocks.flush.mockReset() })
  afterEach(() => vi.useRealTimers())

  it('flushes every 30 s and finally on unmount', async () => {
    // No DOM in this test environment: provide the minimum the hook touches.
    const listeners = new Map<string, Set<() => void>>()
    const target = {
      addEventListener: (e: string, f: () => void) => { (listeners.get(e) ?? listeners.set(e, new Set()).get(e)!).add(f) },
      removeEventListener: (e: string, f: () => void) => { listeners.get(e)?.delete(f) },
      visibilityState: 'visible',
    }
    vi.stubGlobal('window', target)
    vi.stubGlobal('document', target)
    let cleanup: (() => void) | undefined
    vi.doMock('react', () => ({
      useRef: (v: unknown) => ({ current: v }),
      useEffect: (fn: () => (() => void) | void) => { cleanup = fn() as () => void },
    }))
    vi.resetModules()
    const { useActiveTimer } = await import('./activeTime')
    useActiveTimer(mocks.flush)
    for (const f of listeners.get('pointerdown') ?? []) f()
    vi.advanceTimersByTime(FLUSH_EVERY_MS)
    expect(mocks.flush).toHaveBeenCalledTimes(1)
    expect(mocks.flush.mock.calls[0][0]).toBe(FLUSH_EVERY_MS)
    expect(mocks.flush.mock.calls[0][1]).toBe(false)
    vi.advanceTimersByTime(5_000)
    for (const f of listeners.get('pagehide') ?? []) f()
    expect(mocks.flush).toHaveBeenLastCalledWith(5_000, true)
    cleanup?.()
    expect(mocks.flush).toHaveBeenLastCalledWith(0, true)
    expect(listeners.get('pointerdown')?.size).toBe(0)
    vi.unstubAllGlobals()
    vi.doUnmock('react')
  })
})
