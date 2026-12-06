// "Play it after every attempt that is not right" (owner, 2026-12): after EVERY speaking attempt that is not a pass (each
// card attempt of the "Say it in Chinese" round: close, wrong, Skip, a first miss that goes to the back and a failed
// comeback; each speak-line / Repeat after me / Read aloud / practice Speak / sentence recording that is wrong, close or
// only partly right, "Try again" re-records included), once the attempt is judged, the target is played (the word's clip,
// the line's recording, or the computer voice, through the players the screens already use). A RIGHT attempt plays only
// the right sound (and the Perfect moment): `after(play, { correct: true })` schedules nothing and cancels a pending one.
//
// Sequencing (this module, pure apart from the injected timers):
//  - after a right/wrong sound the target waits SPEAK_AFTER_SFX_MS (lib/lesson/answerAudio.ts), so the two never overlap;
//    without a sound it waits only a short beat (ATTEMPT_BEAT_MS), so the screen settles first;
//  - a newer attempt replaces a pending one (never two at once);
//  - `stop()` cancels a pending one AND silences one that is playing: every screen calls it before the microphone opens
//    (never record over playback) and when the learner moves on;
//  - the "Say the word or sentence after you answer" setting (`speakCorrect`) is the switch: off, nothing is played.
import { useEffect, useRef } from 'react'
import { SPEAK_AFTER_SFX_MS } from '../lesson/answerAudio'
import { getSettings } from '../settings'

/** Without a right/wrong sound the target waits this long after the attempt is judged. */
export const ATTEMPT_BEAT_MS = 250

/** How long to wait before playing the target after an attempt: after the verdict sound when there is one. */
export const attemptAudioDelay = (sfx: boolean): number => (sfx ? SPEAK_AFTER_SFX_MS : ATTEMPT_BEAT_MS)

export interface AttemptAudio {
  /**
   * Plays the target once the attempt's sound (if any) is over. Replaces a pending one. Returns false when the setting is
   * off (nothing scheduled).
   */
  after(play: () => void, opts?: { sfx?: boolean; enabled?: boolean; correct?: boolean; delay?: number }): boolean
  /** Cancels a pending playback and stops one that is playing (before the microphone opens, or on moving on). */
  stop(): void
  /** A playback is scheduled and has not started yet. */
  pending(): boolean
}

export interface Timers {
  set: (fn: () => void, ms: number) => unknown
  clear: (t: unknown) => void
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
}

/** `stopPlayback` silences whatever this screen's player is playing. */
export function createAttemptAudio(stopPlayback: () => void, timers: Timers = realTimers): AttemptAudio {
  let timer: unknown = null
  let started = false
  const cancel = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
  }
  return {
    after(play, { sfx = false, enabled = getSettings().speakCorrect, correct = false, delay } = {}) {
      cancel()
      // A right attempt: the right sound only, the target is not played again.
      if (!enabled || correct) return false
      timer = timers.set(() => {
        timer = null
        started = true
        try { play() } catch { /* audio is best effort */ }
      }, delay ?? attemptAudioDelay(sfx))
      return true
    },
    stop() {
      cancel()
      if (started) {
        started = false
        try { stopPlayback() } catch { /* best effort */ }
      }
    },
    pending: () => timer !== null,
  }
}

/** One AttemptAudio for a screen's lifetime; unmounting stops it. */
export function useAttemptAudio(stopPlayback: () => void): AttemptAudio {
  const stopRef = useRef(stopPlayback)
  useEffect(() => { stopRef.current = stopPlayback })
  const ref = useRef<AttemptAudio | null>(null)
  ref.current ??= createAttemptAudio(() => stopRef.current())
  useEffect(() => {
    const a = ref.current
    return () => a?.stop()
  }, [])
  return ref.current
}
