// Plays a word's audio: a pre-generated recording when one exists
// (public/audio/<wordId>.mp3, listed in public/audio/manifest.json),
// otherwise the device's built-in Chinese voice.
import { preparePlayback } from './audioSession'
import { getSettings } from './settings'
import { speakableText, WORDS_BY_ID, type Word } from './vocab'

let recorded: Set<string> | null = null
const manifestReady = fetch(`${import.meta.env.BASE_URL}audio/manifest.json`)
  .then((r) => (r.ok ? r.json() : []))
  .then((ids: string[]) => { recorded = new Set(ids) })
  // Unknown (not "none"): playWord then still tries the file instead of giving up on every recording for the session.
  .catch(() => { recorded = null })

let current: HTMLAudioElement | null = null

export function chineseVoices(): SpeechSynthesisVoice[] {
  if (!('speechSynthesis' in window)) return []
  const rank = (v: SpeechSynthesisVoice) => {
    const lang = v.lang.replace('_', '-').toLowerCase()
    if (lang === 'zh-tw' || lang.includes('hant')) return 0
    if (lang === 'zh-hk') return 2
    return 1
  }
  return speechSynthesis
    .getVoices()
    .filter((v) => /^(zh|cmn)/i.test(v.lang))
    .sort((a, b) => rank(a) - rank(b))
}

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = chineseVoices()
  const chosen = getSettings().voiceURI
  return voices.find((v) => v.voiceURI === chosen) ?? voices[0]
}

const stopHooks = new Set<() => void>()

/** Registers extra playback (e.g. lesson clips) that `stopAudio` should silence too. Returns an unregister function. */
export function registerStopHook(fn: () => void): () => void {
  stopHooks.add(fn)
  return () => { stopHooks.delete(fn) }
}

function runStopHooks() {
  for (const fn of stopHooks) fn()
}

/** Stops any word audio that's playing (e.g. before recording, so the microphone doesn't hear it). */
export function stopAudio() {
  runStopHooks()
  current?.pause()
  if ('speechSynthesis' in window) speechSynthesis.cancel()
}

export function hasRecording(wordId: string): boolean {
  return recorded?.has(wordId) ?? false
}

/** URL of a word's recorded audio, if it has one. */
export async function recordingUrl(word: Word): Promise<string | null> {
  await manifestReady
  const id = word.repeatOf ?? word.id
  return hasRecording(id) ? `${import.meta.env.BASE_URL}audio/${id}.mp3` : null
}

export function speakText(text: string) {
  if (!('speechSynthesis' in window)) return
  preparePlayback()
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  const voice = pickVoice()
  if (voice) u.voice = voice
  u.lang = voice?.lang ?? 'zh-TW'
  u.rate = 0.85
  speechSynthesis.speak(u)
}

/**
 * Like `speakText`, but resolves when the utterance ends (or errors, or is cancelled).
 * `rate` is the speech rate (default 0.85). Resolves at once when speech is unavailable.
 */
export function speakTextAsync(text: string, rate = 0.85): Promise<void> {
  if (!('speechSynthesis' in window) || !text) return Promise.resolve()
  return new Promise<void>((resolve) => {
    preparePlayback()
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    const voice = pickVoice()
    if (voice) u.voice = voice
    u.lang = voice?.lang ?? 'zh-TW'
    u.rate = rate
    u.onend = () => resolve()
    u.onerror = () => resolve()
    speechSynthesis.speak(u)
  })
}

/** Plays one clip; false when it could not start, errored, or never advanced (so the caller can use the device voice). */
function playClip(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const a = new Audio(url)
    current = a
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      a.removeEventListener('error', onError)
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('ended', onEnded)
      resolve(ok)
    }
    const onError = () => finish(false)
    const onEnded = () => finish(a.duration > 0.2)
    const onTime = () => { if (a.currentTime > 0) finish(true) }
    // A clip that "plays" but never moves (zero-length, truncated or stale cached copy) is silent.
    const timer = setTimeout(() => { if (a.currentTime === 0) { a.pause(); finish(false) } else finish(true) }, 3000)
    a.addEventListener('error', onError)
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('ended', onEnded)
    a.play().catch(() => finish(false))
  })
}

/** Increments per call, so a call that has been replaced by a newer one (autoplay then a tap) stays quiet. */
let playToken = 0

export async function playWord(word: Word | string) {
  const w = typeof word === 'string' ? WORDS_BY_ID.get(word)! : word
  const id = w.repeatOf ?? w.id
  const token = ++playToken
  preparePlayback()
  await manifestReady
  if (token !== playToken) return
  runStopHooks()
  current?.pause()
  if ('speechSynthesis' in window) speechSynthesis.cancel()
  // When the manifest could not be loaded, try the file anyway; the device voice is the fallback either way.
  if (recorded === null || hasRecording(id)) {
    const ok = await playClip(`${import.meta.env.BASE_URL}audio/${id}.mp3`)
    if (token !== playToken || ok) return
  }
  speakText(speakableText(w))
}

// Some browsers load voices asynchronously.
if ('speechSynthesis' in window) speechSynthesis.getVoices()
