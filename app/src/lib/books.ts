// Per-book offline downloads: each book's audio and stroke data are saved
// only for the books a student chooses. Files live in a cache the service
// worker serves from (see src/sw.ts); public/books.json lists every book's
// files with a content hash so changed files can be refreshed.
import { useSyncExternalStore } from 'react'
import { tr } from './i18n'
import { REV_HEADER, RUNTIME_MEDIA } from './mediaCache'

const MEDIA = 'books-media-v1'
const MEDIA_INDEX = '/__media-index__'
const SAVED_KEY = 'tctrainer.offlineBooks'

/** [url, revision, bytes] */
type PackFile = [string, string, number]
interface Pack { book: number; words: number; bytes: number; files: PackFile[] }
type Index = Record<string, string | null>

export interface BookStatus {
  book: number
  words: number
  /** Total download size in bytes. */
  bytes: number
  /** Files already on the device and up to date. */
  have: number
  total: number
  /** The student asked to keep this book offline. */
  saved: boolean
  /** Present while downloading: 0–1. */
  progress?: number
  error?: string
}

interface State {
  ready: boolean
  books: BookStatus[]
  /** Bytes of book files stored on this device (shared files counted once). */
  usedBytes: number
}
let state: State = { ready: false, books: [], usedBytes: 0 }
const listeners = new Set<() => void>()
let packs: Pack[] = []
let index: Index = {}
const absolute = (url: string) => new URL(url, location.origin + import.meta.env.BASE_URL).href
const supported = typeof caches !== 'undefined'

function emit(patch?: Partial<Record<number, Partial<BookStatus>>>) {
  const saved = loadSaved()
  const stored = new Map<string, number>()
  for (const p of packs) for (const [url, rev, bytes] of p.files) if (index[absolute(url)] === rev) stored.set(url, bytes)
  state = {
    ready: true,
    usedBytes: [...stored.values()].reduce((n, b) => n + b, 0),
    books: packs.map((p) => {
      const previous = state.books.find((b) => b.book === p.book)
      const have = p.files.filter(([url, rev]) => index[absolute(url)] === rev).length
      return {
        book: p.book, words: p.words, bytes: p.bytes, have, total: p.files.length,
        saved: saved.includes(p.book),
        progress: previous?.progress, error: previous?.error,
        ...patch?.[p.book],
      }
    }),
  }
  listeners.forEach((l) => l())
}

export function useBooks(): State {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => state,
  )
}

function loadSaved(): number[] {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') } catch { return [] }
}
function setSaved(books: number[]) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify([...new Set(books)].sort())) } catch { /* ignore */ }
}

async function readIndex(cache: Cache): Promise<Index> {
  return (await (await cache.match(MEDIA_INDEX))?.json()) ?? {}
}
async function writeIndex(cache: Cache) {
  await cache.put(MEDIA_INDEX, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }))
}

/** A copy without the "redirected" flag, which browsers refuse to serve from a cache. */
async function unredirected(response: Response): Promise<Response> {
  if (!response.redirected) return response
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
}

const running = new Set<number>()

/** Downloads a book's missing or changed files. */
export async function saveBook(book: number) {
  if (!supported || running.has(book)) return
  const pack = packs.find((p) => p.book === book)
  if (!pack) return
  setSaved([...loadSaved(), book])
  running.add(book)
  const cache = await caches.open(MEDIA)
  const runtime = await caches.open(RUNTIME_MEDIA).catch(() => undefined)
  const todo = pack.files.filter(([url, rev]) => index[absolute(url)] !== rev)
  let done = pack.files.length - todo.length
  emit({ [book]: { progress: done / pack.files.length, error: undefined } })
  try {
    let next = 0
    let sinceWrite = 0
    const worker = async () => {
      while (next < todo.length) {
        const [url, rev] = todo[next++]
        const key = absolute(url)
        // Kept from an earlier play (the service worker's copy, src/sw.ts) and still current: moved over, not downloaded.
        const played = await runtime?.match(key)
        if (played && played.headers.get(REV_HEADER) === rev) {
          await cache.put(key, played)
        } else {
          // 'no-cache' also tells the service worker to go to the network and not keep a second copy.
          const response = await fetch(key, { cache: 'no-cache' })
          if (!response.ok) throw new Error(`${response.status} ${url}`)
          await cache.put(key, await unredirected(response))
        }
        await runtime?.delete(key)
        index[absolute(url)] = rev
        done++
        if (++sinceWrite >= 25) { sinceWrite = 0; await writeIndex(cache) }
        emit({ [book]: { progress: done / pack.files.length } })
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    await writeIndex(cache)
    emit({ [book]: { progress: undefined } })
  } catch {
    await writeIndex(cache)
    emit({ [book]: { progress: undefined, error: navigator.onLine ? tr("Couldn't download everything.", '沒辦法全部下載完成。') : tr("You're offline.", '你目前離線。') } })
  } finally {
    running.delete(book)
  }
}

/** Removes a book's files, keeping any that another saved book also uses. */
export async function removeBook(book: number) {
  if (!supported) return
  const saved = loadSaved().filter((b) => b !== book)
  setSaved(saved)
  const keep = new Set(packs.filter((p) => saved.includes(p.book)).flatMap((p) => p.files.map(([url]) => absolute(url))))
  const cache = await caches.open(MEDIA)
  // Also the copies kept after playing them once (src/sw.ts), so removing a book frees all of its space.
  const runtime = await caches.open(RUNTIME_MEDIA).catch(() => undefined)
  const pack = packs.find((p) => p.book === book)
  for (const [url] of pack?.files ?? []) {
    const key = absolute(url)
    await runtime?.delete(key)
    if (keep.has(key)) continue
    await cache.delete(key)
    delete index[key]
  }
  await writeIndex(cache)
  emit({ [book]: { progress: undefined, error: undefined } })
}

/**
 * Loads the book list and what's on the device. Books already complete
 * (for example moved over from an earlier version) count as saved; saved
 * books with changed or missing files are refreshed in the background.
 */
export async function startBooks() {
  if (!supported) { state = { ready: true, books: [], usedBytes: 0 }; listeners.forEach((l) => l()); return }
  try {
    packs = (await (await fetch(absolute('books.json'))).json()).books
    index = await readIndex(await caches.open(MEDIA))
  } catch {
    state = { ready: true, books: [], usedBytes: 0 }
    listeners.forEach((l) => l())
    return
  }
  const complete = packs.filter((p) => p.files.every(([url, rev]) => index[absolute(url)] === rev)).map((p) => p.book)
  setSaved([...loadSaved(), ...complete])
  emit()
  if (!navigator.onLine) return
  for (const b of state.books) {
    if (b.saved && b.have < b.total) await saveBook(b.book)
  }
}

export function formatBytes(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}
