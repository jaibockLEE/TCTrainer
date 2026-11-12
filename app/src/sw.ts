/// <reference lib="webworker" />
// TC Trainer's service worker: keeps the whole app (code, audio, stroke data)
// on the device for offline use, reports download progress to the page, and
// installs new versions only when the page says so with a SKIP_WAITING message (sent by the automatic update at a safe moment,
// lib/autoUpdate.ts, or by the older "Update now" button of already-installed pages; keep this protocol as is so older installed pages keep working).
//
// The build fills in self.__WB_MANIFEST with every file and its revision.

import type { SwMessage } from './lib/sw-messages'
import { db } from './lib/db'
import { dailyReminder, weeklySummary, type NotificationText } from './lib/digest'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: { url: string; revision: string | null }[]
}

// The build can list a file twice (icons); keep each URL once.
const MANIFEST = [...new Map(self.__WB_MANIFEST.map((e) => [e.url, e])).values()]
const PREFIX = 'tct-'
const INDEX = '/__tct-index__'
/** Books saved for offline use (audio and stroke data). Shared with src/lib/books.ts. */
const MEDIA = 'books-media-v1'
const MEDIA_INDEX = '/__media-index__'
/** The Camera and Handwriting tools' reader, dictionary and character shapes: cached on first use, kept across app updates (lib/ocr/reader.ts prunes old versions). */
const TOOLS_MEDIA = 'tools-media-v1'
const isToolFile = (path: string) => /\/(ocr|cedict|handwriting)\//.test(path)
const isBookFile = (url: string) => /\/(audio\/[^/]+\.mp3|hanzi\/[^/]+\.json|lessons\/[^/]+\.json)$/.test(url)

/** Short hash of the file list, so each version gets its own cache. */
function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
const CACHE = PREFIX + hash(MANIFEST.map((e) => `${e.url}@${e.revision}`).join('|'))

const absolute = (url: string) => new URL(url, self.registration.scope).href
/** Revision of each file, as stored in a cache's index (hashed file names have none). */
type Index = Record<string, string | null>

/**
 * A copy of a response without the "redirected" flag. Hosts redirect
 * /index.html to /, and Chrome refuses to show a page from a stored
 * redirected response (ERR_FAILED), so never store or serve one as-is.
 */
async function unredirected(response: Response): Promise<Response> {
  if (!response.redirected) return response
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
}

async function post(message: SwMessage) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })
  for (const c of clients) c.postMessage(message)
}

/** Files already downloaded by an earlier version, keyed by URL, if their revision still matches. */
async function reusable(): Promise<Map<string, Cache>> {
  const found = new Map<string, Cache>()
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue
    const cache = await caches.open(name)
    const index: Index | undefined = await (await cache.match(INDEX))?.json()
    if (!index) continue
    for (const e of MANIFEST) {
      const url = absolute(e.url)
      if (url in index && index[url] === e.revision && !found.has(url)) found.set(url, cache)
    }
  }
  return found
}

async function precache(update: boolean) {
  const cache = await caches.open(CACHE)
  const old = await reusable()
  const have = new Set((await cache.keys()).map((r) => r.url))
  const todo = MANIFEST.filter((e) => !have.has(absolute(e.url)))
  const total = MANIFEST.length
  let done = total - todo.length
  let lastSent = -1

  const report = () => {
    // About 100 messages for a full download is plenty for a progress bar.
    if (done === total || done - lastSent >= Math.max(1, Math.floor(total / 100))) {
      lastSent = done
      post({ type: 'progress', done, total, update })
    }
  }
  report()

  // Six downloads at a time.
  let next = 0
  const worker = async () => {
    while (next < todo.length) {
      const entry = todo[next++]
      const url = absolute(entry.url)
      const previous = await old.get(url)?.match(url)
      if (previous) {
        await cache.put(url, await unredirected(previous))
      } else {
        const response = await fetch(url, { cache: 'reload' })
        if (!response.ok) throw new Error(`${response.status} ${entry.url}`)
        await cache.put(url, await unredirected(response))
      }
      done++
      report()
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))

  const index: Index = Object.fromEntries(MANIFEST.map((e) => [absolute(e.url), e.revision]))
  await cache.put(INDEX, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }))
}

/**
 * Earlier versions stored every book's audio and stroke data with the app.
 * Move those files into the book storage so phones keep the books they had.
 */
async function migrateBookFiles() {
  const media = await caches.open(MEDIA)
  const index: Index = (await (await media.match(MEDIA_INDEX))?.json()) ?? {}
  let moved = 0
  for (const name of await caches.keys()) {
    const legacy = name.startsWith('workbox-precache')
    if (!(name.startsWith(PREFIX) && name !== CACHE) && !legacy) continue
    const cache = await caches.open(name)
    const revisions: Index = legacy ? {} : (await (await cache.match(INDEX))?.json()) ?? {}
    for (const request of await cache.keys()) {
      const url = new URL(request.url)
      // The older (Workbox) cache keeps the revision in the URL.
      const revision = url.searchParams.get('__WB_REVISION__')
      url.search = ''
      const key = url.href
      if (!isBookFile(key) || key in index) continue
      const response = await cache.match(request)
      if (!response) continue
      await media.put(key, await unredirected(response))
      index[key] = revision ?? revisions[key] ?? null
      moved++
    }
  }
  if (moved) await media.put(MEDIA_INDEX, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }))
}

self.addEventListener('install', (event) => {
  const update = !!self.registration.active
  event.waitUntil((async () => {
    try {
      await migrateBookFiles()
      await precache(update)
    } catch (error) {
      await post({ type: 'failed', update, error: String(error) })
      throw error
    }
    // Take over straight away on the first install, when replacing the
    // previous kind of service worker (which never shows our update button),
    // or when the current version is broken by a stored redirect and can't
    // show its page at all.
    const others = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE)
    let broken = false
    for (const name of others) {
      if ((await (await caches.open(name)).match(absolute('index.html')))?.redirected) broken = true
    }
    if (!update || !others.length || broken) await self.skipWaiting()
    await post({ type: 'installed', update })
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Remove older versions, including caches from the previous service worker.
    for (const name of await caches.keys()) {
      if (name !== CACHE && (name.startsWith(PREFIX) || name.startsWith('workbox-'))) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  // waitUntil keeps a waiting worker that was woken just for this message
  // alive until the switch has happened.
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting())
})

/** Safari asks for audio in byte ranges; answer from the cached file. */
async function partial(request: Request, response: Response): Promise<Response> {
  const match = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '')
  const body = await response.arrayBuffer()
  const size = body.byteLength
  if (!match || (!match[1] && !match[2])) return new Response(body, response)
  let start = match[1] ? Number(match[1]) : size - Number(match[2])
  let end = match[1] && match[2] ? Number(match[2]) : size - 1
  start = Math.max(0, start)
  end = Math.min(end, size - 1)
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  })
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Live API answers (the Friends board above all) are never served from, or stored in, this cache.
  if (url.pathname.startsWith('/api/')) return

  event.respondWith((async () => {
    try {
      const cache = await caches.open(CACHE)
      // Pages: always the cached app shell, so the app opens offline.
      const key = request.mode === 'navigate' ? absolute('index.html') : url.origin + url.pathname
      const cached = (await cache.match(key)) ?? (isBookFile(key) ? await (await caches.open(MEDIA)).match(key) : undefined)
      if (cached) return request.headers.has('range') ? partial(request, cached) : await unredirected(cached)
      if (isToolFile(url.pathname)) {
        const tools = await caches.open(TOOLS_MEDIA)
        const hit = await tools.match(key)
        if (hit) return hit
        const response = await fetch(request)
        if (response.status === 200) event.waitUntil(tools.put(key, response.clone()).catch(() => {}))
        return response
      }
    } catch {
      // Fall through to the network rather than showing an error page.
    }
    return fetch(request)
  })())
})

// --- Reminder notifications ---
// The server (worker/index.ts) sends a bare "daily" or "weekly" signal; the
// text comes from this device's own records. Every push must show a
// notification (browsers cancel subscriptions that don't), so any error
// falls back to a plain reminder.

async function notificationText(type: string): Promise<NotificationText> {
  const now = new Date()
  try {
    const days = await db.days.toArray()
    if (type === 'weekly') {
      const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14)
      return weeklySummary(await db.reviews.where('reviewedAt').aboveOrEqual(since).toArray(), days, now)
    }
    return dailyReminder(days, now)
  } catch {
    return { title: 'Time for today’s Mandarin', body: 'A few minutes of practice keeps your words fresh.' }
  }
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let type = 'daily'
    try { type = (event.data?.json() as { type?: string } | undefined)?.type ?? 'daily' } catch { /* not JSON */ }
    const { title, body } = await notificationText(type)
    await self.registration.showNotification(title, {
      body,
      icon: absolute('pwa-192.png'),
      badge: absolute('favicon.png'),
      tag: type,
      lang: 'en',
      data: { url: self.registration.scope },
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = windows.find((w) => w.url.startsWith(self.registration.scope))
    if (open) await open.focus()
    else await self.clients.openWindow(self.registration.scope)
  })())
})
