// What the speaking screens say about word checking (browser speech recognition), and the
// one-tap way to turn it on. Pure decisions live here so they can be unit-tested; the small
// "permission was refused" store lets a refused recogniser fall back to tones-only without
// breaking the recording.
import { useSyncExternalStore } from 'react'
import { recentlyInterrupted } from './pageLifecycle'
import { getSettings, updateSettings } from './settings'
import { tr } from './i18n'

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
    ? tr('iPhone will ask for speech-recognition permission once, and may play a short sound when it listens. You can turn this off in Settings.',
      'iPhone 會詢問一次語音辨識的權限，聽的時候可能會發出短短的聲音。你可以在設定裡關掉。')
    : tr('Word checking is on. Your browser sends what you say to its online speech service. You can turn this off in Settings.',
      '已開啟檢查字詞。瀏覽器會把你說的話傳給它的線上語音服務。你可以在設定裡關掉。')
}

/** Hint for a refused recogniser. Generic on purpose: the exact menus differ by device and version. */
export function deniedHint(error: string, ios: boolean): string {
  const base = tr('Word checking was not allowed, so only your tones were checked this time. ', '沒有允許檢查字詞，所以這次只檢查了你的聲調。')
  if (error === 'audio-capture') {
    return base + tr('Speech recognition could not use the microphone (another app or the recording may have it). You can try again, or turn word checking off in Settings.',
      '語音辨識無法使用麥克風（可能正被別的 App 或錄音使用）。你可以再試一次，或在設定裡關掉檢查字詞。')
  }
  return base + (ios
    ? tr('If iPhone asks for speech-recognition permission, choose Allow. If it did not ask, check this app\'s microphone and speech-recognition permissions in your iPhone settings. You can also turn word checking off in Settings here.',
      '如果 iPhone 詢問語音辨識的權限，請選「允許」。如果沒有詢問，請到 iPhone 的設定裡檢查這個 App 的麥克風和語音辨識權限。你也可以在這裡的設定關掉檢查字詞。')
    : tr('Check that this site is allowed to use the microphone and speech recognition in your browser\'s site settings. You can also turn word checking off in Settings here.',
      '請到瀏覽器的網站設定，確認這個網站可以使用麥克風和語音辨識。你也可以在這裡的設定關掉檢查字詞。'))
}

export function wordCheckView(i: WordCheckInput): WordCheckView {
  if (!i.supported) return { kind: 'unsupported', text: tr("Words can't be checked in this browser. Your tones are checked from the recording.", '這個瀏覽器不能檢查字詞。會從錄音檢查你的聲調。') }
  if (!i.setting) return { kind: 'off', offer: true, text: tr('Word checking is off. Your tones are checked from the recording.', '檢查字詞已關閉。會從錄音檢查你的聲調。') }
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
  // Around an app switch iOS ends recognition with these errors: not a refusal, so it must not switch word checking off
  // until the app is restarted (owner, 2026-12).
  if (recentlyInterrupted()) return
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
