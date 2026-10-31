import 'fake-indexeddb/auto'
import { createEmptyCard, State } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type MasteryRecord, type StudyCard } from './db'
import {
  MASTERY_CHANGED_EVENT, bookMastery, charLevelAfter, getMastery, lessonMastery, levelHistogram, masteryBadge, needsRefresh,
  recordCharEvidence, recordEvidence, recordSeen, wordLevelAfter, wordScore, wordWeight, type EvidenceTier,
} from './mastery'
import { backfillMastery, levelFromCards } from './masteryBackfill'
import { STUDY_WORDS, findLesson } from './vocab'

Object.assign(globalThis, { window: new EventTarget() })
const events: number[] = []
;(globalThis as unknown as { window: EventTarget }).window.addEventListener(MASTERY_CHANGED_EVENT, () => events.push(1))

const D = (n: number) => `2026-10-${String(n).padStart(2, '0')}`
type R = { level: number; lastGainDay: string; passDays: string[] }
/** Applies a sequence of [day, tier, correct, ctx] steps. */
function run(steps: [number, EvidenceTier, boolean?, object?][], start?: R): R {
  let r: R | undefined = start
  for (const [d, tier, ok = true, ctx = {}] of steps) r = wordLevelAfter(r, tier, ok, { today: D(d), ...ctx })
  return r!
}

describe('word ladder', () => {
  it('first encounter goes 0 -> 2 in one day, never further', () => {
    expect(run([[1, 'seen']]).level).toBe(1)
    expect(run([[1, 'seen'], [1, 'recognition']]).level).toBe(2)
    expect(run([[1, 'recognition']]).level).toBe(2)
    expect(run([[1, 'recall']]).level).toBe(2)
    expect(run([[1, 'seen'], [1, 'recognition'], [1, 'recall']]).level).toBe(2)
  })
  it('gains one level per local day', () => {
    const r = run([[1, 'recognition'], [2, 'recall'], [2, 'recall'], [3, 'recall']])
    expect(r.level).toBe(3)
    expect(r.lastGainDay).toBe(D(2))
  })
  it('wrong answers change nothing and levels never drop', () => {
    const base = run([[1, 'recognition'], [2, 'recall']])
    const after = run([[5, 'recall', false], [5, 'recognition', false], [6, 'seen']], base)
    expect({ level: after.level, lastGainDay: after.lastGainDay, passDays: after.passDays }).toEqual({ level: base.level, lastGainDay: base.lastGainDay, passDays: base.passDays })
  })
  it('writing needs writtenLevelOk to reach Written', () => {
    const l3 = run([[1, 'recognition'], [2, 'recall']])
    expect(run([[3, 'writing']], l3).level).toBe(3)
    expect(run([[3, 'writing', true, { writtenLevelOk: true }]], l3).level).toBe(4)
    expect(run([[3, 'writing', false, { writtenLevelOk: true }]], l3).level).toBe(3)
  })
  it('unwriteable words reach Written on a third distinct-day recall', () => {
    const u = { unwriteable: true }
    const r = run([[1, 'recognition'], [2, 'recall', true, u], [3, 'recall', true, u]])
    expect(r.level).toBe(3)
    expect(run([[4, 'recall', true, u]], r).level).toBe(4)
    expect(run([[3, 'recall', true, u]], r).level).toBe(3) // the same day again is not a new day
    expect(run([[4, 'recall']], r).level).toBe(3) // not flagged unwriteable
  })
  it('Mastered: a later-day recall, or an FSRS interval of 21+ days, after Written', () => {
    const l4 = { level: 4, lastGainDay: D(5), passDays: [D(3), D(5)] }
    expect(run([[5, 'recall']], l4).level).toBe(4) // same day
    expect(run([[6, 'recall']], l4).level).toBe(5)
    expect(run([[6, 'recognition']], l4).level).toBe(4)
    expect(run([[6, 'recognition', true, { fsrsIntervalDays: 20 }]], l4).level).toBe(4)
    expect(run([[6, 'recognition', true, { fsrsIntervalDays: 21 }]], l4).level).toBe(5)
    expect(run([[5, 'review', true, { fsrsIntervalDays: 30 }]], l4).level).toBe(4) // one gain per day
    expect(run([[6, 'recall', false]], l4).level).toBe(4)
    expect(run([[6, 'recall', true, { fsrsIntervalDays: 40 }]], { level: 3, lastGainDay: D(2), passDays: [] }).level).toBe(3) // Mastered needs Written first
  })
  it('a full ladder takes several distinct days', () => {
    const r = run([[1, 'seen'], [1, 'recognition'], [2, 'recall'], [3, 'writing', true, { writtenLevelOk: true }], [4, 'recall']])
    expect(r.level).toBe(5)
  })
  it('caps passDays at 10 distinct days', () => {
    let r: R | undefined
    for (let d = 1; d <= 14; d++) r = wordLevelAfter(r, 'recall', true, { today: D(d) })
    expect(r!.passDays).toHaveLength(10)
    expect(r!.passDays.at(-1)).toBe(D(14))
  })
})

describe('char ladder', () => {
  it('assisted trace -> qualified -> fluent after 2 more qualified days', () => {
    let r = charLevelAfter(undefined, { qualified: false, assisted: true }, D(1))
    expect(r.level).toBe(1)
    r = charLevelAfter(r, { qualified: true, assisted: false }, D(1))
    expect(r.level).toBe(2)
    r = charLevelAfter(r, { qualified: true, assisted: false }, D(1))
    expect(r.level).toBe(2)
    r = charLevelAfter(r, { qualified: true, assisted: false }, D(2))
    expect(r.level).toBe(2)
    r = charLevelAfter(r, { qualified: true, assisted: false }, D(3))
    expect(r.level).toBe(3)
  })
  it('never drops and unqualified writes change nothing', () => {
    const r = charLevelAfter({ level: 3, lastGainDay: D(3), passDays: [D(1), D(2), D(3)] }, { qualified: false, assisted: true }, D(9))
    expect(r.level).toBe(3)
    expect(charLevelAfter(undefined, { qualified: false, assisted: false }, D(1)).level).toBe(0)
  })
})

describe('derived values', () => {
  const lesson = findLesson(1, 1)!
  const study = lesson.words.filter((w) => !w.repeatOf)
  const rec = (id: string, level: number): [string, MasteryRecord] =>
    [`w:${id}`, { key: `w:${id}`, kind: 'word', level, lastGainDay: D(1), passDays: [], updatedAt: 0 }]

  it('word score, lesson and book percentages', () => {
    expect(wordScore(0)).toBe(0)
    expect(wordScore(5)).toBe(1)
    expect(wordScore(3)).toBeCloseTo(0.6)
    expect(lessonMastery(1, 1, new Map())).toBe(0)
    expect(lessonMastery(1, 1, new Map(study.map((w) => rec(w.id, 5))))).toBe(100)
    const half = new Map(study.map((w, i) => rec(w.id, i % 2 ? 5 : 0)))
    expect(lessonMastery(1, 1, half)).toBeCloseTo((100 * Math.floor(study.length / 2)) / study.length)
    const book1 = STUDY_WORDS.filter((w) => w.book === 1)
    expect(bookMastery(1, new Map(book1.map((w) => rec(w.id, 5))))).toBe(100)
    expect(bookMastery(1, new Map([rec(book1[0].id, 5)]))).toBeCloseTo(100 / book1.length)
  })
  it('histogram counts study words', () => {
    const h = levelHistogram(new Map([rec(study[0].id, 4), rec(study[1].id, 5)]), 1)
    expect(h[4]).toBe(1)
    expect(h[5]).toBe(1)
    expect(h.reduce((a, b) => a + b, 0)).toBe(STUDY_WORDS.filter((w) => w.book === 1).length)
  })
  it('badge boundaries', () => {
    expect(masteryBadge(85, [0, 0, 1, 0, 4, 5])).toBe('mastered') // 90% at >= 4
    expect(masteryBadge(84.9, [0, 0, 0, 0, 0, 10])).toBeNull()
    expect(masteryBadge(90, [0, 0, 0, 2, 4, 4])).toBe('mastered') // exactly 80%
    expect(masteryBadge(90, [0, 0, 0, 3, 4, 4])).toBeNull() // 72.7%
    expect(masteryBadge(100, [0, 0, 0, 0, 0, 0])).toBeNull()
  })
  it('word weight', () => {
    expect(wordWeight(5, {})).toBe(1)
    expect(wordWeight(0, {})).toBe(4)
    expect(wordWeight(2, { needsRefresh: true })).toBeCloseTo(1 + 1.8 + 1)
    expect(wordWeight(3, { needsRefresh: true, missed: true })).toBeCloseTo(1 + 1.2 + 2)
  })
  it('needsRefresh uses the lowest retrievability of started cards', () => {
    const t0 = new Date(2026, 9, 1)
    const card = (skill: StudyCard['skill'], over: Partial<StudyCard> = {}): StudyCard =>
      ({ ...createEmptyCard(t0), id: `a:${skill}`, wordId: 'a', skill, introduced: D(1), state: State.Review, stability: 5, last_review: t0, ...over })
    expect(needsRefresh('a', [], t0)).toBe(false)
    expect(needsRefresh('a', [card('pinyin', { state: State.New })], t0)).toBe(false)
    expect(needsRefresh('a', [card('pinyin')], t0)).toBe(false)
    expect(needsRefresh('a', [card('pinyin')], new Date(2026, 9, 20))).toBe(true)
    expect(needsRefresh('a', [card('pinyin', { stability: 500 }), card('recall')], new Date(2026, 9, 20))).toBe(true)
  })
})

describe('backfill from cards', () => {
  const t0 = new Date(2026, 9, 1)
  const c = (wordId: string, skill: StudyCard['skill'], over: Partial<StudyCard> = {}): StudyCard =>
    ({ ...createEmptyCard(t0), id: `${wordId}:${skill}`, wordId, skill, introduced: D(1), ...over })
  it('uses the highest satisfied rule', () => {
    expect(levelFromCards([c('a', 'pinyin')])).toBe(0)
    expect(levelFromCards([c('a', 'pinyin', { state: State.Learning })])).toBe(1)
    expect(levelFromCards([c('a', 'pinyin', { state: State.Review })])).toBe(2)
    expect(levelFromCards([c('a', 'meaning', { state: State.Review })])).toBe(2)
    expect(levelFromCards([c('a', 'recall', { state: State.Review })])).toBe(3)
    expect(levelFromCards([c('a', 'listening', { state: State.Review }), c('a', 'pinyin', { state: State.Review })])).toBe(3)
    expect(levelFromCards([c('a', 'writing', { state: State.Review, tries: 5, guidedLeft: 0 })])).toBe(4)
    expect(levelFromCards([c('a', 'writing', { state: State.Review, tries: 5, guidedLeft: 2 })])).toBe(1)
    expect(levelFromCards([c('a', 'writing', { state: State.Review, tries: 4 })])).toBe(1)
    expect(levelFromCards([c('a', 'pinyin', { state: State.Review, scheduled_days: 21 })])).toBe(5)
    expect(levelFromCards([c('a', 'pinyin', { state: State.Review, scheduled_days: 20 })])).toBe(2)
  })
  it('stamps the migration day and skips unstarted words; same input gives same rows', () => {
    const cards = [c('a', 'recall', { state: State.Review }), c('b', 'pinyin')]
    const rows = backfillMastery(cards, D(9), 5)
    expect(rows).toEqual([{ key: 'w:a', kind: 'word', level: 3, lastGainDay: D(9), passDays: [], updatedAt: 5 }])
    expect(backfillMastery(cards, D(9), 5)).toEqual(rows)
    // nobody gains a second time on the migration day
    expect(wordLevelAfter(rows[0], 'writing', true, { today: D(9), writtenLevelOk: true }).level).toBe(3)
  })
})

describe('recordEvidence (database)', () => {
  const day = (n: number) => new Date(2026, 9, n, 12)
  beforeEach(async () => { await db.mastery.clear(); events.length = 0 })

  it('writes, dedupes per day, maps repeat entries and notifies after commit', async () => {
    expect(await recordEvidence('b1-1-1', 'recognition', false, day(1))).toBeNull()
    expect(await db.mastery.count()).toBe(0)
    const r = await recordEvidence('b1-1-1', 'recognition', true, day(1))
    expect(r).toMatchObject({ key: 'w:b1-1-1', kind: 'word', level: 2, lastGainDay: D(1) })
    expect(events).toHaveLength(1)
    await recordEvidence('b1-1-1', 'recall', true, day(1))
    expect((await db.mastery.get('w:b1-1-1'))!.level).toBe(2)
    await recordEvidence('b1-1-1', 'recall', true, day(2))
    expect((await db.mastery.get('w:b1-1-1'))!.level).toBe(3)
    await recordEvidence('b1-6-8', 'recognition', true, day(1)) // repeat of b1-3-23
    expect(await db.mastery.get('w:b1-3-23')).toBeTruthy()
    expect(await db.mastery.get('w:b1-6-8')).toBeUndefined()
    expect((await recordSeen('b1-1-2', day(1)))!.level).toBe(1)
    expect((await getMastery(['w:b1-1-1', 'w:nope'])).size).toBe(1)
  })
  it('never throws when the database is unusable', async () => {
    db.close()
    expect(await recordEvidence('b1-1-1', 'seen', true)).toBeNull()
    await db.open()
  })
  it('records character evidence with lastWritten', async () => {
    const r = await recordCharEvidence('\u5617', { qualified: true, assisted: false }, day(1))
    expect(r).toMatchObject({ key: 'c:\u5617', kind: 'char', level: 2, lastWritten: +day(1) })
  })
})
