// Keeping book files (word audio, lesson recordings, lesson files, stroke data) on the device after their first use.
// Pure helpers shared by the service worker (src/sw.ts, which owns the cache) and the page (lib/books.ts, lib/prefetch.ts).
//
// Why: without this, a book not saved for offline use was downloaded again on every play. iPhones ask for audio in byte
// ranges, which the browser's own HTTP cache rarely keeps, so each answer's audio could take 2-5 s on a phone network.
//
// The design:
//  - Cache `RUNTIME_MEDIA` (not a `tct-` cache, so app updates keep it). On a miss the service worker downloads the WHOLE
//    file once (no Range header; concurrent requests share the download), stores it with the file's revision from
//    books.json (`REV_HEADER`), then answers the request (206 for a byte range). A revision change refetches the file.
//  - Files of books saved for offline use live in `books-media-v1` (lib/books.ts) and are served from there first; the
//    offline-books numbers in Settings only ever count that cache.
//  - Bounded at `RUNTIME_MAX_BYTES`, least recently used first (`evictions`).
//  - Warming (lib/prefetch.ts): when a lesson opens or a practice session moves on, the page asks the service worker to
//    fetch a few files in the background (`warmAllowed`: never on Save-Data or 2G).

/** The service worker's cache of book files used at least once. Kept across app updates. */
export const RUNTIME_MEDIA = 'media-runtime-v1'
/** In RUNTIME_MEDIA: `{ [url]: { bytes, used } }`, for the size limit and least-recently-used order. */
export const RUNTIME_INDEX = '/__runtime-index__'
/**
 * Upper bound for RUNTIME_MEDIA. Every book's audio together is ~49 MB today (word clips ~21 MB, lesson recordings
 * ~28 MB, 0.1-1 MB each) and a learner works through one or two books at a time (Book 1 is ~5.5 MB with its stroke
 * data), so 40 MB keeps everything in use while staying bounded as books are added. Books saved for offline use do not
 * count (their own cache).
 */
export const RUNTIME_MAX_BYTES = 40 * 1024 * 1024
/** Header on a stored copy: the books.json revision it was downloaded for. */
export const REV_HEADER = 'x-tct-rev'
/** Most files one warm-up request may ask for. */
export const WARM_MAX = 60

/** Word audio (audio/*.mp3), lesson recordings (lessons/audio/*.mp3), lesson files and stroke data (hanzi/*.json). */
export const isBookFile = (url: string) => /\/(audio\/[^/]+\.mp3|hanzi\/[^/]+\.json|lessons\/[^/]+\.json)$/.test(url)

/** The cache key of a URL: origin and path, without query or fragment. Relative URLs resolve against `base`. */
export function mediaKey(url: string, base?: string): string {
  const u = new URL(url, base)
  return u.origin + u.pathname
}

export interface BookFileInfo { rev: string; bytes: number }

/** Revision and size of every file listed in books.json, keyed by absolute URL (`absolute` turns 'audio/x.mp3' into one). */
export function bookRevisions(books: unknown, absolute: (path: string) => string): Map<string, BookFileInfo> {
  const out = new Map<string, BookFileInfo>()
  const list = (books as { books?: { files?: unknown[] }[] } | null)?.books
  if (!Array.isArray(list)) return out
  for (const pack of list) {
    for (const f of Array.isArray(pack?.files) ? pack.files : []) {
      if (Array.isArray(f) && typeof f[0] === 'string' && typeof f[1] === 'string') {
        out.set(absolute(f[0]), { rev: f[1], bytes: typeof f[2] === 'number' ? f[2] : 0 })
      }
    }
  }
  return out
}

/**
 * Files up to this size are worth waiting for on a first request (the whole file, then the answer: a word clip is
 * ~11 KB). A byte range of a bigger file (a lesson recording, 0.1-1 MB) goes to the network at once while the whole
 * file is stored in the background, so the first play is never slower than without the cache.
 */
export const WAIT_MAX_BYTES = 128 * 1024

/** Whether a first request should wait for the whole-file download (true) or go to the network meanwhile (false). */
export function waitForDownload(ranged: boolean, bytes: number | undefined): boolean {
  return !ranged || (bytes !== undefined && bytes > 0 && bytes <= WAIT_MAX_BYTES)
}

/** A byte range resolved against the file size; 'unsatisfiable' answers 416; null means the whole file. */
export type ByteRange = { start: number; end: number } | 'unsatisfiable' | null

/** Parses a `Range: bytes=a-b` header (one range; `bytes=a-` and suffix `bytes=-n` included) for a file of `size` bytes. */
export function parseRange(header: string | null | undefined, size: number): ByteRange {
  const match = /bytes=(\d*)-(\d*)/.exec(header ?? '')
  if (!match || (!match[1] && !match[2])) return null
  let start = match[1] ? Number(match[1]) : size - Number(match[2])
  let end = match[1] && match[2] ? Number(match[2]) : size - 1
  start = Math.max(0, start)
  end = Math.min(end, size - 1)
  return start > end ? 'unsatisfiable' : { start, end }
}

export interface RuntimeEntry {
  bytes: number
  /** Last use (ms since 1970). */
  used: number
}

/**
 * Which entries to delete so the total stays within `max` bytes: least recently used first. The most recently used
 * entry is always kept (the file just played, even if it alone were bigger than the limit).
 */
export function evictions(index: Record<string, RuntimeEntry>, max: number): string[] {
  const entries = Object.entries(index).sort((a, b) => a[1].used - b[1].used)
  let total = entries.reduce((n, [, e]) => n + (e.bytes > 0 ? e.bytes : 0), 0)
  const out: string[] = []
  for (let i = 0; i < entries.length - 1 && total > max; i++) {
    out.push(entries[i][0])
    total -= Math.max(0, entries[i][1].bytes)
  }
  return out
}

/** Network Information API subset (Chrome/Android; iPhones have none, so warming goes ahead there). */
export interface ConnectionLike { saveData?: boolean; effectiveType?: string }

/** Background downloads are fine unless the learner asked to save data or the connection is 2G-slow. */
export function warmAllowed(connection: ConnectionLike | undefined | null): boolean {
  if (!connection) return true
  if (connection.saveData) return false
  return !/(^|-)2g$/.test(connection.effectiveType ?? '')
}

/** A small least-recently-used map: `get` refreshes an entry; going over `limit` drops the oldest (`onEvict` is told). */
export class Lru<K, V> {
  private map = new Map<K, V>()
  readonly limit: number
  private onEvict?: (key: K, value: V) => void
  constructor(limit: number, onEvict?: (key: K, value: V) => void) {
    this.limit = limit
    this.onEvict = onEvict
  }
  get size() { return this.map.size }
  get(key: K): V | undefined {
    const v = this.map.get(key)
    if (v === undefined) return undefined
    this.map.delete(key)
    this.map.set(key, v)
    return v
  }
  has(key: K) { return this.map.has(key) }
  set(key: K, value: V) {
    this.map.delete(key)
    this.map.set(key, value)
    while (this.map.size > this.limit) {
      const [k, v] = this.map.entries().next().value as [K, V]
      this.map.delete(k)
      this.onEvict?.(k, v)
    }
  }
  delete(key: K) { return this.map.delete(key) }
  keys() { return [...this.map.keys()] }
}
