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
import {
  bookRevisions, evictions, waitForDownload, isBookFile, mediaKey, parseRange, REV_HEADER, RUNTIME_INDEX, RUNTIME_MAX_BYTES, RUNTIME_MEDIA, WARM_MAX,
  type BookFileInfo, type RuntimeEntry,
} from './lib/mediaCache'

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
  // The page asks for a few book files in the background (lib/prefetch.ts).
  if (event.data?.type === 'WARM' && Array.isArray(event.data.urls)) event.waitUntil(warm(event.data.urls))
})

/** Safari asks for audio in byte ranges; answer from the cached file. */
async function partial(request: Request, response: Response): Promise<Response> {
  const body = await response.arrayBuffer()
  const size = body.byteLength
  const range = parseRange(request.headers.get('range'), size)
  if (!range) return new Response(body, response)
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  const { start, end } = range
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

const serve = async (request: Request, response: Response) =>
  request.headers.has('range') ? partial(request, response) : await unredirected(response)

// --- Book files kept after their first use (the design is in lib/mediaCache.ts) ---

/** Revision of every book file, from the books.json this version installed (empty while unknown: nothing is stored then). */
let revisions: Promise<Map<string, BookFileInfo>> | null = null
function bookRevs(): Promise<Map<string, BookFileInfo>> {
  revisions ??= (async () => {
    const r = await (await caches.open(CACHE)).match(absolute('books.json'))
    const map = r ? bookRevisions(await r.json(), absolute) : new Map<string, BookFileInfo>()
    if (!map.size) revisions = null // try again next time
    return map
  })().catch(() => { revisions = null; return new Map<string, BookFileInfo>() })
  return revisions
}

type RuntimeIndex = Record<string, RuntimeEntry>
let runtimeIndex: Promise<RuntimeIndex> | null = null
const loadIndex = () => (runtimeIndex ??= (async () => {
  const stored = await (await caches.open(RUNTIME_MEDIA)).match(RUNTIME_INDEX)
  return ((await stored?.json()) ?? {}) as RuntimeIndex
})().catch((): RuntimeIndex => ({})))
let lastSave = 0
/** One change to the runtime cache at a time (store, evict, save the index). */
let lock: Promise<unknown> = Promise.resolve()
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn)
  lock = run.catch(() => {})
  return run
}

async function saveIndex() {
  const index = await loadIndex()
  lastSave = Date.now()
  await (await caches.open(RUNTIME_MEDIA)).put(RUNTIME_INDEX, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }))
}

/** Marks a stored file as just used; the index is written at most once a minute for this (and always on a store). */
async function touch(key: string) {
  const index = await loadIndex()
  if (index[key]) index[key].used = Date.now()
  if (Date.now() - lastSave > 60_000) await locked(saveIndex)
}

/** Brings the index in line with the cache (files removed by lib/books.ts, a lost index), then keeps within the limit. */
async function trim() {
  const cache = await caches.open(RUNTIME_MEDIA)
  const index = await loadIndex()
  // The index can only over-count (files deleted elsewhere), so it is checked against the cache only when it says "full".
  if (!evictions(index, RUNTIME_MAX_BYTES).length) return saveIndex()
  const present = new Set<string>()
  for (const request of await cache.keys()) {
    const key = request.url
    if (new URL(key).pathname === RUNTIME_INDEX) continue
    present.add(key)
    if (!index[key]) {
      const r = await cache.match(request)
      index[key] = { bytes: Number(r?.headers.get('Content-Length')) || 0, used: 0 }
    }
  }
  for (const key of Object.keys(index)) if (!present.has(key)) delete index[key]
  for (const key of evictions(index, RUNTIME_MAX_BYTES)) {
    await cache.delete(key)
    delete index[key]
  }
  await saveIndex()
}

/** Downloads in progress, by key: requests for the same file share one download. */
const downloads = new Map<string, Promise<boolean>>()

/** Downloads a whole book file (never a byte range) into the runtime cache. True once it is stored. */
function download(key: string, low = false): Promise<boolean> {
  let running = downloads.get(key)
  if (!running) {
    running = (async () => {
      const rev = (await bookRevs()).get(key)?.rev
      if (!rev) return false
      // no-store: this cache keeps the file; writing the browser's HTTP cache too would only lock the entry, so the
      // player's own byte-range request for the same file (sent to the network meanwhile) would wait for this download.
      const init: RequestInit & { priority?: string } = { credentials: 'same-origin', cache: 'no-store' }
      if (low) init.priority = 'low'
      const response = await fetch(key, init)
      // Only a complete, ordinary answer is kept (no 206 part, error page or opaque response).
      if (response.status !== 200 || (response.type !== 'basic' && response.type !== 'default')) return false
      const body = await response.arrayBuffer()
      const headers = new Headers(response.headers)
      headers.set(REV_HEADER, rev)
      headers.set('Content-Length', String(body.byteLength))
      headers.delete('Content-Encoding')
      await locked(async () => {
        await (await caches.open(RUNTIME_MEDIA)).put(key, new Response(body, { status: 200, statusText: 'OK', headers }))
        ;(await loadIndex())[key] = { bytes: body.byteLength, used: Date.now() }
        await trim()
      })
      return true
    })().catch(() => false).finally(() => downloads.delete(key))
    downloads.set(key, running)
  }
  return running
}

/** The stored copy of a book file: `fresh` when it matches this version's revision, else `stale` (still fine offline). */
async function stored(key: string): Promise<{ fresh?: Response; stale?: Response }> {
  const hit = await (await caches.open(RUNTIME_MEDIA)).match(key)
  if (!hit) return {}
  const rev = (await bookRevs()).get(key)?.rev
  return !rev || hit.headers.get(REV_HEADER) === rev ? { fresh: hit } : { stale: hit }
}

/** How long a request waits for a first download before it also goes to the network itself (slow connections). */
const DOWNLOAD_WAIT_MS = 1500

/** A book file: from a saved book, else from the runtime cache, else downloaded once and stored. */
async function bookFile(event: FetchEvent, key: string): Promise<Response> {
  const request = event.request
  // Saving a book for offline use (lib/books.ts) asks for the current file itself and keeps its own copy.
  if (request.cache === 'no-cache' || request.cache === 'reload' || request.cache === 'no-store') return fetch(request)
  const saved = await (await caches.open(MEDIA)).match(key)
  if (saved) return serve(request, saved)
  const { fresh, stale } = await stored(key)
  if (fresh) {
    event.waitUntil(touch(key).catch(() => {}))
    return serve(request, fresh)
  }
  const done = download(key)
  event.waitUntil(done)
  // A byte range of a big file (a lesson recording) goes to the network at once; the whole file is stored meanwhile.
  const wait = waitForDownload(request.headers.has('range'), (await bookRevs()).get(key)?.bytes)
  const ok = wait ? await Promise.race([done, new Promise<'slow'>((r) => setTimeout(() => r('slow'), DOWNLOAD_WAIT_MS))]) : 'slow'
  if (ok === true) {
    const hit = await (await caches.open(RUNTIME_MEDIA)).match(key)
    if (hit) return serve(request, hit)
  }
  if (ok === 'slow') {
    // Still downloading on a slow connection: this request goes to the network as before; the stored copy lands later.
    try { return await fetch(request) } catch { /* the stale copy or the plain network below */ }
  }
  if (stale) return serve(request, stale)
  return fetch(request)
}

/** Background warm-up of a few book files (lib/prefetch.ts), two at a time, skipping what is already here. */
async function warm(urls: unknown[]) {
  const keys = [...new Set(urls.filter((u): u is string => typeof u === 'string').slice(0, WARM_MAX).map((u) => {
    try { return mediaKey(u, self.registration.scope) } catch { return '' }
  }))].filter((k) => k.startsWith(self.location.origin + '/') && isBookFile(k))
  const media = await caches.open(MEDIA)
  let next = 0
  const worker = async () => {
    while (next < keys.length) {
      const key = keys[next++]
      try {
        if (await media.match(key)) continue
        if ((await stored(key)).fresh) continue
        await download(key, true)
      } catch { /* best effort */ }
    }
  }
  await Promise.all([worker(), worker()])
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
      const cached = await cache.match(key)
      if (cached) return await serve(request, cached)
      if (isBookFile(key)) return await bookFile(event, key)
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
