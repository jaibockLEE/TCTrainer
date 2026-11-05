// The "What's new" list in Settings -> Help and about. The entries live in src/data/changelog.json (newest first, plain
// language for learners and teachers); this module validates them and formats the dates.
import raw from '../data/changelog.json'

export interface ChangelogEntry {
  /** YYYY-MM-DD */
  date: string
  title: string
  items: string[]
}

/** How many entries show before "Show older". */
export const CHANGELOG_VISIBLE = 10

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** True for a real calendar date written YYYY-MM-DD. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string') return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
}

/** "2026-11-05" -> "5 November 2026" (fixed English names, same on every device). */
export function formatChangelogDate(iso: string): string {
  if (!isIsoDate(iso)) return iso
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
}

/** Every problem found in a changelog (an empty list means it is valid). Dates must not increase going down the list. */
export function changelogProblems(data: unknown): string[] {
  if (!Array.isArray(data)) return ['the changelog is not a list']
  const problems: string[] = []
  if (data.length === 0) problems.push('the changelog has no entries')
  let previous: string | null = null
  data.forEach((e: unknown, i) => {
    const at = `entry ${i + 1}`
    if (typeof e !== 'object' || e === null) { problems.push(`${at}: not an object`); return }
    const { date, title, items } = e as Record<string, unknown>
    if (!isIsoDate(date)) problems.push(`${at}: date must be a real YYYY-MM-DD date`)
    else {
      if (previous !== null && date > previous) problems.push(`${at}: newer than the entry above it (newest first)`)
      previous = date
    }
    if (typeof title !== 'string' || !title.trim()) problems.push(`${at}: title is empty`)
    if (!Array.isArray(items) || items.length === 0) problems.push(`${at}: needs at least one item`)
    else items.forEach((t, j) => { if (typeof t !== 'string' || !t.trim()) problems.push(`${at}, item ${j + 1}: empty`) })
  })
  return problems
}

/** The valid entries of a loaded value; anything that does not validate is dropped (the list never breaks the page). */
export function loadChangelog(data: unknown = raw): ChangelogEntry[] {
  if (!Array.isArray(data)) return []
  return data.filter((e): e is ChangelogEntry => changelogProblems([e]).length === 0)
}

export const changelog: ChangelogEntry[] = loadChangelog()

/** The newest entry, if any. */
export const latestChangelogEntry = (list: ChangelogEntry[] = changelog): ChangelogEntry | undefined => list[0]
