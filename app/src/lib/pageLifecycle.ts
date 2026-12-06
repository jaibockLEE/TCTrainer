// The page going to the background and coming back, for everything that holds audio hardware (the microphone stream,
// the analysis AudioContext, speech recognition, the sound-effect context).
//
// Why (owner, 2026-12, iPhone home-screen app): after switching to another app and back, the microphone sometimes
// recorded but never stopped by itself, or word checking stopped working until the app was force-closed. iOS suspends or
// "interrupts" audio while the app is in the background; objects created before (an AudioContext, a recogniser) can come
// back stuck, and a force close was the only thing that rebuilt them. Now everything listens here: going hidden stops and
// releases what it holds, and the next use after coming back builds fresh objects.
//
// PURE core (PageLifecycle, injected clock) so the rules are unit-tested; the one instance is wired to the document below.

/** Errors and odd states within this long of a hide/show are blamed on the switch, not on the learner or the device. */
export const INTERRUPTION_WINDOW_MS = 2000

export class PageLifecycle {
  private hiddenNow = false
  private lastChange = -Infinity
  private epochN = 0
  private readonly hideFns = new Set<() => void>()
  private readonly showFns = new Set<() => void>()

  /** The page went to the background (hidden, or pagehide). Repeated calls while hidden do nothing. */
  hide(now: number): void {
    this.lastChange = now
    if (this.hiddenNow) return
    this.hiddenNow = true
    this.epochN++
    for (const f of [...this.hideFns]) { try { f() } catch { /* one listener never breaks the others */ } }
  }

  /** The page is visible again (or restored from the back/forward cache). */
  show(now: number): void {
    if (!this.hiddenNow) return
    this.hiddenNow = false
    this.lastChange = now
    for (const f of [...this.showFns]) { try { f() } catch { /* ignore */ } }
  }

  get hidden(): boolean { return this.hiddenNow }
  /** Goes up by one every time the page goes to the background: an object made in an older epoch is stale. */
  get epoch(): number { return this.epochN }

  /** Hidden now, or a hide/show happened within INTERRUPTION_WINDOW_MS. */
  interrupted(now: number): boolean {
    return this.hiddenNow || now - this.lastChange < INTERRUPTION_WINDOW_MS
  }

  /** Test hook: visible, no recent change (listeners stay). */
  reset(): void { this.hiddenNow = false; this.lastChange = -Infinity }

  onHide(fn: () => void): () => void { this.hideFns.add(fn); return () => { this.hideFns.delete(fn) } }
  onShow(fn: () => void): () => void { this.showFns.add(fn); return () => { this.showFns.delete(fn) } }
}

export const pageLifecycle = new PageLifecycle()
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export const onPageHide = (fn: () => void) => pageLifecycle.onHide(fn)
export const onPageShow = (fn: () => void) => pageLifecycle.onShow(fn)
export const pageEpoch = (): number => pageLifecycle.epoch
/** Whether an audio error now is most likely the app switch (see INTERRUPTION_WINDOW_MS). */
export const recentlyInterrupted = (): boolean => pageLifecycle.interrupted(now())

/**
 * Called when the learner starts something (a recording, listening): a tap means the page is visible, even if the
 * browser never told us it came back (a missed visibilitychange). Then the usual "came back" handlers run.
 */
export function noteForeground(): void {
  if (!pageLifecycle.hidden) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  pageLifecycle.show(now())
}

/** Test and e2e hooks: drive the lifecycle without a real document. */
export const simulatePageHide = () => pageLifecycle.hide(now())
export const simulatePageShow = () => pageLifecycle.show(now())
export const resetPageLifecycle = () => pageLifecycle.reset()

/**
 * Resolves true once `p` settles in time, false after `ms` (the promise keeps going). iOS can leave
 * AudioContext.resume() pending forever on an interrupted context, so nothing awaits it without a limit.
 */
export function settlesWithin(p: Promise<unknown> | undefined | void, ms: number): Promise<boolean> {
  if (!p) return Promise.resolve(true)
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms)
    p.then(() => { clearTimeout(t); resolve(true) }, () => { clearTimeout(t); resolve(true) })
  })
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pageLifecycle.hide(now())
    else pageLifecycle.show(now())
  })
  window.addEventListener('pagehide', () => pageLifecycle.hide(now()))
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted) pageLifecycle.show(now()) })
}
