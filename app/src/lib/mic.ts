// The microphone stream, shared. Asking for it (getUserMedia) is the expensive, prompt-prone step
// on iPhone, so one MediaStream is acquired lazily and REUSED for every recording attempt. It is
// released (all tracks stopped) after a quiet spell, when the page is hidden or closed, when the
// learner leaves a speaking screen, or on a manual reset. Between attempts its tracks are disabled.
import { tr } from './i18n'
import { isIos } from './platform'

export const MIC_IDLE_MS = 45_000
/** Grace after leaving a speaking screen, so the next speaking step reuses the stream instead of asking again. */
export const MIC_LEAVE_MS = 6_000

export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
}

export type MicNoticeKind = 'first' | 'denied'
export interface MicNotice { kind: MicNoticeKind; text: string }

export const FIRST_NOTICE = tr('iPhone asks for the microphone once each time the app opens. Tap Allow, and you will not be asked again until you reopen the app.',
  '每次打開 App，iPhone 都會詢問一次麥克風權限。點「允許」後，在你重新打開 App 之前都不會再問。')
export const DENIED_NOTICE = tr('The microphone is blocked for this app. Allow it in your phone’s Settings (Safari, then Microphone, or the app’s own entry), then reopen the app and try again.',
  '這個 App 的麥克風被封鎖了。請在手機的「設定」中允許（Safari，再選麥克風，或 App 自己的項目），然後重新打開 App 再試一次。')

export class MicAborted extends Error {
  constructor() { super('Microphone request was cancelled'); this.name = 'MicAborted' }
}

let stream: MediaStream | null = null
let pending: Promise<MediaStream> | null = null
let generation = 0
let idleTimer: ReturnType<typeof setTimeout> | undefined
let noteShown = false
let consecutiveFailures = 0
let acquisitions = 0
const noticeListeners = new Set<(n: MicNotice) => void>()

export function onMicNotice(fn: (n: MicNotice) => void): () => void {
  noticeListeners.add(fn)
  return () => { noticeListeners.delete(fn) }
}
const emit = (n: MicNotice) => noticeListeners.forEach((l) => l(n))

const isLive = (s: MediaStream | null): s is MediaStream =>
  !!s && s.getAudioTracks().length > 0 && s.getAudioTracks().every((t) => t.readyState === 'live')

const setEnabled = (s: MediaStream, on: boolean) => { for (const t of s.getAudioTracks()) t.enabled = on }

export type PermissionResult = 'granted' | 'denied' | 'prompt' | 'unknown'

/** The Permissions API where it can answer for the microphone (iPhone Safari may not know: then 'unknown'). */
export async function micPermission(): Promise<PermissionResult> {
  try {
    const p = await navigator.permissions?.query({ name: 'microphone' as PermissionName })
    return p?.state === 'granted' || p?.state === 'denied' || p?.state === 'prompt' ? p.state : 'unknown'
  } catch { return 'unknown' }
}

/** Whether to show the one-per-launch note: only on iPhone, only before the permission is known to be granted. */
export function shouldShowFirstNote(o: { ios: boolean; alreadyShown: boolean; permission: PermissionResult; haveStream: boolean }): boolean {
  return o.ios && !o.alreadyShown && !o.haveStream && o.permission !== 'granted' && o.permission !== 'denied'
}

export const micIsDenied = (e: unknown): boolean => {
  const n = (e as { name?: string } | null)?.name
  return n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError'
}

/** Text to show a learner for a failed microphone request. */
export function micErrorMessage(e: unknown, fallback: string): string {
  return micIsDenied(e) ? DENIED_NOTICE : fallback
}

function dropStream(s: MediaStream | null) {
  if (!s) return
  for (const t of s.getTracks()) { t.onended = null; try { t.stop() } catch { /* ignore */ } }
}

/**
 * The shared microphone stream, enabled and ready. Concurrent callers share one request. Never
 * prompts a second time in a launch while the stream is alive. Throws MicAborted if released
 * while the request was still in flight.
 */
export function acquireMic(): Promise<MediaStream> {
  clearTimeout(idleTimer)
  if (isLive(stream)) { setEnabled(stream, true); return Promise.resolve(stream) }
  if (stream) { dropStream(stream); stream = null }
  if (pending) return pending
  const gen = generation
  const request = (async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('No microphone support')
    const permission = await micPermission()
    if (shouldShowFirstNote({ ios: isIos(), alreadyShown: noteShown, permission, haveStream: false })) {
      noteShown = true
      emit({ kind: 'first', text: FIRST_NOTICE })
    }
    let s: MediaStream
    try {
      acquisitions++
      s = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS)
    } catch (e) {
      consecutiveFailures++
      if (micIsDenied(e)) emit({ kind: 'denied', text: DENIED_NOTICE })
      throw e
    }
    if (gen !== generation) { dropStream(s); throw new MicAborted() }
    consecutiveFailures = 0
    // If the system ends the capture (a call, another app taking the microphone), forget this stream.
    for (const t of s.getAudioTracks()) t.onended = () => { if (stream === s) stream = null }
    stream = s
    return s
  })()
  const tracked = request.finally(() => { if (pending === tracked) pending = null })
  pending = tracked
  return tracked
}

/** Nobody is recording right now: silence the tracks and release the stream after `ms` of quiet. */
export function idleMic(ms: number = MIC_IDLE_MS): void {
  clearTimeout(idleTimer)
  if (stream) setEnabled(stream, false)
  idleTimer = setTimeout(releaseMic, ms)
}

/** Stops every track now (also cancels a request still in flight). */
export function releaseMic(): void {
  clearTimeout(idleTimer)
  idleTimer = undefined
  generation++
  pending = null
  dropStream(stream)
  stream = null
}

/** "Reset microphone": tear everything down so the next attempt starts from scratch. */
export function resetMic(): void {
  releaseMic()
  consecutiveFailures = 0
}

/** Failures of the microphone request in a row (for offering a reset). */
export const micFailures = (): number => consecutiveFailures
export const micStreamAlive = (): boolean => isLive(stream)
/** How many times getUserMedia was called (diagnostics and tests). */
export const micAcquisitions = (): number => acquisitions

/** Test hook. */
export function resetMicState(): void {
  releaseMic()
  noteShown = false
  consecutiveFailures = 0
  acquisitions = 0
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', releaseMic)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') releaseMic() })
}
