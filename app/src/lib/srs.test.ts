import { describe, expect, it } from 'vitest'
import { Rating, State } from 'ts-fsrs'
import { comesBackInSession, FIRST_TRIES, MAX_CORRECT_PER_SESSION, pickDueReviews, newCard, sessionRightStreak, staysInSession, scheduler, writingProgress } from './srs'

const now = new Date('2026-10-07T10:00:00Z')
const answer = (card: ReturnType<typeof newCard>, grade: Rating.Again | Rating.Hard | Rating.Good | Rating.Easy, at: Date) =>
  ({ ...card, ...scheduler.next(card, at, grade).card })

describe('scheduling within a session', () => {
  it('a new word answered correctly is learned straight away and leaves the session', () => {
    const c = answer(newCard('b1-1-1', 'pinyin', now), Rating.Good, now)
    expect(c.state).toBe(State.Review)
    expect(staysInSession(c, now)).toBe(false)
  })

  it('a missed word comes back in the session until it is answered correctly', () => {
    let c = answer(newCard('b1-1-1', 'pinyin', now), Rating.Again, now)
    expect(staysInSession(c, now)).toBe(true)
    const later = new Date(+c.due)
    c = answer(c, Rating.Good, later)
    expect(c.state).toBe(State.Review)
    expect(staysInSession(c, later)).toBe(false)
  })

  it('a learned word that is forgotten comes back soon', () => {
    const learned = answer(newCard('b1-1-1', 'pinyin', now), Rating.Good, now)
    const later = new Date(+learned.due)
    const c = answer(learned, Rating.Again, later)
    expect(c.state).toBe(State.Relearning)
    expect(staysInSession(c, later)).toBe(true)
  })
})

describe('leaving the session after two right in a row', () => {
  it('the limit is two in a row', () => expect(MAX_CORRECT_PER_SESSION).toBe(2))

  it('counts passing grades in a row; Again resets; Hard counts as right; partial credit neither counts nor resets', () => {
    expect(sessionRightStreak(0, Rating.Good)).toBe(1)
    expect(sessionRightStreak(1, Rating.Hard)).toBe(2)
    expect(sessionRightStreak(1, Rating.Easy)).toBe(2)
    expect(sessionRightStreak(1, Rating.Again)).toBe(0)
    expect(sessionRightStreak(1, Rating.Hard, true)).toBe(1)
    expect(sessionRightStreak(0, Rating.Hard, true)).toBe(0)
    expect(sessionRightStreak(1, Rating.Again, true)).toBe(0)
  })

  it('a card due within the window leaves once it is right twice in a row, not before', () => {
    const soon = { ...newCard('b1-1-1', 'writing', now), due: new Date(+now + 10 * 60_000) }
    let streak = sessionRightStreak(0, Rating.Hard)
    expect(comesBackInSession(soon, streak, now)).toBe(true)
    streak = sessionRightStreak(streak, Rating.Hard)
    expect(comesBackInSession(soon, streak, now)).toBe(false)
  })

  it('a miss in between starts the count again', () => {
    const soon = { ...newCard('b1-1-1', 'writing', now), due: new Date(+now + 60_000) }
    let streak = 0
    for (const g of [Rating.Good, Rating.Again, Rating.Hard] as const) streak = sessionRightStreak(streak, g)
    expect(streak).toBe(1)
    expect(comesBackInSession(soon, streak, now)).toBe(true)
    expect(comesBackInSession(soon, sessionRightStreak(streak, Rating.Good), now)).toBe(false)
  })

  it('a card due beyond the session window leaves whatever the count', () => {
    const later = { ...newCard('b1-1-1', 'writing', now), due: new Date(+now + 2 * 86_400_000) }
    expect(comesBackInSession(later, 0, now)).toBe(false)
  })

  it('a relearning card answered Hard twice leaves, although each Hard brings it back in minutes', () => {
    const learned = answer(newCard('b1-1-1', 'writing', now), Rating.Good, now)
    let t = new Date(+learned.due)
    let c = answer(learned, Rating.Again, t)
    let streak = sessionRightStreak(0, Rating.Again)
    expect(comesBackInSession(c, streak, t)).toBe(true)
    t = new Date(+c.due)
    c = answer(c, Rating.Hard, t)
    streak = sessionRightStreak(streak, Rating.Hard)
    expect(comesBackInSession(c, streak, t)).toBe(staysInSession(c, t))
    t = new Date(+c.due)
    c = answer(c, Rating.Hard, t)
    streak = sessionRightStreak(streak, Rating.Hard)
    expect(streak).toBe(2)
    expect(comesBackInSession(c, streak, t)).toBe(false)
  })
})

describe('writing card fields', () => {
  const card = newCard('b1-1-1', 'writing', now)

  it('a rated card is past the legacy first tries, with struggle accumulating and guidedLeft supplied', () => {
    const p = writingProgress(card, Rating.Hard, 3)
    expect(p).toEqual({ tries: FIRST_TRIES, struggle: 1, guidedLeft: 3 })
    expect(writingProgress({ ...card, ...p }, Rating.Again, 0)).toEqual({ tries: FIRST_TRIES, struggle: 3, guidedLeft: 0 })
    expect(writingProgress(card, Rating.Good, -2).guidedLeft).toBe(0)
  })
})

describe('mixed due review', () => {
  const at = (hours: number) => new Date(+now - hours * 3600_000)
  const due = (id: string, skill: 'pinyin' | 'recall', hoursAgo: number, state = State.Review) =>
    ({ ...newCard(id, skill, now), state, due: at(hoursAgo) })

  it('excludes New cards and orders most overdue first across skills', () => {
    const cards = [due('b1-1-1', 'pinyin', 2), due('b1-1-2', 'recall', 50), due('b1-1-3', 'pinyin', 1, State.New), due('b1-1-4', 'recall', 10)]
    expect(pickDueReviews(cards).map((c) => c.wordId)).toEqual(['b1-1-2', 'b1-1-4', 'b1-1-1'])
  })

  it('caps a session and leaves the rest for the next batch', () => {
    const cards = Array.from({ length: 45 }, (_, i) => due(`b1-1-${i}`, 'pinyin', i + 1))
    const first = pickDueReviews(cards)
    expect(first).toHaveLength(30)
    expect(first[0].wordId).toBe('b1-1-44')
    expect(pickDueReviews(cards, Infinity)).toHaveLength(45)
  })
})
