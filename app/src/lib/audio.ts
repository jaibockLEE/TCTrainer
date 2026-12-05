// Plays a word's audio: a pre-generated recording when one exists
// (public/audio/<wordId>.mp3, listed in public/audio/manifest.json),
// otherwise the device's built-in Chinese voice.
//
// Speed: the service worker keeps every clip after its first play (lib/mediaCache.ts), and this page keeps the last
// CLIP_ELEMENTS clip elements loaded, so a word heard again (its answer after the question, a replay) starts at once.
// `preloadWord` loads the current question's word before the verdict asks for it; `warmWords` fetches the next few.
import { preparePlayback } from './audioSession'
import { Lru } from './mediaCache'
import { warmMedia } from './prefetch'
import { getSettings } from './settings'
import { speakableText, WORDS_BY_ID, type Word } from './vocab'

/** Loaded word-clip elements kept for replays (each ~10 KB of audio). */
export const CLIP_ELEMENTS = 30

let recorded: Set<string> | null = null
const manifestReady = fetch(`${import.meta.env.BASE_URL}audio/manifest.json`)
  .then((r) => (r.ok ? r.json() : []))
  .then((ids: string[]) => { recorded = new Set(ids) })
  // Unknown (not "none"): playWord then still tries the file instead of giving up on every recording for the session.
  .catch(() => { recorded = null })

let current: HTMLAudioElement | null = null

/** Recently used clip elements by URL (least recently used dropped and unloaded). */
const clips = new Lru<string, HTMLAudioElement>(CLIP_ELEMENTS, (_url, el) => {
  if (el === current) return
  try { el.removeAttribute('src'); el.load() } catch { /* ignore */ }
})

function clipElement(url: string): HTMLAudioElement {
  let el = clips.get(url)
  if (!el) {
    el = new Audio()
    el.preload = 'auto'
    el.src = url
    clips.set(url, el)
  }
  return el
}

const clipUrl = (id: string) => `${import.meta.env.BASE_URL}audio/${id}.mp3`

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

/** A word's audio (its recording or the computer voice) is playing now (the "Say it in Chinese" round does not listen meanwhile). */
export function wordPlaying(): boolean {
  if (current && !current.paused && !current.ended) return true
  return typeof window !== 'undefined' && 'speechSynthesis' in window && (speechSynthesis.speaking || speechSynthesis.pending)
}

export function hasRecording(wordId: string): boolean {
  return recorded?.has(wordId) ?? false
}

/** URL of a word's recorded audio, if it has one. */
export async function recordingUrl(word: Word): Promise<string | null> {
  await manifestReady
  const id = word.repeatOf ?? word.id
  return hasRecording(id) ? clipUrl(id) : null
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
    // The element kept from an earlier play or preload (already loaded: starts at once), from the beginning.
    const a = clipElement(url)
    current = a
    try { a.currentTime = 0 } catch { /* not loaded yet: it starts at 0 anyway */ }
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      a.removeEventListener('error', onError)
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('ended', onEnded)
      // A clip that failed is loaded afresh next time.
      if (!ok && clips.get(url) === a) clips.delete(url)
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
    const ok = await playClip(clipUrl(id))
    if (token !== playToken || ok) return
  }
  speakText(speakableText(w))
}

/**
 * Gets a word's recording ready to play without delay (the question on screen: its answer is said after the verdict).
 * Loads its element (kept with the recent ones) and asks the service worker to keep the file. Never throws.
 */
export async function preloadWord(word: Word | string | undefined) {
  try {
    const w = typeof word === 'string' ? WORDS_BY_ID.get(word) : word
    if (!w || typeof Audio === 'undefined') return
    const id = w.repeatOf ?? w.id
    await manifestReady
    if (!hasRecording(id)) return
    const url = clipUrl(id)
    if (clips.get(url) === undefined) clipElement(url)
    warmMedia([url])
  } catch { /* best effort */ }
}

/** Fetches the recordings of words coming up soon in the background (no elements, no playback). Never throws. */
export async function warmWords(wordIds: readonly string[]) {
  try {
    await manifestReady
    const ids = [...new Set(wordIds.map((x) => WORDS_BY_ID.get(x)?.repeatOf ?? x))].filter(hasRecording)
    warmMedia(ids.map(clipUrl))
  } catch { /* best effort */ }
}

// Some browsers load voices asynchronously.
if ('speechSynthesis' in window) speechSynthesis.getVoices()
