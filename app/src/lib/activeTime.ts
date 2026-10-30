// Active-time measurement for a mounted screen (the guided-lesson view).
// Time counts only while the page is visible, and a stretch with no activity
// (pointer, key, touch, scroll, audio) counts for at most IDLE_CAP_MS, so a
// phone left open on a desk doesn't earn minutes.
import { useEffect, useRef } from 'react'

/** Most time one stretch without activity adds. */
export const IDLE_CAP_MS = 60_000
/** How often the hook saves the time measured so far. */
export const FLUSH_EVERY_MS = 30_000

export interface ActiveTimer {
  /** The student did something (or audio is playing) at `t` (ms). */
  activity(t: number): void
  /** The page became visible or hidden at `t`. */
  setVisible(t: number, visible: boolean): void
  /** Active ms measured since the last take, up to `t`; resets the count. */
  take(t: number): number
}

/** Pure bookkeeping, driven by explicit timestamps (see the tests). */
export function createActiveTimer(start: number, visible = true, cap = IDLE_CAP_MS): ActiveTimer {
  let last = start // time up to which ms have been accounted
  let lastActivity = start
  let isVisible = visible
  let pending = 0
  const advance = (t: number) => {
    if (t <= last) return
    if (isVisible) pending += Math.max(0, Math.min(t, lastActivity + cap) - last)
    last = t
  }
  return {
    activity(t) { advance(t); lastActivity = Math.max(lastActivity, t) },
    setVisible(t, v) {
      advance(t)
      isVisible = v
      if (v) lastActivity = Math.max(lastActivity, t) // coming back is activity
    },
    take(t) { advance(t); const ms = Math.round(pending); pending = 0; return ms },
  }
}

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'scroll', 'input'] as const

/**
 * Measures active time while the calling component is mounted and passes it to
 * `onFlush` every FLUSH_EVERY_MS, when the page is hidden, and on unmount or
 * pagehide (`final` is true for those last two, when the student is leaving).
 */
export function useActiveTimer(onFlush: (ms: number, final: boolean) => void | Promise<unknown>) {
  const flushRef = useRef(onFlush)
  useEffect(() => { flushRef.current = onFlush })

  useEffect(() => {
    const now = () => Date.now()
    const timer = createActiveTimer(now(), document.visibilityState !== 'hidden')
    const flush = (final: boolean) => {
      const ms = timer.take(now())
      if (ms > 0 || final) void Promise.resolve(flushRef.current(ms, final)).catch(() => {})
    }
    const onActivity = () => timer.activity(now())
    const onVisibility = () => {
      const visible = document.visibilityState !== 'hidden'
      timer.setVisible(now(), visible)
      if (!visible) flush(false)
    }
    const onPageHide = () => flush(true)

    for (const e of EVENTS) window.addEventListener(e, onActivity, { capture: true, passive: true })
    // Audio elements live outside the DOM, so their events never reach the page.
    // Count them as activity by watching play() and the element's progress.
    const proto = typeof HTMLMediaElement === 'undefined' ? undefined : HTMLMediaElement.prototype
    const originalPlay = proto?.play
    const watched = new WeakSet<HTMLMediaElement>()
    if (proto && originalPlay) {
      proto.play = function (this: HTMLMediaElement) {
        onActivity()
        if (!watched.has(this)) {
          watched.add(this)
          this.addEventListener('timeupdate', onActivity)
        }
        return originalPlay.call(this)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    const interval = setInterval(() => flush(false), FLUSH_EVERY_MS)
    return () => {
      clearInterval(interval)
      for (const e of EVENTS) window.removeEventListener(e, onActivity, { capture: true })
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      if (proto && originalPlay && proto.play !== originalPlay) proto.play = originalPlay
      flush(true)
    }
  }, [])
}
