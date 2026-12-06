// Is the microphone level we measure real? PURE (no DOM), used by the Recorder in lib/voice.ts.
//
// After an app switch on iPhone the analysis AudioContext can come back not running, or running but fed silence by a
// stale source node: the level then reads exactly 0, the voice detector never hears speech, and the recording never
// stops by itself. A real microphone is never exactly silent (there is always some noise), so a long stretch of exact
// zeros (or a context that is not running) on a live track means the measuring is broken, not that the room is quiet.
//
// LevelWatchdog watches each level sample and answers what to rebuild: first the nodes on the same context (cheap), then
// a fresh context. Once it has seen a real signal it only reacts to the context stopping (an interruption mid-recording).
// `verified` says whether the level can be trusted to mean "no speech" (it saw a signal, or every rebuild was tried):
// only then may "the recorder heard nothing but recognition heard words" be blamed on the device (lib/voice.ts Capture).

/** Exact silence (or a stopped context) this long on a live track means the measuring is broken. */
export const LEVEL_STALL_MS = 1500

export type WatchAction = 'none' | 'rebuild-nodes' | 'new-context'

export interface LevelSample {
  rms: number
  /** The analysis context is 'running'. */
  running: boolean
  /** The microphone track is live, enabled and not muted. */
  trackLive: boolean
  elapsedMs: number
}

export class LevelWatchdog {
  private stallSince: number | null = null
  private step = 0
  private exhausted = false
  private signal = false

  update({ rms, running, trackLive, elapsedMs }: LevelSample): WatchAction {
    if (!trackLive) { this.stallSince = null; return 'none' }
    if (running && rms > 0) { this.signal = true; this.stallSince = null; return 'none' }
    // After a real signal, quiet is quiet; only a context that stopped running is still a problem.
    if (this.signal && running) { this.stallSince = null; return 'none' }
    this.stallSince ??= elapsedMs
    if (elapsedMs - this.stallSince < LEVEL_STALL_MS) return 'none'
    this.stallSince = elapsedMs
    if (this.step === 0) { this.step = running ? 1 : 2; return running ? 'rebuild-nodes' : 'new-context' }
    if (this.step === 1) { this.step = 2; return 'new-context' }
    this.exhausted = true
    return 'none'
  }

  /** A real signal was measured. */
  get sawSignal(): boolean { return this.signal }

  /** The level can be trusted: a signal was measured, or the rebuilds were tried and it is still silent. */
  get verified(): boolean { return this.signal || this.exhausted }
}
