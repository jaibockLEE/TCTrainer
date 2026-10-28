import { describe, expect, it } from 'vitest'
import { Rating, State } from 'ts-fsrs'
import { FIRST_TRIES, guidedTracesFor, newCard, staysInSession, scheduler, writingStage } from './srs'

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

describe('writing stages', () => {
  const card = newCard('b1-1-1', 'writing', now)
  const withTries = (tries: number, struggle: number) => ({ ...card, state: State.Review, tries, struggle })

  it('every new word starts with unguided tries', () => {
    expect(writingStage(card)).toBe('try')
    expect(writingStage(withTries(FIRST_TRIES - 1, 0))).toBe('try')
  })

  it('cards from before tries were counted are past them unless new', () => {
    expect(writingStage({ ...card, state: State.Review })).toBe('blind')
  })

  it('guided tracing scales with how the first tries went', () => {
    expect(guidedTracesFor(0)).toBe(0)
    expect(guidedTracesFor(4)).toBeGreaterThan(guidedTracesFor(2))
    expect(guidedTracesFor(10)).toBeGreaterThan(guidedTracesFor(4))
  })

  it('goes from tries to blind writing for a word done well, via guides for a hard one', () => {
    expect(writingStage({ ...withTries(FIRST_TRIES, 1), guidedLeft: guidedTracesFor(1) })).toBe('blind')
    expect(writingStage({ ...withTries(FIRST_TRIES, 9), guidedLeft: guidedTracesFor(9) })).toBe('guided')
  })
})
