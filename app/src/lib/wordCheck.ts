// What the speaking screens say about word checking (browser speech recognition), and the
// one-tap way to turn it on. Pure decisions live here so they can be unit-tested; the small
// "permission was refused" store lets a refused recogniser fall back to tones-only without
// breaking the recording.
import { useSyncExternalStore } from 'react'
import { getSettings, updateSettings } from './settings'

/** Recogniser errors that mean "not allowed here": permission, the service, or the microphone. */
export const DENIED_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture'])
/** Of those, the ones after which asking again in the same session cannot work. */
const BLOCKING_ERRORS = new Set(['not-allowed', 'service-not-allowed'])

export type WordCheckView =
  /** The browser has no recogniser. */
  | { kind: 'unsupported'; text: string }
  /** Recognition is on and nothing needs saying. */
  | { kind: 'on'; text: string | null }
  /** Off by setting, but the browser has a recogniser: offer a one-tap switch. */
  | { kind: 'off'; text: string; offer: true }
  /** Recognition was refused: tones only, with a hint and a way to try again. */
  | { kind: 'denied'; text: string; offer: false }

export interface WordCheckInput {
  supported: boolean
  setting: boolean
  /** The recogniser error from this session that said "not allowed", if any. */
  error: string | null
  ios: boolean
  /** The learner just turned it on from the speaking screen. */
  justEnabled: boolean
}

/** The one honest note shown after turning word checking on. */
export function enableNote(ios: boolean): string {
  return ios
    ? 'iPhone will ask for speech-recognition permission once, and may play a short sound when it listens. You can turn this off in Settings.'
    : 'Word checking is on. Your browser sends what you say to its online speech service. You can turn this off in Settings.'
}

/** Hint for a refused recogniser. Generic on purpose: the exact menus differ by device and version. */
export function deniedHint(error: string, ios: boolean): string {
  const base = 'Word checking was not allowed, so only your tones were checked this time. '
  if (error === 'audio-capture') {
    return base + 'Speech recognition could not use the microphone (another app or the recording may have it). You can try again, or turn word checking off in Settings.'
  }
  return base + (ios
    ? 'If iPhone asks for speech-recognition permission, choose Allow. If it did not ask, check this app\'s microphone and speech-recognition permissions in your iPhone settings. You can also turn word checking off in Settings here.'
    : 'Check that this site is allowed to use the microphone and speech recognition in your browser\'s site settings. You can also turn word checking off in Settings here.')
}

export function wordCheckView(i: WordCheckInput): WordCheckView {
  if (!i.supported) return { kind: 'unsupported', text: "Words can't be checked in this browser. Your tones are checked from the recording." }
  if (!i.setting) return { kind: 'off', offer: true, text: 'Word checking is off. Your tones are checked from the recording.' }
  if (i.error && DENIED_ERRORS.has(i.error)) return { kind: 'denied', offer: false, text: deniedHint(i.error, i.ios) }
  return { kind: 'on', text: i.justEnabled ? enableNote(i.ios) : null }
}

/** Whether a recording should ask the recogniser at all: not after it was refused in this session. */
export function shouldRecognize(supported: boolean, setting: boolean, error: string | null): boolean {
  return supported && setting && !(error && BLOCKING_ERRORS.has(error))
}

// ---- refused-recogniser store (this session only) ----

let denied: string | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** The last "not allowed" recogniser error, or null. */
export const speechDenied = (): string | null => denied

/** Records a recogniser error; only "not allowed" kinds are kept. */
export function noteSpeechError(code: string | null) {
  if (!code || !DENIED_ERRORS.has(code) || denied === code) return
  denied = code
  emit()
}

export function clearSpeechDenied() {
  if (denied === null) return
  denied = null
  emit()
}

export function useSpeechDenied(): string | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => denied)
}

/** The one-tap switch: turns the setting on and forgets an earlier refusal so the next attempt really tries. */
export function enableWordCheck() {
  clearSpeechDenied()
  if (!getSettings().voiceWordCheck) updateSettings({ voiceWordCheck: true })
}
