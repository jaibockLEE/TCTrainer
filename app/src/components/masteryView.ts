// Pure view helpers for the mastery display (badge, word pips, Home suggestion, Progress section, run summary).
// No React, no storage. Wording is neutral: informational only, no shaming, no loss framing, no urgency.
import { bookMastery, lessonMastery, masteryBadge, type Badge, type MasteryRecord } from '../lib/mastery'
import { WORDS_BY_ID, findLesson, type Word } from '../lib/vocab'
import { niceScale, yFor, type Box } from './progressModel'
import { isZh, tr } from '../lib/i18n'
import { LEVEL_NAMES_ZH } from '../lib/l10n/study'

type MasteryMap = ReadonlyMap<string, MasteryRecord>

const LEVEL_NAMES_EN = ['New', 'Seen', 'Recognised', 'Recalled', 'Written', 'Mastered'] as const
/** The six level names in the interface language (0 New ... 5 Mastered). */
export const LEVEL_NAMES: readonly string[] = isZh ? LEVEL_NAMES_ZH : LEVEL_NAMES_EN
export const MAX_LEVEL = 5

const clampLevel = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(MAX_LEVEL, Math.round(n))) : 0)

export const levelName = (level: number): string => LEVEL_NAMES[clampLevel(level)]
/** "Level 3 of 5: Recalled" */
export const levelLabel = (level: number): string =>
  tr(`Level ${clampLevel(level)} of ${MAX_LEVEL}: ${levelName(level)}`, `第 ${clampLevel(level)} 級（共 ${MAX_LEVEL} 級）：${levelName(level)}`)

/** Whole percent 0-100 ("62%"). */
export const formatPct = (pct: number): string => `${Math.round(Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0)))}%`
/** "Mastery 62%" */
export const masteryText = (pct: number): string => tr(`Mastery ${formatPct(pct)}`, `熟練度 ${formatPct(pct)}`)
/** Spoken form for aria-valuetext. */
export const masterySpoken = (pct: number, badge: Badge = null): string =>
  tr(`Mastery ${formatPct(pct).replace('%', ' percent')}${badge === 'mastered' ? ', Mastered' : ''}`, `熟練度 ${formatPct(pct)}${badge === 'mastered' ? '，已熟練' : ''}`)

/** The record level of a word (a repeat entry reads its original). */
export function wordLevel(map: MasteryMap, wordId: string): number {
  const id = WORDS_BY_ID.get(wordId)?.repeatOf ?? wordId
  return map.get(`w:${id}`)?.level ?? 0
}

const studyWords = (book: number, lesson: number): Word[] => (findLesson(book, lesson)?.words ?? []).filter((w) => !w.repeatOf)

/** Study words of a lesson per level 0-5. */
export function lessonHistogram(book: number, lesson: number, map: MasteryMap): number[] {
  const h = [0, 0, 0, 0, 0, 0]
  for (const w of studyWords(book, lesson)) h[clampLevel(wordLevel(map, w.id))]++
  return h
}

export interface LessonMasteryView { pct: number; badge: Badge; started: boolean }
export function lessonMasteryView(book: number, lesson: number, map: Map<string, MasteryRecord>): LessonMasteryView {
  const pct = lessonMastery(book, lesson, map)
  const h = lessonHistogram(book, lesson, map)
  return { pct, badge: masteryBadge(pct, h), started: h.some((n, level) => level >= 1 && n > 0) }
}

// ---- Home suggestion ---------------------------------------------------------------------

export interface Suggestion { book: number; lesson: number; pct: number; text: string }

/** "Strengthen Lesson 3 in Book 4 (40% mastered)" */
export const suggestionText = (book: number, lesson: number, pct: number): string =>
  tr(`Strengthen Lesson ${lesson} in Book ${book} (${formatPct(pct)} mastered)`, `加強第 ${book} 冊第 ${lesson} 課（熟練度 ${formatPct(pct)}）`)

/**
 * The started lesson with the lowest mastery that is not the Continue target (and not already Mastered).
 * Ties go to the earlier lesson. Null when nothing qualifies.
 */
export function chooseSuggestion(
  candidates: { book: number; lesson: number }[], map: Map<string, MasteryRecord>, exclude?: { book: number; lesson: number } | null,
): Suggestion | null {
  let best: Suggestion | null = null
  const sorted = [...candidates].sort((a, b) => a.book - b.book || a.lesson - b.lesson)
  for (const c of sorted) {
    if (exclude && exclude.book === c.book && exclude.lesson === c.lesson) continue
    const v = lessonMasteryView(c.book, c.lesson, map)
    if (!v.started || v.badge === 'mastered') continue
    if (!best || v.pct < best.pct) best = { book: c.book, lesson: c.lesson, pct: v.pct, text: suggestionText(c.book, c.lesson, v.pct) }
  }
  return best
}

// ---- Progress: per-book rows and the words-by-level histogram ------------------------------

export interface BookRow { book: number; pct: number; counts: number[]; total: number }

export function bookRows(books: number[], map: Map<string, MasteryRecord>, histogramOf: (book: number) => number[]): BookRow[] {
  return [...books].sort((a, b) => a - b).map((book) => {
    const counts = histogramOf(book)
    return { book, pct: bookMastery(book, map), counts, total: counts.reduce((a, b) => a + b, 0) }
  })
}

/** Spoken summary of a book row: "Book 4: mastery 40 percent; 12 New, 5 Seen, ...". */
export function bookRowSummary(r: BookRow): string {
  return tr(`Book ${r.book}: mastery ${formatPct(r.pct).replace('%', ' percent')} of ${r.total} words. ${countsSummary(r.counts)}`,
    `第 ${r.book} 冊：${r.total} 個單字，熟練度 ${formatPct(r.pct)}。${countsSummary(r.counts)}`)
}

export const countsSummary = (counts: number[]): string =>
  LEVEL_NAMES.map((n, i) => tr(`${counts[i] ?? 0} ${n}`, `${n} ${counts[i] ?? 0} 個`)).join(tr(', ', '，'))

/** Segment widths (percent of the bar) for a stacked 6-segment bar. Empty levels get 0. */
export function segmentWidths(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0)
  return counts.map((n) => (total ? (100 * n) / total : 0))
}

export const HIST_BOX: Box = { width: 320, height: 190, left: 40, right: 8, top: 14, bottom: 34 }

export interface HistBar { level: number; name: string; count: number; x: number; y: number; width: number; height: number; cx: number }
export interface HistModel { box: Box; top: number; ticks: { value: number; y: number; label: string }[]; bars: HistBar[]; summary: string }

/** Six bars on one linear scale from 0 (nice maximum, evenly spaced ticks). A zero level keeps a 2px stub. */
export function histogramModel(counts: number[], box: Box = HIST_BOX): HistModel {
  const c = LEVEL_NAMES.map((_, i) => counts[i] ?? 0)
  const { top, ticks } = niceScale(Math.max(0, ...c), 4)
  const inner = box.width - box.left - box.right
  const slot = inner / c.length
  const barW = Math.min(34, slot * 0.7)
  const base = yFor(0, top, box)
  const bars = c.map((count, level) => {
    const y = yFor(count, top, box)
    const height = count > 0 ? Math.max(2, base - y) : 2
    const cx = box.left + slot * level + slot / 2
    return { level, name: LEVEL_NAMES[level], count, x: cx - barW / 2, y: base - height, width: barW, height, cx }
  })
  const total = c.reduce((a, b) => a + b, 0)
  return {
    box, top, bars,
    ticks: ticks.map((value) => ({ value, y: yFor(value, top, box), label: String(value) })),
    summary: tr(`Words by level, ${total} words in all: ${countsSummary(c)}.`, `各級的單字，共 ${total} 個：${countsSummary(c)}。`),
  }
}

// ---- Run summary: words that moved up ------------------------------------------------------

export interface Move { wordId: string; from: number; to: number }

/** Words whose level rose between the snapshot and now, biggest rise first, then by word order. */
export function wordsMovedUp(before: MasteryMap, after: MasteryMap): Move[] {
  const out: Move[] = []
  for (const [key, rec] of after) {
    if (!key.startsWith('w:')) continue
    const from = before.get(key)?.level ?? 0
    if (rec.level > from) out.push({ wordId: key.slice(2), from, to: rec.level })
  }
  const order = (id: string) => WORDS_BY_ID.get(id)?.order ?? 0
  return out.sort((a, b) => (b.to - b.from) - (a.to - a.from) || b.to - a.to || order(a.wordId) - order(b.wordId) || a.wordId.localeCompare(b.wordId))
}

export interface MovedView { total: number; heading: string; items: { wordId: string; hanzi: string; text: string }[] }

/** "3 words moved up", then up to `limit` lines like "嘗 is now Written". Null when nothing rose. */
export function movedUpView(moves: Move[], limit = 5): MovedView | null {
  if (!moves.length) return null
  const items = moves.slice(0, limit).map((m) => {
    const hanzi = WORDS_BY_ID.get(m.wordId)?.hanzi ?? m.wordId
    return { wordId: m.wordId, hanzi, text: tr(`${hanzi} is now ${levelName(m.to)}`, `${hanzi} 現在是「${levelName(m.to)}」`) }
  })
  const n = moves.length
  return { total: n, heading: tr(`${n} word${n === 1 ? '' : 's'} moved up`, `${n} 個單字升級了`), items }
}
