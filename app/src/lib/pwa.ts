// Registers the service worker and tracks offline downloads and updates for
// the status banner.
import { useSyncExternalStore } from 'react'
import type { SwMessage } from './sw-messages'

export type PwaStatus =
  | { kind: 'idle' }
  /** Saving files for offline use: the first time, or a new version in the background. */
  | { kind: 'downloading'; done: number; total: number; update: boolean }
  | { kind: 'offline-ready' }
  | { kind: 'update-ready' }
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

/** Switches to the downloaded new version; the page reloads when it takes over. */
export function applyUpdate() {
  registration?.waiting?.postMessage({ type: 'SKIP_WAITING' })
}

/** Tries a failed download again. */
export function retryDownload() {
  registration?.update().catch(() => {})
}

function onMessage(message: SwMessage) {
  if (message.type === 'progress') {
    if (message.done < message.total) set({ kind: 'downloading', done: message.done, total: message.total, update: message.update })
  } else if (message.type === 'installed') {
    if (!message.update) set({ kind: 'offline-ready' })
    // An update waits for the button (see the statechange listener below).
    else setTimeout(() => { if (registration?.waiting) set({ kind: 'update-ready' }) }, 0)
  } else if (message.type === 'failed') {
    set({ kind: 'failed', update: message.update })
  }
}

export async function startPwa() {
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
    location.reload()
  })

  try {
    registration = await sw.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
  } catch {
    return
  }

  // An update downloaded last time but not applied yet: the app has just
  // opened, so switch to it. Chrome ignores the request while the page is
  // still loading, so wait for the load to finish and ask again if needed.
  if (registration.waiting && hadController) {
    const loaded = document.readyState === 'complete'
      ? Promise.resolve()
      : new Promise((resolve) => window.addEventListener('load', resolve, { once: true }))
    await loaded
    for (let attempt = 0; attempt < 5 && registration.waiting && !reloading; attempt++) {
      applyUpdate()
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (reloading) return
  }

  registration.addEventListener('updatefound', () => {
    const worker = registration?.installing
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && sw.controller) set({ kind: 'update-ready' })
    })
  })

  // Look for new versions when the app comes back to the foreground, and hourly.
  const check = () => registration?.update().catch(() => {})
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  setInterval(check, 60 * 60 * 1000)
}
