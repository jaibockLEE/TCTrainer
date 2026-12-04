import 'fake-indexeddb/auto'
import { Rating, State, type Grade } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type StudyCard } from './db'
import { updateSettings } from './settings'
import { dueAll, dueCards, dueCutoff, hasWeakTag, isDue, newCard, rate, scheduler, weakCards, weakEntries } from './srs'
import { WORDS } from './vocab'

Object.assign(globalThis, { window: new EventTarget() })

const words = WORDS.filter((w) => !w.repeatOf).slice(0, 6)
const at = (h: number, day = 1) => new Date(2026, 10, day, h, 0, 0)
const SKILLS = ['recognition'] as const

function reviewCard(i: number, due: Date): StudyCard {
  const w = words[i]
  return { ...newCard(w.id, 'recognition', at(0, 1)), state: State.Review, due, last_review: at(0, 1), stability: 5, difficulty: 5, reps: 3, scheduled_days: 5 }
}

beforeEach(async () => {
  await db.cards.clear()
  updateSettings({ activeLessons: [...new Set(words.map((w) => `${w.book}-${w.lesson}`))] })
})

describe('dueCutoff', () => {
  it('is the next local midnight', () => {
    expect(dueCutoff(at(8))).toEqual(new Date(2026, 10, 2))
    expect(dueCutoff(new Date(2026, 10, 1, 23, 59, 59))).toEqual(new Date(2026, 10, 2))
    expect(dueCutoff(new Date(2026, 10, 30, 12))).toEqual(new Date(2026, 11, 1))
  })
})

describe('the day\'s review pile is fixed', () => {
  beforeEach(async () => {
    await db.cards.bulkPut([
      reviewCard(0, at(9)), reviewCard(1, at(15)), reviewCard(2, at(23)),
      reviewCard(3, at(1, 2)),
    ])
  })

  it('counts the same at 8am and 10pm (cards due later today are in the morning pile)', async () => {
    expect((await dueAll(at(8), Infinity)).length).toBe(3)
    expect((await dueAll(at(22), Infinity)).length).toBe(3)
    expect((await dueAll(at(8), Infinity)).map((c) => c.id)).toEqual((await dueAll(at(22), Infinity)).map((c) => c.id))
  })

  it('tomorrow 1am is not due today but is due tomorrow', async () => {
    expect((await dueCards([...SKILLS], at(23))).some((c) => c.wordId === words[3].id)).toBe(false)
    expect((await dueCards([...SKILLS], at(8, 2))).some((c) => c.wordId === words[3].id)).toBe(true)
  })

  it('after reviewing everything, later the same day nothing new becomes due', async () => {
    const morning = at(8)
    for (const c of await dueAll(morning, Infinity)) {
      const next = scheduler.next(c, morning, Rating.Good).card
      await db.cards.put({ ...c, ...next })
    }
    for (const h of [8, 12, 16, 22, 23]) expect(await dueAll(at(h), Infinity)).toHaveLength(0)
  })

  it('a failed card re-enters via its short relearning step only when that step is due', async () => {
    const [c] = await dueAll(at(8), 1)
    const failed = { ...c, ...scheduler.next(c, at(8), Rating.Again).card }
    await db.cards.put(failed)
    expect(failed.state).toBe(State.Relearning)
    expect(await dueAll(at(8), Infinity)).toHaveLength(2)
    expect(await dueAll(new Date(+at(8) + 11 * 60_000), Infinity)).toHaveLength(3)
  })
})

describe('cards that come back later the same day', () => {
  it('a missed card is in the weak-words queue right away without adding to the due count', async () => {
    await db.cards.bulkPut([reviewCard(0, at(9)), reviewCard(1, at(15))])
    await db.reviews.clear()
    const [c] = await dueAll(at(8), 1)
    await rate(c, Rating.Again, 1000, at(8), false)
    const soon = new Date(+at(8) + 60_000)
    expect((await dueAll(soon, Infinity)).map((x) => x.id)).not.toContain(c.id)
    expect((await weakCards(20, soon)).map((x) => x.id)).toContain(c.id)
  })
})

describe('isDue', () => {
  it('learning steps and new cards stay time-based, review cards day-based', () => {
    const later = at(20)
    expect(isDue({ state: State.Learning, due: later }, at(8))).toBe(false)
    expect(isDue({ state: State.Review, due: later }, at(8))).toBe(true)
    expect(isDue({ state: State.New, due: later }, at(8))).toBe(false)
    expect(isDue({ state: State.Review, due: at(0, 2) }, at(8))).toBe(false)
  })
})

describe('weakCards and weakEntries (lib/weak.ts rule over the review history)', () => {
  const NOW = new Date(2026, 10, 20, 12)
  const day = (d: number, h = 10) => new Date(2026, 10, d, h)
  /** A learned card the learner is likely to remember now (long stability, reviewed yesterday). */
  const known = (i: number, lapses: number): StudyCard => ({ ...reviewCard(i, day(30)), stability: 200, last_review: day(19), lapses })
  const review = (i: number, rating: Grade, at: Date) => ({ cardId: `${words[i].id}:recognition`, rating, stateBefore: State.Review, reviewedAt: at, durationMs: 1000 })
  const id = (i: number) => `${words[i].id}:recognition`

  beforeEach(async () => { await db.reviews.clear() })

  it('a leech answered right on the last 3 days is not weak; a card missed yesterday is, with the tag', async () => {
    await db.cards.bulkPut([known(0, 7), known(1, 3), known(2, 0)])
    await db.reviews.bulkAdd([
      review(0, Rating.Again, day(10)), review(0, Rating.Good, day(17)), review(0, Rating.Hard, day(18)), review(0, Rating.Good, day(19)), review(0, Rating.Good, day(19, 15)),
      review(1, Rating.Good, day(15)), review(1, Rating.Again, day(19)), review(1, Rating.Good, day(19, 11)),
      review(2, Rating.Good, day(19)),
    ])
    const entries = await weakEntries(20, NOW)
    expect(entries.map((e) => [e.card.id, e.reason, e.tagged])).toEqual([[id(1), 'missed', true]])
    expect((await weakCards(20, NOW)).map((c) => c.id)).toEqual([id(1)])
    expect(await hasWeakTag((await db.cards.get(id(0)))!, NOW)).toBe(false)
    expect(await hasWeakTag((await db.cards.get(id(1)))!, NOW)).toBe(true)
  })

  it('a miss older than the history window counts as recovered; a likely-forgotten card is weak without a tag', async () => {
    await db.cards.bulkPut([known(0, 4), { ...known(1, 0), stability: 1, last_review: day(1) }])
    await db.reviews.bulkAdd([review(0, Rating.Again, new Date(+NOW - 100 * 86_400_000))])
    const entries = await weakEntries(20, NOW)
    expect(entries.map((e) => [e.card.id, e.reason, e.tagged])).toEqual([[id(1), 'forgetting', false]])
  })

  it('worst first (likely forgotten and often missed first) and at most `limit`', async () => {
    await db.cards.bulkPut([known(0, 2), { ...known(1, 5), stability: 1, last_review: day(1) }, known(2, 0)])
    await db.reviews.bulkAdd([review(0, Rating.Again, day(19)), review(1, Rating.Again, day(18)), review(2, Rating.Again, day(19))])
    expect((await weakCards(20, NOW)).map((c) => c.id)).toEqual([id(1), id(0), id(2)])
    expect((await weakCards(2, NOW)).map((c) => c.id)).toEqual([id(1), id(0)])
  })

  it('cards outside the ticked lessons are left out', async () => {
    await db.cards.bulkPut([known(0, 3)])
    await db.reviews.bulkAdd([review(0, Rating.Again, day(19))])
    updateSettings({ activeLessons: [] })
    expect(await weakCards(20, NOW)).toEqual([])
  })
})
