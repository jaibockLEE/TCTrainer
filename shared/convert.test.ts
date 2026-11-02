import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  cardFromWire, cardToWire, dayFromWire, dayToWire, EXPORT_BACKUP_FORMAT, groupCards, groupDays, groupLessons, groupMastery,
  groupReviews, groupRowsIntoPages, lessonFromWire, lessonToWire, masteryFromWire, masteryToWire, pagesToBackup, reviewFromRow,
  reviewToRow, type CardRow, type DayRow, type LessonRow, type MasteryRow, type ReviewEntryRow,
} from './convert'
import { genCards, genDays, genLessons, genMastery, genReviews, seeded } from './merge/gen'
import { mergeCards } from './merge'
import { pageIdForCard, pageIdForMastery, pageNumber, pageIdForReviews } from './pages'
import { MAX_REVIEW_ROWS, validatePage } from './validate'

const NOW = Date.UTC(2026, 10, 1, 12)
const D1 = new Date(Date.UTC(2026, 9, 15, 8, 30, 15, 123))

const card = (wordId: string, skill = 'recall', extra: object = {}): CardRow => ({
  id: `${wordId}:${skill}`, wordId, skill, introduced: '2026-10-05', due: D1, stability: 3.5, difficulty: 5.25, elapsed_days: 2,
  scheduled_days: 4, learning_steps: 0, reps: 3, lapses: 1, state: 2, last_review: new Date(D1.getTime() - 864e5), tries: 2, ...extra,
})
const day = (date: string, extra: object = {}): DayRow => ({ date, answers: { a: 3 }, finished: ['x'], xp: 12, xpBy: { review: 7, lesson: 5 }, ...extra })
const lesson = (lessonId: string, extra: object = {}): LessonRow => ({
  lessonId, completedAt: D1, runs: 2, bestAccuracy: 0.9, lastAccuracy: 0.8, xpTotal: 40, runsToday: { date: '2026-10-15', n: 1 }, missed: { w1: 2 }, ...extra,
})
const mastery = (key: string, extra: object = {}): MasteryRow => ({
  key, kind: key[0] === 'w' ? 'word' : 'char', level: 2, lastGainDay: '2026-10-14', passDays: ['2026-10-13', '2026-10-14'], updatedAt: 1_760_000_000_000, ...extra,
})
const writing = { guided: 3, reliable: 1, attempts: [{ m: 2, d: '2026-10-14', mode: 'guided' }], blind: 1, blindOk: 1, blindDays: ['2026-10-14'], requiredReliable: 3, strokes: 9 }

describe('row converters round trip', () => {
  it('cards keep Dates, absent last_review and unknown fields', () => {
    const c = card('w1', 'recall', { future: { deep: [1, 2] }, deviceId: 'dev-1' })
    const wire = cardToWire(c)
    expect(wire.due).toBe(D1.getTime())
    expect(typeof wire.last_review).toBe('number')
    expect(JSON.parse(JSON.stringify(wire))).toEqual(wire)
    expect(cardFromWire(wire)).toEqual(c)
    const never = card('w2', 'meaning', { last_review: undefined })
    expect('last_review' in cardToWire(never)).toBe(false)
    expect(cardFromWire(cardToWire(never))).toEqual(never)
    expect(cardToWire({ ...never, last_review: null }).last_review).toBeUndefined()
  })

  it('does not mutate or alias its input', () => {
    const d = day('2026-10-15')
    const w = dayToWire(d)
    w.answers.a = 99
    w.finished.push('y')
    expect(d.answers.a).toBe(3)
    expect(d.finished).toEqual(['x'])
  })

  it('reviews convert to tuples and back (without the local id)', () => {
    const e: ReviewEntryRow = { id: 17, cardId: 'w1:recall', rating: 3, stateBefore: 2, reviewedAt: D1, durationMs: 1234 }
    const row = reviewToRow(e)
    expect(row).toEqual(['w1:recall', 3, 2, D1.getTime(), 1234])
    const { id: _id, ...rest } = e
    expect(reviewFromRow(row)).toEqual(rest)
    expect(reviewToRow({ ...e, durationMs: 9e9 })[4]).toBe(3_600_000)
    expect(reviewToRow({ ...e, durationMs: -5 })[4]).toBe(0)
    expect(reviewToRow({ ...e, durationMs: 10.6 })[4]).toBe(11)
  })

  it('days, lessons and mastery round trip with extras and the writing profile', () => {
    const d = day('2026-10-15', { rule: 2, complete: true, xpBackfill: true, lessonMs: 5, lessonRuns: 1, newer: { x: 1 } })
    expect(dayFromWire(dayToWire(d))).toEqual(d)
    const l = lesson('L1', { newer: 'field' })
    expect(lessonToWire(l).completedAt).toBe(D1.getTime())
    expect(lessonFromWire(lessonToWire(l))).toEqual(l)
    const noToday = lesson('L2', { runsToday: undefined })
    expect(lessonFromWire(lessonToWire(noToday))).toEqual(noToday)
    const m = mastery('c:你', { writing, lastWritten: D1.getTime(), lastXpDay: '2026-10-14', other: [1] })
    expect(masteryFromWire(masteryToWire(m))).toEqual(m)
    expect(masteryToWire(m).writing).toEqual(writing)
  })

  it('works on generated wire pages (wire -> rows -> wire)', () => {
    for (let s = 1; s <= 20; s++) {
      const r = seeded(s)
      for (const c of Object.values(genCards(r).cards)) expect(cardToWire(cardFromWire(c))).toEqual(c)
      for (const l of Object.values(genLessons(r).lessons)) expect(lessonToWire(lessonFromWire(l))).toEqual(l)
      for (const x of Object.values(genDays(r).days)) expect(dayToWire(dayFromWire(x))).toEqual(x)
      for (const x of Object.values(genMastery(r).rows)) expect(masteryToWire(masteryFromWire(x))).toEqual(x)
    }
  })
})

describe('grouping', () => {
  it('groups cards by the page of their word and validates', () => {
    const rows = ['alpha', 'beta', 'gamma', 'delta', 'eps'].flatMap((w) => [card(w, 'recall'), card(w, 'meaning')])
    const pages = groupCards(rows)
    expect(pages.reduce((n, p) => n + Object.keys(p.data.cards).length, 0)).toBe(rows.length)
    for (const p of pages) {
      expect(pageNumber('cards', p.pageId)).toBeGreaterThanOrEqual(0)
      for (const c of Object.values(p.data.cards)) expect(pageIdForCard(c.wordId)).toBe(p.pageId)
      expect(validatePage('cards', p.data, { now: NOW, pageId: p.pageId }).ok).toBe(true)
    }
    expect(pages.map((p) => p.pageId)).toEqual([...pages.map((p) => p.pageId)].sort())
  })

  it('groups mastery, days (by month) and lessons (one page)', () => {
    const ms = groupMastery([mastery('w:a'), mastery('w:b'), mastery('c:你', { writing })])
    for (const p of ms) {
      expect(validatePage('mastery', p.data, { now: NOW, pageId: p.pageId }).ok).toBe(true)
      for (const k of Object.keys(p.data.rows)) expect(pageIdForMastery(k)).toBe(p.pageId)
    }
    const ds = groupDays([day('2026-10-15'), day('2026-10-16'), day('2026-09-30'), day('garbage')])
    expect(ds.map((p) => p.pageId)).toEqual(['2026-09', '2026-10'])
    expect(Object.keys(ds[1]!.data.days)).toEqual(['2026-10-15', '2026-10-16'])
    for (const p of ds) expect(validatePage('days', p.data, { now: NOW, pageId: p.pageId }).ok).toBe(true)
    expect(groupLessons([])).toEqual([])
    const ls = groupLessons([lesson('L1'), lesson('L2')])
    expect(ls).toHaveLength(1)
    expect(ls[0]!.pageId).toBe('all')
    expect(validatePage('lessons', ls[0]!.data, { now: NOW, pageId: 'all' }).ok).toBe(true)
  })

  it('chunks reviews by 500 per device with a counter', () => {
    const rows: ReviewEntryRow[] = Array.from({ length: MAX_REVIEW_ROWS * 2 + 7 }, (_, i) => ({
      cardId: `w${i % 9}:recall`, rating: 3, stateBefore: 2, reviewedAt: new Date(D1.getTime() - (i + 1) * 1000), durationMs: 1500,
    }))
    const pages = groupReviews(rows, 'dev-1', 4)
    expect(pages.map((p) => p.data.rows.length)).toEqual([500, 500, 7])
    expect(pages.map((p) => p.data.n)).toEqual([4, 5, 6])
    expect(pages.map((p) => p.pageId)).toEqual([4, 5, 6].map((n) => pageIdForReviews('dev-1', n)))
    // ascending time across chunks
    const times = pages.flatMap((p) => p.data.rows.map((r) => r[3]))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    for (const p of pages) expect(validatePage('reviews', p.data, { now: NOW, pageId: p.pageId }).ok).toBe(true)
    expect(groupReviews([], 'dev-1')).toEqual([])
  })

  it('groupRowsIntoPages dispatches by kind', () => {
    expect(groupRowsIntoPages('cards', [card('w1')])).toEqual(groupCards([card('w1')]))
    expect(groupRowsIntoPages('lessons', [lesson('L')])[0]!.pageId).toBe('all')
    const r: ReviewEntryRow = { cardId: 'w1:recall', rating: 1, stateBefore: 0, reviewedAt: D1, durationMs: 1 }
    expect(groupRowsIntoPages('reviews', [r], { deviceId: 'd', firstChunk: 2 })[0]!.pageId).toBe('d:2')
  })
})

describe('pagesToBackup', () => {
  const NOW_D = new Date(Date.UTC(2026, 10, 1, 9))
  const rows = {
    cards: [card('w1', 'recall'), card('w1', 'meaning', { last_review: undefined }), card('w2', 'writing', { guidedLeft: 1, extra: true })],
    reviews: [
      { cardId: 'w1:recall', rating: 3, stateBefore: 2, reviewedAt: D1, durationMs: 900 },
      { cardId: 'w2:writing', rating: 1, stateBefore: 0, reviewedAt: new Date(D1.getTime() - 5000), durationMs: 20 },
    ] as ReviewEntryRow[],
    days: [day('2026-10-14'), day('2026-10-15')],
    lessons: [lesson('L1'), lesson('L2')],
    mastery: [mastery('w:w1'), mastery('c:你', { writing })],
  }
  const pages = () => [
    ...groupCards(rows.cards), ...groupMastery(rows.mastery), ...groupDays(rows.days), ...groupLessons(rows.lessons),
    ...groupReviews(rows.reviews, 'dev-1'),
  ]

  /** Mirrors the row handling of app/src/lib/backup.ts parseBackup (which needs Dexie): dates restored from ISO strings. */
  const toDate = (v: unknown) => (v === null || v === undefined ? null : Number.isNaN(+new Date(v as string)) ? null : new Date(v as string))

  it('writes a format-5 file with the same format number as the app', () => {
    const b = pagesToBackup(pages(), NOW_D)
    expect(b.app).toBe('tc-trainer')
    expect(b.format).toBe(5)
    expect(b.exportedAt).toBe(NOW_D.toISOString())
    expect(b.settings).toEqual({})
    expect('voice' in b).toBe(false)
    const src = readFileSync(new URL('../app/src/lib/backup.ts', import.meta.url), 'utf8')
    expect(+/export const BACKUP_FORMAT = (\d+)/.exec(src)![1]!).toBe(EXPORT_BACKUP_FORMAT)
  })

  it('survives JSON and parses back to the original Dexie rows', () => {
    const b = JSON.parse(JSON.stringify(pagesToBackup(pages(), NOW_D))) as ReturnType<typeof pagesToBackup>
    const cards = b.cards.map((c) => ({ ...c, due: toDate(c.due), last_review: toDate(c.last_review) ?? undefined }))
    expect(cards).toEqual([...rows.cards].sort((a, b) => (a.id < b.id ? -1 : 1)))
    for (const c of b.cards) expect(typeof c.id === 'string' && typeof c.wordId === 'string' && typeof c.skill === 'string' && toDate(c.due)).toBeTruthy()
    const reviews = b.reviews.map((r) => ({ ...r, reviewedAt: toDate(r.reviewedAt) }))
    expect(reviews).toEqual([...rows.reviews].sort((a, b) => +a.reviewedAt - +b.reviewedAt))
    expect(b.days).toEqual(rows.days)
    expect(b.lessons.map((l) => ({ ...l, completedAt: toDate(l.completedAt) }))).toEqual(rows.lessons)
    expect(b.mastery).toEqual([...rows.mastery].sort((a, c) => (a.key < c.key ? -1 : 1)))
    // parseBackup's mastery check
    for (const m of b.mastery) {
      expect(/^[wc]:./.test(m.key as string)).toBe(true)
      expect(m.kind).toBe((m.key as string)[0] === 'w' ? 'word' : 'char')
      expect(Number.isInteger(m.level)).toBe(true)
      expect(typeof m.lastGainDay).toBe('string')
    }
  })

  it('merges several pages per kind, drops duplicate reviews and skips damaged rows', () => {
    const r = seeded(7)
    const a = genCards(r), b = genCards(r)
    const rv = genReviews(r)
    const out = pagesToBackup([
      { kind: 'cards', data: a }, { kind: 'cards', data: b },
      { kind: 'reviews', data: rv }, { kind: 'reviews', data: { ...rv, n: rv.n + 1 } },
      { kind: 'cards', data: { schema: 1, cards: { bad: { id: 'bad', due: 'nope' } } } },
      { kind: 'unknown', data: {} }, { kind: 'days', data: null },
    ], NOW_D)
    expect(out.cards.length).toBe(Object.keys(mergeCards(a, b).cards).length)
    expect(out.reviews.length).toBeLessThanOrEqual(rv.rows.length)
    expect(new Set(out.reviews.map((x) => `${x.cardId}|${x.reviewedAt}`)).size).toBe(out.reviews.length)
    expect(pagesToBackup([], NOW_D)).toMatchObject({ cards: [], reviews: [], days: [], lessons: [], mastery: [] })
  })
})
