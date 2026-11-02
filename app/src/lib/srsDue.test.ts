import 'fake-indexeddb/auto'
import { Rating, State } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type StudyCard } from './db'
import { updateSettings } from './settings'
import { dueAll, dueCards, dueCutoff, isDue, newCard, rate, scheduler, weakCards } from './srs'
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
