// ONE long-lived AudioContext for analysis (microphone level meter, decodeAudioData). iPhones allow
// only a handful of AudioContexts per page and keep their hardware audio session open until each is
// closed, so we never create one per recording. Closed when the page goes away.
//
// After an app switch (owner, 2026-12): iOS leaves a context made before it 'interrupted' or 'suspended', and its
// resume() can stay pending forever, so the level meter stayed flat and a recording never stopped by itself. Going to
// the background now marks the context STALE (lib/pageLifecycle.ts); the next live use closes it and makes a fresh one,
// resume() is never awaited without a time limit, and a context that will not run is replaced (once per use).
import { onPageHide, pageEpoch, settlesWithin } from './pageLifecycle'

type Ctor = new () => AudioContext

function ctor(): Ctor | undefined {
  const g = globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }
  return g.AudioContext ?? g.webkitAudioContext
}

/** How long to wait for resume() before treating the context as stuck. */
export const RESUME_TIMEOUT_MS = 1000

let ctx: AudioContext | null = null
/** The page epoch the context was made in; an older one is stale (the page was in the background since). */
let madeIn = 0
let created = 0

/** The shared analysis context, created on first use; null when Web Audio is unavailable. */
export function getAnalysisContext(): AudioContext | null {
  if (ctx && (ctx.state as string) !== 'closed') return ctx
  ctx = null
  try {
    const C = ctor()
    if (!C) return null
    ctx = new C()
    madeIn = pageEpoch()
    created++
    return ctx
  } catch { return null }
}

/** Whether the page went to the background since the context was made. */
export const analysisContextStale = (): boolean => !!ctx && madeIn !== pageEpoch()

/** How many analysis contexts were made (diagnostics and tests). */
export const analysisContextsCreated = (): number => created

const isRunning = (c: AudioContext) => (c.state as string) === 'running'

/** Tries to start `c`; true when it runs within `ms`. Never throws, never waits longer. */
export async function tryResume(c: AudioContext, ms: number = RESUME_TIMEOUT_MS): Promise<boolean> {
  if (isRunning(c)) return true
  let p: Promise<void> | undefined
  try { p = c.resume() } catch { return false }
  await settlesWithin(p?.catch(() => {}), ms)
  return isRunning(c)
}

/** Closes the current context (if any) and makes a fresh one. */
export function renewAnalysisContext(): AudioContext | null {
  closeAnalysisContext()
  return getAnalysisContext()
}

/**
 * Starts it running for live input (decoding works while suspended). A context left over from before the page was in the
 * background is replaced first; one that does not run within RESUME_TIMEOUT_MS ('interrupted' on iOS) is replaced once.
 * Returns the context to use even when it still is not running (the recorder's watchdog then tries again).
 */
export async function resumeAnalysisContext(timeoutMs: number = RESUME_TIMEOUT_MS): Promise<AudioContext | null> {
  const c = analysisContextStale() ? renewAnalysisContext() : getAnalysisContext()
  if (!c) return null
  if (await tryResume(c, timeoutMs)) return c
  if (ctx !== c) return ctx // someone replaced it meanwhile
  const fresh = renewAnalysisContext()
  if (!fresh) return null
  await tryResume(fresh, timeoutMs)
  return fresh
}

/** Stops the clock between recordings so an idle context does not hold the audio hardware. */
export function suspendAnalysisContext(): void {
  try { if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {}) } catch { /* ignore */ }
}

export function closeAnalysisContext(): void {
  const c = ctx
  ctx = null
  try { void c?.close().catch(() => {}) } catch { /* ignore */ }
}

/** Test hook. */
export function resetAnalysisContextState(): void {
  closeAnalysisContext()
  created = 0
  madeIn = 0
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', closeAnalysisContext)
}
// Hidden: let go of the hardware now; the context is stale from here on (renewed at the next live use).
onPageHide(suspendAnalysisContext)
