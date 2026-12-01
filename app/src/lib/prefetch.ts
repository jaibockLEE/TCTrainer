// Background warm-up of book files the learner is about to hear (design: lib/mediaCache.ts). The page only names the
// files; the service worker (src/sw.ts, message 'WARM') downloads them two at a time at low priority, skips what is
// already on the device and keeps them. Nothing here waits or blocks the screen, and a failure is silent.
import { warmAllowed, WARM_MAX, type ConnectionLike } from './mediaCache'

/** URLs already handed to the service worker in this session (never asked twice). */
const asked = new Set<string>()

/** Asks the service worker to keep these book files (word audio, lesson recordings) ready. */
export function warmMedia(urls: readonly string[]) {
  try {
    if (typeof navigator === 'undefined' || !navigator.onLine) return
    if (!warmAllowed((navigator as Navigator & { connection?: ConnectionLike }).connection)) return
    const sw = navigator.serviceWorker?.controller
    if (!sw) return
    const fresh: string[] = []
    for (const u of urls) {
      const href = new URL(u, location.href).href
      if (asked.has(href)) continue
      asked.add(href)
      fresh.push(href)
    }
    for (let i = 0; i < fresh.length; i += WARM_MAX) sw.postMessage({ type: 'WARM', urls: fresh.slice(i, i + WARM_MAX) })
  } catch { /* best effort */ }
}
