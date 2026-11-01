// Full-sentence practice for the standalone Speaking exercise: which dialogue lines to add to a
// session, and a small per-line history (a convenience, not critical data).
//
// Sentences are NOT scheduled with FSRS. A sentence has no word-sized "card" to rate, and
// sentence-level spaced repetition is a separate project; here the history only steers which
// lines are offered (not practised lately, often missed, containing words being practised).
// Exports: SENTENCE_*, SentenceItem, SentenceHistory, sentenceBudget, loadHistory, recordSentence,
// selectSentences, composeSentences, sentenceSession.
import type { LessonIndexEntry } from './lesson/load'
import type { DialogueLine, LessonFile } from './lesson/types'
import { WORDS_BY_ID } from './vocab'

/** About one sentence per this many words, within [MIN, MAX] per session. */
export const SENTENCE_WORDS_PER = 3
export const SENTENCE_MIN = 2
export const SENTENCE_MAX = 6
/** A line must have this many Chinese characters (inclusive). */
export const SENTENCE_MIN_HANZI = 4
export const SENTENCE_MAX_HANZI = 25
/** Lessons read per session (each is one small file; offline they come from the cache). */
export const SENTENCE_LESSONS_READ = 8
/** History entries kept; the least recently practised are dropped. */
export const HISTORY_CAP = 300
/** A line practised within this long is avoided if anything else is available. */
export const RECENT_MS = 12 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
export const HISTORY_KEY = 'tctrainer.sentences'

/** XP for passing a sentence (once per line per day; the daily quiet cap still applies). */
export const XP_SENTENCE = 3

export interface SentenceItem {
  /** Stable key "lessonId:lineId". */
  key: string
  lessonId: string
  lesson: LessonFile
  line: DialogueLine
  /** Words (canonical ids) the line contains. */
  wordIds: string[]
}

export interface LineHistory {
  /** Last practised, epoch ms. */
  t: number
  /** Passes and attempts. */
  ok: number
  n: number
  /** Local date of the last XP award for this line. */
  d?: string
}
export type SentenceHistory = Record<string, LineHistory>

/** How many sentences a session of `words` word cards gets (0 when the setting is off). */
export function sentenceBudget(words: number, enabled: boolean): number {
  if (!enabled) return 0
  return Math.min(SENTENCE_MAX, Math.max(SENTENCE_MIN, Math.round(words / SENTENCE_WORDS_PER)))
}

// ---- history store ---------------------------------------------------------------------------

type Store = Pick<Storage, 'getItem' | 'setItem'>
function defaultStore(): Store | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

const isEntry = (v: unknown): v is LineHistory => {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return Number.isFinite(e.t) && Number.isFinite(e.ok) && Number.isFinite(e.n) && (e.d === undefined || typeof e.d === 'string')
}

/** Reads the history; anything unreadable or malformed is dropped (an empty history is fine). */
export function loadHistory(store: Store | null = defaultStore()): SentenceHistory {
  try {
    const raw = store?.getItem(HISTORY_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: SentenceHistory = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (isEntry(v)) out[k] = { t: v.t, ok: v.ok, n: v.n, ...(v.d ? { d: v.d } : {}) }
    return out
  } catch { return {} }
}

/** Keeps the HISTORY_CAP most recently practised entries. */
export function capHistory(h: SentenceHistory, cap = HISTORY_CAP): SentenceHistory {
  const keys = Object.keys(h)
  if (keys.length <= cap) return h
  keys.sort((a, b) => h[b].t - h[a].t)
  return Object.fromEntries(keys.slice(0, cap).map((k) => [k, h[k]]))
}

/**
 * Notes one finished attempt. Returns whether XP may be awarded for it (a pass, the first time
 * that line passes today); failures to store are swallowed.
 */
export function recordSentence(key: string, passed: boolean, day: string, now = Date.now(), store: Store | null = defaultStore()): { xp: boolean } {
  const history = loadHistory(store)
  const prev = history[key]
  const xp = passed && prev?.d !== day
  history[key] = { t: now, ok: (prev?.ok ?? 0) + (passed ? 1 : 0), n: (prev?.n ?? 0) + 1, ...(xp ? { d: day } : prev?.d ? { d: prev.d } : {}) }
  try { store?.setItem(HISTORY_KEY, JSON.stringify(capHistory(history))) } catch { /* quota or private mode: history is a convenience */ }
  return { xp }
}

// ---- selection --------------------------------------------------------------------------------

const HAN = /[㐀-鿿]/g
export const hanziCount = (s: string) => (s.match(HAN) ?? []).length
const canonical = (id: string) => WORDS_BY_ID.get(id)?.repeatOf ?? id

/** Lines that can be practised aloud: not marked out, not the narrator, a sensible length. */
export function usableLines(lesson: LessonFile): SentenceItem[] {
  const out: SentenceItem[] = []
  for (const d of lesson.dialogues) {
    for (const line of d.lines) {
      if (line.practice === false) continue
      const sp = d.speakers[line.speaker]
      if (sp && (sp.name.zh === '旁白' || /narrator/i.test(sp.name.en))) continue
      const n = hanziCount(line.hanzi)
      if (n < SENTENCE_MIN_HANZI || n > SENTENCE_MAX_HANZI) continue
      const wordIds = [...new Set((line.segs ?? []).flatMap((s) => (s.wordId ? [canonical(s.wordId)] : [])))]
      out.push({ key: `${lesson.id}:${line.id}`, lessonId: lesson.id, lesson, line, wordIds })
    }
  }
  return out
}

export interface SelectOptions {
  candidates: SentenceItem[]
  count: number
  history?: SentenceHistory
  /** Words being practised in this session (due or new). */
  practising?: ReadonlySet<string>
  /** Words the learner is weak on. */
  weak?: ReadonlySet<string>
  now?: number
  rng?: () => number
}

/** Higher = better to offer now. */
export function scoreSentence(c: SentenceItem, o: Pick<SelectOptions, 'history' | 'practising' | 'weak' | 'now'>): number {
  const now = o.now ?? Date.now()
  let s = 0
  const practising = c.wordIds.filter((w) => o.practising?.has(w)).length
  if (practising > 0) s += 2 + Math.min(practising - 1, 2) * 0.5
  if (c.wordIds.some((w) => o.weak?.has(w))) s += 1.5
  const h = o.history?.[c.key]
  if (!h) s += 2 // never practised
  else {
    const age = Math.max(0, now - h.t)
    s += Math.min(2, age / (7 * DAY_MS) * 2) // decays back to "fresh" over a week
    s += h.n > 0 ? (1 - h.ok / h.n) * 1.5 : 0 // low success rate
    if (age < RECENT_MS) s -= 3
  }
  return s
}

/** Picks `count` distinct lines (by key and by text), best first, with a little randomness for ties. */
export function selectSentences(o: SelectOptions): SentenceItem[] {
  const rng = o.rng ?? Math.random
  if (o.count <= 0) return []
  const scored = o.candidates.map((c) => ({ c, s: scoreSentence(c, o) + rng() * 0.5 }))
  scored.sort((a, b) => b.s - a.s || (a.c.key < b.c.key ? -1 : 1))
  const seenKey = new Set<string>()
  const seenText = new Set<string>()
  const out: SentenceItem[] = []
  for (const { c } of scored) {
    if (out.length >= o.count) break
    if (seenKey.has(c.key) || seenText.has(c.line.hanzi)) continue
    seenKey.add(c.key); seenText.add(c.line.hanzi)
    out.push(c)
  }
  return out
}

// ---- composition ------------------------------------------------------------------------------

export interface ComposeOptions {
  enabled: boolean
  /** Word cards in the session. */
  words: number
  /** Ticked lessons, "book-lesson". */
  activeLessons: string[]
  practising?: ReadonlySet<string>
  weak?: ReadonlySet<string>
  /** Lines to leave out (already offered in this run). */
  exclude?: ReadonlySet<string>
  history?: SentenceHistory
  now?: number
  rng?: () => number
  loadIndex: () => Promise<Pick<LessonIndexEntry, 'id'>[]>
  loadLesson: (id: string) => Promise<LessonFile | null>
}

/** The sentences for a session. Never throws: offline, missing or broken lessons just give fewer (or none). */
export async function composeSentences(o: ComposeOptions): Promise<SentenceItem[]> {
  const count = sentenceBudget(o.words, o.enabled)
  if (count === 0 || o.activeLessons.length === 0) return []
  try {
    const rng = o.rng ?? Math.random
    const index = new Set((await o.loadIndex()).map((e) => e.id))
    const ids = o.activeLessons.filter((id) => index.has(id))
    if (!ids.length) return []
    // Lessons that hold words being practised first, then the rest in a random order.
    const holds = (id: string) => {
      const [b, l] = id.split('-').map(Number)
      for (const w of o.practising ?? []) { const x = WORDS_BY_ID.get(w); if (x && x.book === b && x.lesson === l) return 1 }
      return 0
    }
    const order = ids.map((id) => ({ id, k: holds(id) * 2 + rng() })).sort((a, b) => b.k - a.k).slice(0, SENTENCE_LESSONS_READ)
    const lessons = await Promise.all(order.map(({ id }) => o.loadLesson(id).catch(() => null)))
    const candidates = lessons.flatMap((l) => (l ? usableLines(l) : [])).filter((c) => !o.exclude?.has(c.key))
    return selectSentences({ candidates, count, history: o.history, practising: o.practising, weak: o.weak, now: o.now, rng })
  } catch { return [] }
}
