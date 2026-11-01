// ONE long-lived AudioContext for analysis (microphone level meter, decodeAudioData). iPhones allow
// only a handful of AudioContexts per page and keep their hardware audio session open until each is
// closed, so we never create one per recording. Closed when the page goes away.

type Ctor = new () => AudioContext

function ctor(): Ctor | undefined {
  const g = globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }
  return g.AudioContext ?? g.webkitAudioContext
}

let ctx: AudioContext | null = null

/** The shared analysis context, created on first use; null when Web Audio is unavailable. */
export function getAnalysisContext(): AudioContext | null {
  if (ctx && (ctx.state as string) !== 'closed') return ctx
  ctx = null
  try {
    const C = ctor()
    if (!C) return null
    ctx = new C()
    return ctx
  } catch { return null }
}

/** Starts it running (needed for live input; decoding works while suspended). 'interrupted' is iOS after a call or app switch. */
export async function resumeAnalysisContext(): Promise<AudioContext | null> {
  const c = getAnalysisContext()
  if (!c) return null
  try {
    const state = c.state as string
    if (state === 'suspended' || state === 'interrupted') await c.resume()
  } catch { /* the meter just stays flat */ }
  return c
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

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', closeAnalysisContext)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') suspendAnalysisContext() })
}
