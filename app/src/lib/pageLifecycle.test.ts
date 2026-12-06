import { afterEach, describe, expect, it, vi } from 'vitest'
import { INTERRUPTION_WINDOW_MS, PageLifecycle, settlesWithin } from './pageLifecycle'

describe('PageLifecycle', () => {
  it('runs hide listeners once per trip to the background and show listeners once on return', () => {
    const p = new PageLifecycle()
    const hide = vi.fn()
    const show = vi.fn()
    p.onHide(hide)
    p.onShow(show)
    p.show(0) // already visible: nothing
    expect(show).not.toHaveBeenCalled()
    p.hide(10)
    p.hide(20) // visibilitychange hidden, then pagehide: still one trip
    expect(hide).toHaveBeenCalledTimes(1)
    expect(p.hidden).toBe(true)
    expect(p.epoch).toBe(1)
    p.show(30)
    expect(show).toHaveBeenCalledTimes(1)
    p.hide(40)
    expect(p.epoch).toBe(2)
  })

  it('counts errors while hidden and shortly after a change as interruptions, not later ones', () => {
    const p = new PageLifecycle()
    expect(p.interrupted(0)).toBe(false) // a fresh page load is no interruption
    p.hide(1000)
    expect(p.interrupted(60_000)).toBe(true) // hidden however long
    p.show(70_000)
    expect(p.interrupted(70_000 + INTERRUPTION_WINDOW_MS - 1)).toBe(true)
    expect(p.interrupted(70_000 + INTERRUPTION_WINDOW_MS)).toBe(false)
  })

  it('a throwing listener never stops the others; unsubscribe works', () => {
    const p = new PageLifecycle()
    const ok = vi.fn()
    p.onHide(() => { throw new Error('x') })
    const off = p.onHide(ok)
    p.hide(0)
    expect(ok).toHaveBeenCalledTimes(1)
    off()
    p.show(1)
    p.hide(2)
    expect(ok).toHaveBeenCalledTimes(1)
  })

  it('reset makes it visible again with no recent change', () => {
    const p = new PageLifecycle()
    p.hide(0)
    p.reset()
    expect(p.hidden).toBe(false)
    expect(p.interrupted(1)).toBe(false)
  })
})

describe('settlesWithin', () => {
  afterEach(() => { vi.useRealTimers() })

  it('true when the promise settles in time (even rejected), false when it hangs (iOS resume on an interrupted context)', async () => {
    vi.useFakeTimers()
    await expect(settlesWithin(Promise.resolve(), 100)).resolves.toBe(true)
    await expect(settlesWithin(Promise.reject(new Error('no')), 100)).resolves.toBe(true)
    await expect(settlesWithin(undefined, 100)).resolves.toBe(true)
    const hang = settlesWithin(new Promise(() => {}), 100)
    await vi.advanceTimersByTimeAsync(100)
    await expect(hang).resolves.toBe(false)
  })
})
