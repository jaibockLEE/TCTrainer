// The Audio Session API (`navigator.audioSession`, Safari 16.4+) decides how this page's audio
// shares the phone with other apps. 'ambient' mixes with music/podcasts (and follows the
// silent switch); 'play-and-record' is needed while the microphone is open; 'auto' is the
// browser's own choice. Everywhere it is missing this module does nothing.
import { onPageShow } from './pageLifecycle'
import { getSettings, subscribeSettings } from './settings'

export type AudioSessionType = 'auto' | 'ambient' | 'playback' | 'play-and-record' | 'transient' | 'transient-solo'

interface AudioSessionLike { type: AudioSessionType }

function session(): AudioSessionLike | null {
  try {
    const s = (globalThis as { navigator?: { audioSession?: AudioSessionLike } }).navigator?.audioSession
    return s && typeof s === 'object' ? s : null
  } catch { return null }
}

export const audioSessionSupported = (): boolean => session() !== null

/** What we last asked for (undefined: never set, so the browser's own default is in force). */
let applied: AudioSessionType | undefined
/** How many things are using the microphone right now. */
let recordingDepth = 0

/** Sets the session type if the browser has one. Returns whether it was set. Never throws. */
export function setAudioSession(type: AudioSessionType): boolean {
  const s = session()
  if (!s) return false
  try {
    s.type = type
    applied = type
    return true
  } catch { return false }
}

export const currentAudioSession = (): AudioSessionType | undefined => applied

/** The type for plain playback: mixing with other apps when the learner allows it, otherwise the browser's choice. */
export function playbackType(): AudioSessionType {
  return getSettings().mixAudio ? 'ambient' : 'auto'
}

/**
 * Call just before lesson/word/clip audio, speech or a sound effect. While the microphone is in use
 * the session stays 'play-and-record' (a nested playback never downgrades it); the playback type is
 * restored when recording ends.
 */
export function preparePlayback(): void {
  if (recordingDepth > 0) return
  const want = playbackType()
  if (applied !== want) setAudioSession(want)
}

/**
 * Marks the microphone as in use: switches to 'play-and-record'. Returns an idempotent release that,
 * when the last user is done, switches back to the playback type.
 */
export function beginRecordingSession(): () => void {
  recordingDepth++
  if (recordingDepth === 1) setAudioSession('play-and-record')
  let released = false
  return () => {
    if (released) return
    released = true
    recordingDepth = Math.max(0, recordingDepth - 1)
    if (recordingDepth === 0) setAudioSession(playbackType())
  }
}

/** Test hook. */
export function resetAudioSessionState(): void {
  applied = undefined
  recordingDepth = 0
}

// Re-apply when the learner flips the setting (not while recording).
subscribeSettings(() => { if (recordingDepth === 0 && applied !== undefined) setAudioSession(playbackType()) })
// Back from another app: iOS may have changed the session meanwhile; ask for ours again (the recorder's own lease, if one
// is still open, keeps 'play-and-record').
onPageShow(() => {
  if (applied === undefined) return
  setAudioSession(recordingDepth > 0 ? 'play-and-record' : playbackType())
})
