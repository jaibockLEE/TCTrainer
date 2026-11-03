// Which books of the Home lesson list are expanded (pure; see components/Home.tsx).

/**
 * The books to show expanded when the list first appears: those holding at least one ticked lesson. When nothing is
 * ticked anywhere the first book opens, so the list is never a wall of closed menus.
 * `lessonKeys` maps a book to the lesson keys ("book-lesson") it contains; `ticked` is the study selection.
 */
export function booksOpenOnLoad(books: readonly number[], lessonKeys: (book: number) => readonly string[], ticked: readonly string[]): Set<number> {
  const on = new Set(ticked)
  const open = new Set(books.filter((b) => lessonKeys(b).some((k) => on.has(k))))
  if (open.size === 0 && books.length > 0) open.add(books[0]!)
  return open
}

/**
 * Books that gained a tick since `open` was computed (for example a selection that arrived from the account just after
 * the list appeared). Only ever adds: a book the learner can see is never collapsed on them, and a manual choice
 * (`manual`) always wins over the rule.
 */
export function booksToAdd(open: ReadonlySet<number>, manual: Readonly<Record<number, boolean>>, books: readonly number[], lessonKeys: (book: number) => readonly string[], ticked: readonly string[]): number[] {
  const on = new Set(ticked)
  return books.filter((b) => !open.has(b) && manual[b] === undefined && lessonKeys(b).some((k) => on.has(k)))
}

/** Whether a book shows expanded: the learner's own toggle this session if there is one, else the rule. */
export const isBookOpen = (book: number, open: ReadonlySet<number>, manual: Readonly<Record<number, boolean>>): boolean => manual[book] ?? open.has(book)

// The learner's own toggles live until the app is closed (not in storage), so leaving the Study tab and coming back keeps them.
const sessionManual: Record<number, boolean> = {}
export const sessionToggles = (): Record<number, boolean> => ({ ...sessionManual })
export function rememberToggle(book: number, open: boolean): void { sessionManual[book] = open }
