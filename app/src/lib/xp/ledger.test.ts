// XP persistence against fake-indexeddb: ledger sums, rate() awards, caps, once-per-day, events.
import 'fake-indexeddb/auto'
import { Rating, State } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, today, type StudyCard } from '../db'
import { recordLessonAnswer } from '../progress'
import { newCard, rate } from '../srs'
import { DAILY_QUIET_CAP } from './award'
import { XP_CHANGED_EVENT, getLifetimeXp, recordXp, todayXp } from './ledger'

const now = new Date(2026, 9, 6, 12)
const events: number[] = []
Object.assign(globalThis, { window: new EventTarget() })
;(globalThis as unknown as { window: EventTarget }).window.addEventListener(XP_CHANGED_EVENT, () => events.push(1))

const dueCard = (id: string, over: Partial<StudyCard> = {}): StudyCard =>
  ({ ...newCard(id, 'pinyin', new Date(2026, 8, 1)), state: State.Review, due: new Date(2026, 9, 5), scheduled_days: 2, ...over })

beforeEach(async () => {
  await Promise.all([db.cards.clear(), db.reviews.clear(), db.days.clear(), db.lessons.clear()])
  events.length = 0
})

describe('ledger', () => {
  it('lifetime XP sums days.xp, not lessons.xpTotal', async () => {
    expect(await getLifetimeXp()).toBe(0)
    await db.days.bulkPut([{ date: '2026-10-01', answers: {}, finished: [], xp: 30 }, { date: '2026-10-02', answers: {}, finished: [] }, { date: '2026-10-03', answers: {}, finished: [], xp: 12 }])
    await db.lessons.put({ lessonId: '1-1', completedAt: now, runs: 1, bestAccuracy: 1, lastAccuracy: 1, xpTotal: 999, missed: {} })
    expect(await getLifetimeXp()).toBe(42)
  })

  it('recordXp writes xp and xpBy and notifies after the commit', async () => {
    expect(await recordXp('learn', 5, now)).toBe(5)
    expect(await recordXp('goal', 10, now)).toBe(10)
    expect(await todayXp(now)).toBe(15)
    expect((await db.days.get(today(now)))?.xpBy).toEqual({ learn: 5, goal: 10 })
    expect(events).toHaveLength(2)
  })

  it('recordLessonAnswer adds lesson XP, caps above the quiet cap, and accepts corrections', async () => {
    await recordLessonAnswer('lesson', 1, 10, now)
    expect((await db.days.get(today(now)))).toMatchObject({ xp: 10, xpBy: { lesson: 10 }, answers: { lesson: 1 } })
    await recordLessonAnswer('lesson', 0, -4, now)
    expect(await todayXp(now)).toBe(6)
    await db.days.put({ date: today(now), answers: {}, finished: [], xp: DAILY_QUIET_CAP })
    await recordLessonAnswer('lesson', 1, 20, now)
    expect(await todayXp(now)).toBe(DAILY_QUIET_CAP + 5)
  })

  it('rate() pays due reviews by grade in the same transaction, once per card per day', async () => {
    const a = dueCard('a')
    await db.cards.put(a)
    await rate(a, Rating.Good, 500, now)
    expect(await todayXp(now)).toBe(3)
    expect((await db.days.get(today(now)))?.xpBy).toEqual({ review: 3 })
    expect(events.length).toBe(1)
    await rate(a, Rating.Good, 500, now) // same card, same day
    expect(await todayXp(now)).toBe(3)
    await rate(dueCard('b', { scheduled_days: 30 }), Rating.Easy, 500, now)
    expect(await todayXp(now)).toBe(8)
    await rate(dueCard('c'), Rating.Hard, 500, now)
    await rate(dueCard('d'), Rating.Again, 500, now)
    expect(await todayXp(now)).toBe(9)
    expect((await db.days.get(today(now)))?.answers.pinyin).toBe(5)
  })

  it('records per-lesson XP going forward: guided answers, reviews of a word of that lesson, new words', async () => {
    await recordLessonAnswer('lesson', 1, 10, now, '2-3')
    await recordLessonAnswer('lesson', 0, 20, now, '2-3') // completion bonus
    await recordLessonAnswer('lesson', 0, -5, now, '2-3') // repeat-taper correction
    await rate(dueCard('b1-3-23'), Rating.Good, 500, now) // review XP -> the word's lesson
    await recordXp('learn', 5, now, '4-2')
    await recordXp('goal', 10, now, '2-3')
    const day = (await db.days.get(today(now)))!
    expect(day.xpByLesson).toEqual({ '2-3': 25, '1-3': 3, '4-2': 5 })
    expect(day.xp).toBe(25 + 3 + 5 + 10)
  })

  it('XP without a lesson (sentence speaking) only counts for the day', async () => {
    await recordLessonAnswer('speaking', 1, 15, now)
    const day = (await db.days.get(today(now)))!
    expect(day.xp).toBe(15)
    expect(day.xpByLesson).toBeUndefined()
  })

  it('rate() pays a small practice amount for not-due and New cards, nothing when award is false or on Again', async () => {
    await rate(dueCard('e', { due: new Date(2026, 9, 9) }), Rating.Good, 500, now)
    expect(await todayXp(now)).toBe(2)
    await rate(newCard('f', 'pinyin', now), Rating.Hard, 500, now)
    expect(await todayXp(now)).toBe(3)
    await rate(dueCard('g'), Rating.Good, 500, now, false)
    await rate(dueCard('i', { due: new Date(2026, 9, 9) }), Rating.Again, 500, now)
    expect(await todayXp(now)).toBe(3)
    expect(await db.reviews.count()).toBe(4)
  })

  it('practice pays once per card per day, is attributed to the lesson, and respects the quiet cap', async () => {
    const e = dueCard('b1-3-23', { due: new Date(2026, 9, 9) })
    await rate(e, Rating.Good, 500, now)
    await rate(e, Rating.Easy, 500, now)
    expect(await todayXp(now)).toBe(2)
    expect((await db.days.get(today(now)))?.xpByLesson).toEqual({ '1-3': 2 })
    await db.days.put({ date: today(now), answers: {}, finished: [], xp: DAILY_QUIET_CAP })
    await rate(dueCard('z', { due: new Date(2026, 9, 9) }), Rating.Good, 500, now)
    expect(await todayXp(now)).toBe(DAILY_QUIET_CAP + 1) // 2 XP at 25% rounds to 1
  })

  it('a New card paid as practice is not paid again when it comes back due the same day', async () => {
    const n = newCard('n', 'pinyin', now)
    const updated = await rate(n, Rating.Good, 500, now)
    expect(await todayXp(now)).toBe(2)
    await rate({ ...updated, due: now }, Rating.Good, 500, new Date(+now + 120_000))
    expect(await todayXp(now)).toBe(2)
  })

  it('an Again does not use up the card payment for the day', async () => {
    const h = dueCard('h')
    await rate(h, Rating.Again, 500, now)
    await rate(h, Rating.Good, 500, now)
    expect(await todayXp(now)).toBe(3)
  })
})

describe('goal cheer', () => {
  it('grants +10 XP once when the day completes and does not change what counts for the streak', async () => {
    const store = new Map<string, string>()
    Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } })
    const { checkDayComplete } = await import('../goal')
    const { dayCounts } = await import('../streak')
    await db.days.put({ date: today(now), answers: { lesson: 30 }, finished: [], lessonRuns: 1, xp: 20, xpBy: { lesson: 20 } })
    const first = await checkDayComplete(now)
    expect(first?.goalXp).toBe(10)
    const day = (await db.days.get(today(now)))!
    expect(day).toMatchObject({ xp: 30, complete: true, xpBy: { lesson: 20, goal: 10 } })
    expect(dayCounts({ ...day, xp: 0, xpBy: undefined })).toBe(dayCounts(day))
    expect(await checkDayComplete(now)).toBeNull()
    expect(await todayXp(now)).toBe(30)
  })
})

describe('new words in guided lessons', () => {
  it('pays +5 once for a word with no card yet, nothing for a known word', async () => {
    const { WORDS } = await import('../vocab')
    const { rateVocabAttempt } = await import('../../components/lesson/rateWord')
    const w = WORDS.find((x) => !x.repeatOf)!
    const step = { wordId: w.id, mode: 'hanzi-pinyin' as const, attempt: 0 }
    expect(await rateVocabAttempt(step, true, 1000, now)).toBe(true)
    expect(await todayXp(now)).toBe(5)
    expect((await db.days.get(today(now)))?.xpBy).toEqual({ learn: 5 })
    await rateVocabAttempt({ ...step, mode: 'meaning-hanzi' }, true, 1000, now) // second skill of the same word
    expect(await todayXp(now)).toBe(5)
  })
})
