// Practice by skill (the standalone drills and Review sessions) counts toward the weekly-lessons board:
// every XP a drill pays lands in day.xpByLesson under the lesson that owns the practiced word/sentence.
import 'fake-indexeddb/auto'
import { Rating, State } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { clampDayLessonXp } from '@shared/focus'
import { db, today, type Skill, type StudyCard } from '../db'
import { recordLessonAnswer } from '../progress'
import { newCard, rate, xpLessonOfWordId } from '../srs'
import { WORDS } from '../vocab'
import { DAILY_QUIET_CAP } from './award'

Object.assign(globalThis, { window: new EventTarget() })
const now = new Date(2026, 9, 6, 12)
const dueIn = (id: string, skill: Skill, over: Partial<StudyCard> = {}): StudyCard =>
  ({ ...newCard(id, skill, new Date(2026, 8, 1)), state: State.Review, due: new Date(2026, 9, 5), scheduled_days: 2, ...over })
const day = async () => (await db.days.get(today(now)))!

beforeEach(async () => { await Promise.all([db.cards.clear(), db.reviews.clear(), db.days.clear()]) })

describe('xpLessonOfWordId', () => {
  it('maps a word to its lesson, a repeat to the lesson that first taught it, and outside content to null', () => {
    expect(xpLessonOfWordId('b2-3-7')).toBe('2-3')
    expect(xpLessonOfWordId('b1-6-8')).toBe('1-3') // repeatOf b1-3-23
    expect(xpLessonOfWordId('custom-word')).toBeNull()
  })
  it('every repeat points at an earlier, non-repeat word', () => {
    const byId = new Map(WORDS.map((w) => [w.id, w]))
    for (const w of WORDS.filter((x) => x.repeatOf)) {
      const o = byId.get(w.repeatOf!)!
      expect(o.repeatOf).toBeUndefined()
      expect(o.book * 100 + o.lesson).toBeLessThanOrEqual(w.book * 100 + w.lesson)
    }
  })
})

describe('Practice by skill attributes XP to the owning lesson', () => {
  const skills: Skill[] = ['recognition', 'pinyin', 'meaning', 'speaking', 'writing', 'recall', 'listening']
  it.each(skills)('a due %s answer in a drill or Review session', async (skill) => {
    await rate(dueIn('b2-3-7', skill), Rating.Good, 500, now)
    expect((await day()).xpByLesson).toEqual({ '2-3': 3 })
  })

  it('the not-due "Practice more" answer and a New card first answer', async () => {
    await rate(dueIn('b2-3-7', 'recognition', { due: new Date(2026, 9, 9) }), Rating.Good, 500, now)
    await rate(newCard('b2-3-8', 'pinyin', now), Rating.Hard, 500, now)
    expect((await day()).xpByLesson).toEqual({ '2-3': 3 })
  })

  it('a partly credited speaking answer (graded Hard, partialCredit)', async () => {
    await rate(dueIn('b2-3-7', 'speaking'), Rating.Hard, 500, now, true, { partialCredit: true })
    expect((await day()).xpByLesson).toEqual({ '2-3': 1 })
  })

  it('a repeated word credits the lesson that first taught it', async () => {
    await rate(dueIn('b1-6-8', 'pinyin'), Rating.Good, 500, now)
    expect((await day()).xpByLesson).toEqual({ '1-3': 3 })
  })

  it('content outside any lesson counts for the day only', async () => {
    await rate(dueIn('extra-1', 'pinyin'), Rating.Good, 500, now)
    const d = await day()
    expect(d.xp).toBe(3)
    expect(d.xpByLesson).toBeUndefined()
  })

  it('a practiced sentence credits its source lesson; with no lesson it stays unattributed', async () => {
    await recordLessonAnswer('speaking', 1, 15, now, '4-2')
    await recordLessonAnswer('speaking', 1, 15, now, undefined)
    const d = await day()
    expect(d.xp).toBe(30)
    expect(d.xpByLesson).toEqual({ '4-2': 15 })
  })

  it('once per card per day, the quiet cap, and sum(xpByLesson) <= xp all still hold', async () => {
    const c = dueIn('b2-3-7', 'pinyin')
    await rate(c, Rating.Good, 500, now)
    await rate(c, Rating.Good, 500, now)
    expect((await day()).xpByLesson).toEqual({ '2-3': 3 })
    await db.days.put({ date: today(now), answers: {}, finished: [], xp: DAILY_QUIET_CAP })
    await rate(dueIn('b2-3-9', 'pinyin', { scheduled_days: 30 }), Rating.Good, 500, now) // 5 XP at 25% -> 1
    const d = await day()
    expect(d.xp).toBe(DAILY_QUIET_CAP + 1)
    expect(d.xpByLesson).toEqual({ '2-3': 1 })
    const total = Object.values(clampDayLessonXp(d.xpByLesson, d.xp ?? 0)).reduce((a, b) => a + b, 0)
    expect(total).toBeLessThanOrEqual(d.xp ?? 0)
  })
})
