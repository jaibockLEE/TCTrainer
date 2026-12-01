// Lesson audio-clip player: one MP3 per named track, played by {start,end} offsets.
// Falls back to the computer voice (speakTextAsync) when a clip is missing or fails.
// Exports: ClipResult, ClipPlayer, getClipPlayer, preloadTracks, warmLesson, clearClipCache.
// Speed: one loaded element per track file, reused by every line of it; the service worker keeps the file after its first
// use and warms it when the lesson opens (lib/mediaCache.ts), so a line's answer audio does not wait for the network.
import { registerStopHook, speakTextAsync, warmWords } from '../audio'
import { preparePlayback } from '../audioSession'
import { warmMedia } from '../prefetch'
import type { AudioTrack, ClipRef, LessonFile } from './types'

export type ClipResult = 'clip' | 'tts' | 'stopped'

export interface ClipPlayer {
  /** Resolves 'clip' when the span played to its end, 'tts' when the computer voice was used, 'stopped' if interrupted. */
  play(ref: ClipRef | undefined, fallbackText: string, opts?: { rate?: number }): Promise<ClipResult>
  /** Plays spans in order (dialogue "play all"); stops early if interrupted. */
  playSequence(items: { ref?: ClipRef; text: string }[], onIndex: (i: number) => void): Promise<void>
  /** Stops this player's playback, if any. */
  stop(): void
  /** Starts loading every track of the lesson. */
  preload(lesson: LessonFile): void
  /** Stops and makes every later call resolve 'stopped' (call on unmount). */
  dispose(): void
}

const POLL_MS = 25
const METADATA_TIMEOUT_MS = 8000
const TTS_RATE = 0.85

// One element per resolved track URL, shared by every player.
const elements = new Map<string, HTMLAudioElement>()

interface Session { owner: object; stop(): void }
let active: Session | null = null

function stopActive() {
  const s = active
  active = null
  s?.stop()
}
registerStopHook(stopActive)

function trackUrl(track: AudioTrack): string {
  return `${import.meta.env.BASE_URL}${track.src}`
}

function elementFor(url: string): HTMLAudioElement {
  let el = elements.get(url)
  if (!el) {
    el = new Audio()
    el.preload = 'auto'
    el.src = url
    elements.set(url, el)
  }
  return el
}

/** Starts loading every track of the lesson (call when the lesson opens). */
export function preloadTracks(lesson: LessonFile) {
  const urls = Object.values(lesson.audio?.tracks ?? {}).map(trackUrl)
  for (const url of urls) elementFor(url)
  // iPhones ignore preload="auto": the service worker fetches and keeps the whole file instead.
  warmMedia(urls)
}

/** Most words fetched in the background when a guided lesson opens. */
export const WARM_LESSON_WORDS = 40

/**
 * When a guided lesson opens: its recordings (preloadTracks) and those of the words it teaches (`wordIds`, the book
 * lesson's words, plus any vocabulary cards), in the background.
 */
export function warmLesson(lesson: LessonFile, wordIds: readonly string[] = []) {
  preloadTracks(lesson)
  const ids = [...wordIds, ...lesson.intro.flatMap((c) => (c.kind === 'vocab' ? c.wordIds : []))]
  void warmWords([...new Set(ids)].slice(0, WARM_LESSON_WORDS))
}

/** Drops the cached audio elements (frees memory; next play reloads). */
export function clearClipCache() {
  stopActive()
  for (const el of elements.values()) { el.pause(); el.removeAttribute('src') }
  elements.clear()
}

function validRef(ref: ClipRef | undefined, track: AudioTrack | undefined): boolean {
  return !!ref && !!track && Number.isFinite(ref.start) && Number.isFinite(ref.end) && ref.start >= 0 && ref.end > ref.start
}

/** Waits for metadata (iOS ignores currentTime writes before it). False on error, timeout or `abort`. */
function whenReady(el: HTMLAudioElement, onAbort: (abort: () => void) => void): Promise<boolean> {
  if (el.readyState >= 1) return Promise.resolve(true)
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer)
      el.removeEventListener('loadedmetadata', onOk)
      el.removeEventListener('error', onErr)
      resolve(ok)
    }
    const onOk = () => done(true)
    const onErr = () => done(false)
    const timer = setTimeout(() => done(false), METADATA_TIMEOUT_MS)
    el.addEventListener('loadedmetadata', onOk)
    el.addEventListener('error', onErr)
    onAbort(onErr)
  })
}

export function getClipPlayer(lesson: LessonFile): ClipPlayer {
  const owner = {}
  let disposed = false

  function speak(text: string, rate: number | undefined): Promise<ClipResult> {
    return new Promise((resolve) => {
      const session: Session = { owner, stop() { resolve('stopped') } }
      active = session
      const end = () => { if (active === session) active = null; resolve('tts') }
      speakTextAsync(text, rate ? TTS_RATE * rate : TTS_RATE).then(end, end)
    })
  }

  async function play(ref: ClipRef | undefined, fallbackText: string, opts?: { rate?: number }): Promise<ClipResult> {
    stopActive()
    if (disposed) return 'stopped'
    preparePlayback()
    const rate = opts?.rate
    const track = ref ? lesson.audio?.tracks[ref.track] : undefined
    if (!ref || !track || !validRef(ref, track)) return speak(fallbackText, rate)

    const url = trackUrl(track)
    const el = elementFor(url)
    // Claim the slot while loading so a newer call can cancel us.
    let cancelled = false
    let abortLoad = () => {}
    const loading: Session = { owner, stop() { cancelled = true; abortLoad() } }
    active = loading

    const fail = () => {
      if (elements.get(url) === el) elements.delete(url) // retry from scratch next time
      el.pause()
      if (active === loading) active = null
      return speak(fallbackText, rate)
    }

    if (!(await whenReady(el, (abort) => { abortLoad = abort }))) return cancelled ? 'stopped' : fail()
    if (cancelled) return 'stopped'

    return new Promise<ClipResult>((resolve) => {
      let timer: ReturnType<typeof setInterval> | undefined
      let settled = false
      const finish = (result: ClipResult | 'failed') => {
        if (settled) return
        settled = true
        clearInterval(timer)
        el.removeEventListener('ended', onEnded)
        el.removeEventListener('pause', onPause)
        el.removeEventListener('error', onError)
        if (active === session) active = null
        el.pause()
        if (result === 'failed') resolve(fail())
        else resolve(result)
      }
      const session: Session = { owner, stop() { finish('stopped') } }
      const onEnded = () => finish('clip')
      const onPause = () => finish('stopped') // paused by something else
      const onError = () => finish('failed')

      el.playbackRate = rate ?? 1
      el.preservesPitch = true
      try { el.currentTime = ref.start } catch { /* seek not ready: play from wherever we are */ }
      el.addEventListener('ended', onEnded)
      el.addEventListener('error', onError)
      active = session
      let started: Promise<void> | undefined
      try { started = el.play() } catch { finish('failed'); return }
      Promise.resolve(started).then(
        () => {
          if (settled) return
          // 'pause' is only meaningful once playback has really started.
          el.addEventListener('pause', onPause)
          timer = setInterval(() => { if (el.currentTime >= ref.end) finish('clip') }, POLL_MS)
        },
        () => finish('failed'),
      )
    })
  }

  return {
    play,
    async playSequence(items, onIndex) {
      for (let i = 0; i < items.length; i++) {
        if (disposed) return
        onIndex(i)
        const result = await play(items[i].ref, items[i].text)
        if (result === 'stopped') return
      }
    },
    stop() { if (active?.owner === owner) stopActive() },
    preload: preloadTracks,
    dispose() {
      disposed = true
      if (active?.owner === owner) stopActive()
    },
  }
}
