// Fetches lesson files on demand. Nothing here runs until a lesson screen asks.
// Exports: LessonIndexEntry, LessonLoadError, loadLessonIndex(), loadLesson(id).
// The service worker answers from cache when the book is saved offline.
import type { LessonFile } from './types'
import { validateLesson } from './validate'

/** One row of public/lessons/index.json (written by scripts/build-lessons.mjs). */
export interface LessonIndexEntry {
  id: string
  book: number
  lesson: number
  title: { zh: string; pinyin: string; en: string }
  bytes: number
  audioBytes: number
  hasAudio: boolean
  /** Estimated number of exercises. */
  steps: number
}

/** Thrown by loadLesson. 'offline': no network and not cached. 'invalid': the file is not a valid lesson. */
export class LessonLoadError extends Error {
  kind: 'offline' | 'missing' | 'invalid'
  errors: string[]
  constructor(kind: 'offline' | 'missing' | 'invalid', message: string, errors: string[] = []) {
    super(message)
    this.name = 'LessonLoadError'
    this.kind = kind
    this.errors = errors
  }
}

const url = (path: string) => `${import.meta.env.BASE_URL}lessons/${path}`

let indexPromise: Promise<LessonIndexEntry[]> | undefined

/** The lessons that have a guided version. Fetched once; an empty list if the fetch fails. */
export function loadLessonIndex(): Promise<LessonIndexEntry[]> {
  indexPromise ??= (async () => {
    try {
      const response = await fetch(url('index.json'))
      if (!response.ok) throw new Error(String(response.status))
      const rows: unknown = await response.json()
      return Array.isArray(rows) ? (rows as LessonIndexEntry[]) : []
    } catch {
      indexPromise = undefined // try again next time (the failure may be a brief outage)
      return []
    }
  })()
  return indexPromise
}

const loaded = new Map<string, LessonFile>()
const sizes = new Map<string, number>()

/** Byte length of a lesson file as the index lists it (LF line ends), or undefined before the lesson was loaded. */
export function lessonBytes(id: string): number | undefined {
  return sizes.get(id)
}

/**
 * Loads and validates one lesson. Resolves null when the lesson does not exist.
 * Throws LessonLoadError ('offline' or 'invalid') otherwise.
 */
export async function loadLesson(id: string): Promise<LessonFile | null> {
  const known = loaded.get(id)
  if (known) return known
  let response: Response
  try {
    response = await fetch(url(`${encodeURIComponent(id)}.json`))
  } catch {
    throw new LessonLoadError('offline', "Couldn't reach the lesson. Check your connection.")
  }
  // Single-page hosts answer unknown paths with index.html and a 200.
  if (response.status === 404 || (response.ok && (response.headers.get('content-type') ?? '').includes('text/html'))) return null
  if (!response.ok) throw new LessonLoadError('offline', `Couldn't load the lesson (${response.status}).`)
  let json: unknown
  let bytes = 0
  try {
    const text = await response.text()
    bytes = new TextEncoder().encode(text.split(/\r?\n/).join('\n')).length
    json = JSON.parse(text)
  } catch { throw new LessonLoadError('invalid', 'The lesson file is not valid JSON.') }
  const result = validateLesson(json)
  if (!result.ok) throw new LessonLoadError('invalid', `The lesson file is invalid: ${result.errors[0]}`, result.errors)
  loaded.set(id, result.lesson)
  sizes.set(id, bytes)
  return result.lesson
}
