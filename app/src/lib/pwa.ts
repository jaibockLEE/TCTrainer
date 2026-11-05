// Registers the service worker and tracks offline downloads and updates for
// the status banner, and runs the automatic update (see lib/autoUpdate.ts for when it is safe).
import { useSyncExternalStore } from 'react'
import type { SwMessage } from './sw-messages'
import { APPLY_TIMEOUT_MS, loopGuardAllows, parseApplies, withApply } from './autoUpdate'

/** Where the automatic update is: fetching files (real counts), switching versions, reloading. */
export type UpdatePhase = 'downloading' | 'installing' | 'restarting'

export type PwaStatus =
  | { kind: 'idle' }
  /** Saving files for offline use: the first time, or a new version in the background. */
  | { kind: 'downloading'; done: number; total: number; update: boolean }
  | { kind: 'offline-ready' }
  | { kind: 'update-ready' }
  /** Switching to the new version automatically (the modal is up; the page reloads when it has taken over). */
  | { kind: 'applying'; phase: UpdatePhase; done?: number; total?: number }
  /** The automatic switch did not finish in time; the button path still works. */
  | { kind: 'update-failed' }
  | { kind: 'failed'; update: boolean }

let status: PwaStatus = { kind: 'idle' }
const listeners = new Set<() => void>()
let registration: ServiceWorkerRegistration | null = null
let hideTimer: ReturnType<typeof setTimeout> | undefined

function set(next: PwaStatus) {
  status = next
  clearTimeout(hideTimer)
  // The "ready offline" confirmation fades after a few seconds.
  if (next.kind === 'offline-ready') hideTimer = setTimeout(() => set({ kind: 'idle' }), 5000)
  listeners.forEach((l) => l())
}

export function usePwaStatus(): PwaStatus {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => status,
  )
}

/**
 * Test hook (e2e only): window.__TCT_PWA_TEST__ pretends a new version is waiting, so the automatic update can be exercised
 * without a second deploy. Honoured only on localhost / 127.0.0.1 (never on a real host), only read, and all it can do is
 * show the update flow and reload this page: it cannot register, replace or message a real service worker.
 *   { ready: true, readyAfterMs?: number, apply?: 'ok' | 'fail', applyMs?: number, timeoutMs?: number, once?: boolean }
 * apply 'ok' reloads after applyMs; 'fail' does nothing (so the timeout path runs). once: after one simulated apply the
 * pretend update is gone (like a real one); without it the update "comes back" on every load, which the loop test uses.
 */
interface PwaTestHook { downloadMs?: number; ready?: boolean; readyAfterMs?: number; apply?: 'ok' | 'fail'; applyMs?: number; timeoutMs?: number; once?: boolean }
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
function testHook(): PwaTestHook | null {
  try {
    if (typeof window === 'undefined' || !LOCAL_HOSTS.includes(window.location.hostname)) return null
    return (window as unknown as { __TCT_PWA_TEST__?: PwaTestHook }).__TCT_PWA_TEST__ ?? null
  } catch { return null }
}
const SIM_DONE_KEY = 'tct.pwaTest.applied'

const APPLIES_KEY = 'tctrainer.update.applies'
const PENDING_KEY = 'tctrainer.update.pending'

/** Times of recent automatic applies (the loop guard's memory). Storage may be blocked; then it is just empty. */
export function readApplies(): number[] {
  try { return parseApplies(localStorage.getItem(APPLIES_KEY)) } catch { return [] }
}
function rememberApply(now: number) {
  try { localStorage.setItem(APPLIES_KEY, JSON.stringify(withApply(readApplies(), now))) } catch { /* storage blocked */ }
}
export const lastApplied = (): number | null => { const a = readApplies(); return a.length ? Math.max(...a) : null }

let applyTimer: ReturnType<typeof setTimeout> | undefined

/** Switches to the downloaded new version; the page reloads when it takes over. (The button and the automatic path both use this.) */
export function applyUpdate() {
  const hook = testHook()
  if (hook && (hook.ready || hook.downloadMs)) {
    if (hook.apply === 'fail') return
    const total = hook.applyMs ?? 600
    setTimeout(() => { if (status.kind === 'applying') set({ kind: 'applying', phase: 'restarting' }) }, total * 0.6)
    setTimeout(() => {
      try { sessionStorage.setItem(SIM_DONE_KEY, '1') } catch { /* ignore */ }
      location.reload()
    }, total)
    return
  }
  registration?.waiting?.postMessage({ type: 'SKIP_WAITING' })
}

/**
 * The automatic path: remember that we are applying (for the loop guard and the "Updated" note after the reload), show the
 * modal, ask for the switch, and give up with a calm failure after a timeout so nothing can stay stuck behind the modal.
 */
export function applyUpdateAutomatically() {
  if (status.kind !== 'update-ready') return
  const now = Date.now()
  rememberApply(now)
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ from: __BUILD_ID__, at: now })) } catch { /* storage blocked */ }
  set({ kind: 'applying', phase: 'installing' })
  applyUpdate()
  armTimeout()
}

/** Gives up (calm failure message) if the current phase makes no progress for a while, so nothing stays stuck behind the modal. */
function armTimeout() {
  clearTimeout(applyTimer)
  applyTimer = setTimeout(() => {
    if (status.kind !== 'applying') return
    try { localStorage.removeItem(PENDING_KEY) } catch { /* ignore */ }
    set({ kind: 'update-failed' })
  }, testHook()?.timeoutMs ?? APPLY_TIMEOUT_MS)
}

/** True when a new version is waiting to be switched to (or the e2e hook pretends so). */
const hasWaiting = () => !!registration?.waiting || !!testHook()?.ready

/** The modal's download phase ended: switch over. */
function installDownloaded() {
  if (status.kind !== 'applying' || status.phase !== 'downloading') return
  rememberApply(Date.now())
  set({ kind: 'applying', phase: 'installing' })
  applyUpdate()
  armTimeout()
}

/** Check for updates found a version still downloading: show the modal with real progress, then install it. */
function followDownload(worker: ServiceWorker | null) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ from: __BUILD_ID__, at: Date.now() })) } catch { /* storage blocked */ }
  set({ kind: 'applying', phase: 'downloading' })
  armTimeout()
  worker?.addEventListener('statechange', () => {
    if (worker.state === 'installed') installDownloaded()
    else if (worker.state === 'redundant' && status.kind === 'applying') set({ kind: 'update-failed' })
  })
}

/** The learner closed the "couldn't update" message: the button banner is back, and the automatic path retries after the cooldown. */
export function dismissUpdateFailure() {
  if (status.kind === 'update-failed') set(hasWaiting() ? { kind: 'update-ready' } : { kind: 'idle' })
}

export type UpdateCheck = 'latest' | 'ready' | 'downloading' | 'offline' | 'unavailable'

/** "Check for updates" (Settings -> Help and about): looks for a new version now and says what it found. */
export async function checkForUpdates(): Promise<UpdateCheck> {
  const hook = testHook()
  if (status.kind === 'applying') return 'ready'
  if (hook?.downloadMs) { simulateDownload(hook.downloadMs); return 'downloading' }
  if (hook?.ready) { if (status.kind === 'update-ready') { applyUpdateAutomatically(); return 'ready' } return 'latest' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline'
  if (!registration) return 'unavailable'
  try { await registration.update() } catch { return 'offline' }
  if (registration.waiting) {
    // The learner asked: no quiet-moment wait; the same automatic flow with the modal.
    set({ kind: 'update-ready' })
    applyUpdateAutomatically()
    return 'ready'
  }
  if (registration.installing) { followDownload(registration.installing); return 'downloading' }
  return 'latest'
}

/** e2e only: a pretend download with real-looking counts, then the pretend install. */
function simulateDownload(ms: number) {
  const total = 20
  followDownload(null)
  let done = 0
  const tick = setInterval(() => {
    if (status.kind !== 'applying') { clearInterval(tick); return }
    done++
    set({ kind: 'applying', phase: 'downloading', done, total })
    armTimeout()
    if (done >= total) { clearInterval(tick); installDownloaded() }
  }, ms / total)
}

// "Updated" note after an automatic update: a short line for a few seconds, only when the build really changed.
let updatedNote = false
const noteListeners = new Set<() => void>()
function showUpdatedNote() {
  updatedNote = true
  noteListeners.forEach((l) => l())
  setTimeout(() => { updatedNote = false; noteListeners.forEach((l) => l()) }, 7000)
}
export function useUpdatedNote(): boolean {
  return useSyncExternalStore((l) => { noteListeners.add(l); return () => noteListeners.delete(l) }, () => updatedNote)
}
function consumePending(simulated: boolean) {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    if (!raw) return
    localStorage.removeItem(PENDING_KEY)
    const from = (JSON.parse(raw) as { from?: string }).from
    if (simulated || from !== __BUILD_ID__) showUpdatedNote()
  } catch { /* storage blocked or malformed */ }
}

/** Tries a failed download again. */
export function retryDownload() {
  registration?.update().catch(() => {})
}

function onMessage(message: SwMessage) {
  if (message.type === 'progress') {
    if (status.kind === 'applying') {
      if (status.phase === 'downloading') { set({ kind: 'applying', phase: 'downloading', done: message.done, total: message.total }); armTimeout() }
    } else if (message.done < message.total) set({ kind: 'downloading', done: message.done, total: message.total, update: message.update })
  } else if (message.type === 'installed') {
    if (!message.update) set({ kind: 'offline-ready' })
    // An update waits for the automatic apply or the button (see the statechange listener below).
    else setTimeout(() => {
      if (status.kind === 'applying' && status.phase === 'downloading') installDownloaded()
      else if (registration?.waiting && status.kind !== 'applying') set({ kind: 'update-ready' })
    }, 0)
  } else if (message.type === 'failed') {
    if (status.kind === 'applying') set({ kind: 'update-failed' })
    else set({ kind: 'failed', update: message.update })
  }
}

export async function startPwa() {
  const hook = testHook()
  if (hook && (hook.ready || hook.downloadMs)) {
    consumePending(true)
    let done = false
    try { done = !!hook.once && sessionStorage.getItem(SIM_DONE_KEY) === '1' } catch { /* ignore */ }
    if (hook.ready && !done) setTimeout(() => set({ kind: 'update-ready' }), hook.readyAfterMs ?? 0)
    return
  }
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  const sw = navigator.serviceWorker
  sw.addEventListener('message', (e) => onMessage(e.data as SwMessage))

  // A new version taking over reloads the page. The very first install
  // taking control of a page that opened without one needs no reload.
  const hadController = !!sw.controller
  let controlled = hadController
  let reloading = false
  sw.addEventListener('controllerchange', () => {
    if (!controlled) { controlled = true; return }
    if (reloading) return
    reloading = true
    if (status.kind === 'applying') { clearTimeout(applyTimer); set({ kind: 'applying', phase: 'restarting' }) }
    location.reload()
  })

  consumePending(false)
  try {
    registration = await sw.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
  } catch {
    return
  }

  // An update downloaded last time but not applied yet: the app has just
  // opened, so switch to it (unless the loop guard says it already did so
  // lately; then the button banner is the way). Chrome ignores the request
  // while the page is still loading, so wait for the load to finish and ask
  // again if needed.
  if (registration.waiting && hadController) {
    set({ kind: 'update-ready' })
    if (loopGuardAllows({ lastApplied: lastApplied(), recentApplies: readApplies() })) {
      const loaded = document.readyState === 'complete'
        ? Promise.resolve()
        : new Promise((resolve) => window.addEventListener('load', resolve, { once: true }))
      await loaded
      applyUpdateAutomatically()
      for (let attempt = 1; attempt < 5 && registration.waiting && !reloading; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        if (registration.waiting && !reloading) applyUpdate()
      }
      if (reloading) return
    }
  }

  registration.addEventListener('updatefound', () => {
    const worker = registration?.installing
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && sw.controller && status.kind !== 'applying') set({ kind: 'update-ready' })
    })
  })

  // Look for new versions when the app comes back to the foreground, and hourly.
  const check = () => registration?.update().catch(() => {})
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  setInterval(check, 60 * 60 * 1000)
}
