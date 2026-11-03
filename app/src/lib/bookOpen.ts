// Which books of the Home lesson list are expanded (pure; see components/Home.tsx).

/**
 * The books to show expanded when the list first appears. A book the learner has opened or closed before (`saved`)
 * keeps that choice, whatever is ticked. The other books open when they hold at least one ticked lesson. When nothing
 * is open and the first book has no saved choice, the first book opens, so the list is never a wall of closed menus.
 * `lessonKeys` maps a book to the lesson keys ("book-lesson") it contains; `ticked` is the study selection.
 */
export function booksOpenOnLoad(
  books: readonly number[], lessonKeys: (book: number) => readonly string[], ticked: readonly string[],
  saved: Readonly<Record<number, boolean>> = {},
): Set<number> {
  const on = new Set(ticked)
  const open = new Set(books.filter((b) => saved[b] ?? lessonKeys(b).some((k) => on.has(k))))
  if (open.size === 0 && books.length > 0 && saved[books[0]!] === undefined) open.add(books[0]!)
  return open
}

/**
 * Books that gained a tick since `open` was computed (for example a selection that arrived from the account just after
 * the list appeared). Only ever adds: a book the learner can see is never collapsed on them, and a manual or saved
 * choice (`manual`) always wins over the rule.
 */
export function booksToAdd(open: ReadonlySet<number>, manual: Readonly<Record<number, boolean>>, books: readonly number[], lessonKeys: (book: number) => readonly string[], ticked: readonly string[]): number[] {
  const on = new Set(ticked)
  return books.filter((b) => !open.has(b) && manual[b] === undefined && lessonKeys(b).some((k) => on.has(k)))
}

/** Whether a book shows expanded: the learner's own (saved) toggle if there is one, else the rule. */
export const isBookOpen = (book: number, open: ReadonlySet<number>, manual: Readonly<Record<number, boolean>>): boolean => manual[book] ?? open.has(book)

/** localStorage key of the learner's own open/closed choices per book (this device only, never synced). */
export const BOOKS_OPEN_KEY = 'tct.booksOpen'

/** Reads the stored choices: {"1":false,"3":true} -> {1:false,3:true}. Anything malformed is ignored, entry by entry. */
export function parseSavedBooks(raw: string | null | undefined): Record<number, boolean> {
  const out: Record<number, boolean> = {}
  if (!raw) return out
  let v: unknown
  try { v = JSON.parse(raw) } catch { return out }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, val] of Object.entries(v)) {
    const book = Number(k)
    if (Number.isInteger(book) && book > 0 && typeof val === 'boolean') out[book] = val
  }
  return out
}

// In-memory copy, so the choices also hold for the session when storage is unavailable (private mode).
const sessionManual: Record<number, boolean> = {}

/** The learner's choices so far: storage first, then this session's. */
export function sessionToggles(): Record<number, boolean> {
  let stored: Record<number, boolean> = {}
  try { stored = parseSavedBooks(localStorage.getItem(BOOKS_OPEN_KEY)) } catch { /* no storage */ }
  return { ...stored, ...sessionManual }
}

/** Remembers that the learner opened or closed a book, for this session and for later launches. */
export function rememberToggle(book: number, open: boolean): void {
  sessionManual[book] = open
  try { localStorage.setItem(BOOKS_OPEN_KEY, JSON.stringify({ ...sessionToggles(), [book]: open })) } catch { /* storage full or blocked: session only */ }
}
