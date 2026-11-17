import { describe, expect, it } from 'vitest'
import { capSession, DEFAULT_SESSION_SIZE, nextBatch, SESSION_SIZE_CHOICES, sessionLimit, sentenceRoom, wordCardLimit } from './sessionSize'
import { sentenceBudget } from './sentences'

const budget = (k: number) => sentenceBudget(k, true)
const cards = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}` }))

describe('questions per practice session', () => {
  it('offers 10 / 20 / 30 / 50 / All with 30 by default', () => {
    expect([...SESSION_SIZE_CHOICES]).toEqual([10, 20, 30, 50, 0])
    expect(DEFAULT_SESSION_SIZE).toBe(30)
  })
  it('reads the setting as a limit: All is Infinity, anything broken is the default', () => {
    expect(sessionLimit(10)).toBe(10)
    expect(sessionLimit(50)).toBe(50)
    expect(sessionLimit(0)).toBe(Infinity)
    for (const bad of [undefined, null, -5, 0.4, NaN, '20', true]) expect(sessionLimit(bad)).toBe(30)
  })
  it('cuts a session at the limit and keeps the order (due reviews first, then new words)', () => {
    const list = cards(55)
    expect(capSession(list, 30).map((c) => c.id)).toEqual(list.slice(0, 30).map((c) => c.id))
    expect(capSession(list, Infinity)).toHaveLength(55)
    expect(capSession(cards(12), 30)).toHaveLength(12)
    expect(capSession(list, 0)).toEqual([])
  })
  it('does not change the list it cuts (the rest stays for the next session)', () => {
    const list = cards(40)
    capSession(list, 10)
    expect(list).toHaveLength(40)
  })
  it('Speaking: word cards plus their sentences fit within the limit', () => {
    expect(wordCardLimit(30, budget)).toBe(24) // 24 words + 6 sentences
    expect(wordCardLimit(50, budget)).toBe(44) // + 6 (the most)
    expect(wordCardLimit(20, budget)).toBe(15) // + 5
    expect(wordCardLimit(10, budget)).toBe(7) // + 2
    for (const n of [10, 20, 30, 50]) {
      const k = wordCardLimit(n, budget)
      expect(k + budget(k)).toBeLessThanOrEqual(n)
      expect(k + 1 + budget(k + 1)).toBeGreaterThan(n) // as many words as fit
    }
    expect(wordCardLimit(Infinity, budget)).toBe(Infinity)
    expect(wordCardLimit(30)).toBe(30) // sentences off: words only
    expect(wordCardLimit(2, budget)).toBe(2) // too small for a sentence: words only
  })
  it('sentences fill only the room the word cards leave', () => {
    expect(sentenceRoom(30, 24)).toBe(6)
    expect(sentenceRoom(30, 30)).toBe(0)
    expect(sentenceRoom(10, 12)).toBe(0)
    expect(sentenceRoom(undefined, 24)).toBe(Infinity)
    expect(sentenceRoom(Infinity, 24)).toBe(Infinity)
  })
  it('a fixed list (weak words) comes a batch at a time without repeats', () => {
    const weak = cards(25)
    const offered = new Set<string>()
    expect(nextBatch(weak, offered, 10).map((c) => c.id)).toEqual(weak.slice(0, 10).map((c) => c.id))
    expect(nextBatch(weak, offered, 10).map((c) => c.id)).toEqual(weak.slice(10, 20).map((c) => c.id))
    expect(nextBatch(weak, offered, 10)).toHaveLength(5)
    expect(nextBatch(weak, offered, 10)).toEqual([])
    expect(nextBatch(cards(25), new Set(), Infinity)).toHaveLength(25)
  })
})
