import { describe, expect, it } from 'vitest'
import { Rating } from 'ts-fsrs'
import { afterAnswer, afterRound, dropWord, mixBatch, roundFromQueue, nextMixedBatch, notFirst, requeue, requeueIndex, shuffle, wordCount, type WordCard } from './sessionMix'
import { MAX_CORRECT_PER_SESSION, sessionRightStreak } from './srs'

const card = (wordId: string, skill: string): WordCard => ({ id: `${wordId}:${skill}`, wordId })
/** A seeded random source (mulberry32), so a shuffle is the same every run. */
function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const ids = (xs: WordCard[]) => xs.map((c) => c.id)
const words = (xs: WordCard[]) => xs.map((c) => c.wordId)
const noAdjacent = (xs: WordCard[]) => xs.every((c, i) => i === 0 || xs[i - 1].wordId !== c.wordId)

/** Three skills per word, introduced together, so sorted by due they come in sibling runs: a:r, a:l, a:p, b:r, ... */
const siblings = (n: number, skills = ['recognition', 'listening', 'pinyin']) =>
  Array.from({ length: n }, (_, i) => skills.map((s) => card(`w${i}`, s))).flat()

describe('one card per word per batch', () => {
  it('never puts two cards of one word in a batch, and takes the first (most overdue / weakest) sibling', () => {
    const list = siblings(10)
    const batch = mixBatch(list, 30, { rng: seeded(1) })
    expect(batch).toHaveLength(10)
    expect(new Set(words(batch)).size).toBe(10)
    for (const c of batch) expect(c.id).toBe(`${c.wordId}:recognition`) // each word's first card in priority order
  })
  it('fills the batch up to the limit with other words first', () => {
    const batch = mixBatch(siblings(40), 30, { rng: seeded(2) })
    expect(batch).toHaveLength(30)
    expect(new Set(words(batch)).size).toBe(30)
    // the 30 most urgent words (the list's first 30 words), not a word's second card
    expect(new Set(words(batch))).toEqual(new Set(Array.from({ length: 30 }, (_, i) => `w${i}`)))
  })
  it('takes every word with no limit (All), and nothing with a limit of 0', () => {
    expect(mixBatch(siblings(12), Infinity, { rng: seeded(3) })).toHaveLength(12)
    expect(mixBatch(siblings(12), 0)).toEqual([])
  })
  it('the order within a batch is random but reproducible with an injected rng; the selection is the same', () => {
    const list = siblings(20)
    const a = mixBatch(list, 10, { rng: seeded(7) })
    const b = mixBatch(list, 10, { rng: seeded(7) })
    const c = mixBatch(list, 10, { rng: seeded(8) })
    expect(ids(a)).toEqual(ids(b))
    expect(ids(a)).not.toEqual(ids(c))
    expect(new Set(ids(a))).toEqual(new Set(ids(c)))
    expect(ids(a)).not.toEqual(ids(list.filter((x) => x.id.endsWith(':recognition')).slice(0, 10))) // not the sorted order
  })
  it('a later batch of the run prefers words not seen yet; a seen word brings another skill only when no other is left', () => {
    const list = siblings(6) // 6 words x 3 skills
    const seen = new Set<string>()
    const first = mixBatch(list, 4, { seen, rng: seeded(4) })
    expect(new Set(words(first))).toEqual(new Set(['w0', 'w1', 'w2', 'w3']))
    // The answered cards are no longer due: the next list is everything but them.
    const rest = list.filter((c) => !first.includes(c))
    const second = mixBatch(rest, 4, { seen, rng: seeded(5) })
    expect(second).toHaveLength(4)
    expect(new Set(words(second)).size).toBe(4)
    // w4 and w5 (unseen) first, then two seen words fill the batch with another of their skills
    expect(words(second)).toEqual(expect.arrayContaining(['w4', 'w5']))
    for (const c of second.filter((x) => ['w0', 'w1', 'w2', 'w3'].includes(x.wordId))) expect(c.id).toBe(`${c.wordId}:listening`)
    expect(seen).toEqual(new Set(['w0', 'w1', 'w2', 'w3', 'w4', 'w5']))
  })
  it('never picks a word finished for this run', () => {
    const batch = mixBatch(siblings(5), 10, { exclude: new Set(['w1', 'w3']), rng: seeded(6) })
    expect(new Set(words(batch))).toEqual(new Set(['w0', 'w2', 'w4']))
  })
  it('a fixed list (weak words) comes a batch at a time without repeating a card', () => {
    const weak = siblings(10, ['recognition', 'recall']) // 20 cards, 10 words
    const offered = new Set<string>()
    const seen = new Set<string>()
    const b1 = nextMixedBatch(weak, offered, 6, { seen, rng: seeded(1) })
    const b2 = nextMixedBatch(weak, offered, 6, { seen, rng: seeded(2) })
    const b3 = nextMixedBatch(weak, offered, 6, { seen, rng: seeded(3) })
    const b4 = nextMixedBatch(weak, offered, 6, { seen, rng: seeded(4) })
    for (const b of [b1, b2, b3, b4]) expect(new Set(words(b)).size).toBe(b.length)
    expect(b1).toHaveLength(6)
    expect(words(b2)).toEqual(expect.arrayContaining(['w6', 'w7', 'w8', 'w9'])) // the unseen words first
    expect([...b1, ...b2, ...b3, ...b4].length).toBe(20)
    expect(new Set(ids([...b1, ...b2, ...b3, ...b4])).size).toBe(20)
    expect(nextMixedBatch(weak, offered, 6)).toEqual([])
  })
  it('counts words, not cards', () => {
    expect(wordCount(siblings(7))).toBe(7)
    expect(wordCount([])).toBe(0)
  })
  it('shuffle keeps every item', () => {
    const xs = Array.from({ length: 50 }, (_, i) => i)
    expect([...shuffle(xs, seeded(9))].sort((a, b) => a - b)).toEqual(xs)
  })
})

describe('cards that come back in the session', () => {
  it('go a few cards later, never right after the card just answered', () => {
    const rest = siblings(8, ['recognition'])
    for (const r of [0, 0.5, 0.99]) {
      const q = requeue(rest, card('x', 'recall'), () => r)
      const at = q.findIndex((c) => c.wordId === 'x')
      expect(at).toBeGreaterThanOrEqual(3)
      expect(at).toBeLessThanOrEqual(5)
    }
    expect(requeueIndex(rest.slice(0, 1), 'x', 4)).toBe(1) // a short queue: at its end
    expect(requeueIndex([], 'x', 4)).toBe(0) // nothing else left: straight back
  })
  it('never next to another card of the same word', () => {
    // rest: other words around a card of word a at index 3
    const rest = [card('b', 'r'), card('c', 'r'), card('d', 'r'), card('a', 'p'), card('e', 'r'), card('f', 'r')]
    for (const wanted of [1, 2, 3, 4, 5, 6]) {
      const at = requeueIndex(rest, 'a', wanted)
      const q = [...rest.slice(0, at), card('a', 'l'), ...rest.slice(at)]
      expect(noAdjacent(q)).toBe(true)
      expect(at).toBeGreaterThanOrEqual(1)
    }
    expect(requeueIndex(rest, 'a', 3)).toBe(5) // 3 and 4 touch a:p, so the next free place after it
    expect(requeueIndex(rest, 'a', 6)).toBe(6)
    // Random spacing over many runs never makes a pair.
    const rng = seeded(11)
    for (let n = 0; n < 200; n++) {
      const q = requeue(rest, card('a', 'l'), rng)
      expect(noAdjacent(q)).toBe(true)
    }
  })
  it('a new batch does not start with the word just answered', () => {
    const b = [card('a', 'r'), card('b', 'r'), card('c', 'r')]
    expect(words(notFirst(b, 'a'))).toEqual(['b', 'a', 'c'])
    expect(words(notFirst(b, 'z'))).toEqual(['a', 'b', 'c'])
    expect(words(notFirst([card('a', 'r')], 'a'))).toEqual(['a'])
  })
})

describe('a word ends for the session after two right in a row (any of its skills)', () => {
  /**
   * Plays answers through a per-word streak and afterAnswer, as components/Review.tsx does: each answer is for the
   * queue's first card; a card not finished comes back (as a learning step would), 3 cards later.
   */
  function play(queue: WordCard[], answers: ('right' | 'wrong' | 'partial')[]) {
    const streak = new Map<string, number>()
    const finished = new Set<string>()
    const shown: string[] = []
    let q = queue
    for (const a of answers) {
      const c = q[0]
      if (!c) break
      shown.push(c.id)
      const s = sessionRightStreak(streak.get(c.wordId) ?? 0, a === 'wrong' ? Rating.Again : Rating.Good, a === 'partial')
      streak.set(c.wordId, s)
      const done = s >= MAX_CORRECT_PER_SESSION
      if (done) finished.add(c.wordId)
      q = afterAnswer(q, done ? null : c, done, () => 0)
    }
    return { finished, queue: q, shown }
  }
  it('two right across different skills finish the word and drop its remaining cards', () => {
    const r = play([card('a', 'recognition'), card('a', 'listening'), card('b', 'r'), card('c', 'r')], ['right', 'right'])
    expect(r.shown).toEqual(['a:recognition', 'a:listening'])
    expect([...r.finished]).toEqual(['a'])
    expect(ids(r.queue)).toEqual(['b:r', 'c:r']) // the requeued a:recognition is dropped too
  })
  it('the same card answered right twice (it came back) finishes the word', () => {
    const r = play([card('a', 'r'), card('b', 'r'), card('c', 'r'), card('d', 'r'), card('a', 'writing')], ['right', 'right', 'right', 'right', 'right'])
    expect(r.shown.filter((x) => x.startsWith('a:'))).toEqual(['a:r', 'a:r'])
    expect(r.finished.has('a')).toBe(true)
    expect(r.queue.some((c) => c.wordId === 'a')).toBe(false) // a:writing dropped
  })
  it('a miss starts the count again; partial credit neither counts nor resets', () => {
    const one = [card('a', 'r')]
    expect(play(one, ['right', 'wrong', 'right']).finished.size).toBe(0)
    expect(play(one, ['right', 'wrong', 'right', 'right']).finished.has('a')).toBe(true)
    expect(play(one, ['right', 'partial']).finished.size).toBe(0)
    expect(play(one, ['right', 'partial', 'right']).finished.has('a')).toBe(true)
  })
  it('other words are untouched', () => {
    const q = [card('a', 'r'), card('b', 'r'), card('a', 'p')]
    expect(ids(afterAnswer(q, null, true))).toEqual(['b:r'])
    expect(ids(afterAnswer(q, null, false))).toEqual(['b:r', 'a:p'])
    expect(ids(dropWord(q, 'a'))).toEqual(['b:r'])
  })
})

describe('afterRound / roundFromQueue (the "Say it in Chinese" round in practice)', () => {
  const card = (id: string, wordId = id, skill = 'speaking') => ({ id, wordId, skill })
  it('takes up to 5 consecutive speaking cards of different words not yet in a round; fewer than 3 = none', () => {
    const q = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => card(x))
    expect(roundFromQueue(q, new Set(), () => true).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(roundFromQueue(q, new Set(['a']), () => true)).toEqual([])
    expect(roundFromQueue([card('a'), card('b'), card('c', 'a')], new Set(), () => true)).toEqual([])
    expect(roundFromQueue([card('a'), card('b'), card('x', 'x', 'pinyin'), card('c')], new Set(), () => true)).toEqual([])
    expect(roundFromQueue(q, new Set(), (c) => c.id !== 'd').map((c) => c.id)).toEqual(['a', 'b', 'c'])
    // With `scan` (the speaking mix): the top card must qualify, then qualifying cards are gathered from the first `scan`.
    expect(roundFromQueue(q, new Set(), (c) => c.id !== 'b', 3, 5, 4).map((c) => c.id)).toEqual(['a', 'c', 'd'])
    expect(roundFromQueue(q, new Set(), (c) => c.id !== 'b' && c.id !== 'c', 3, 5, 4)).toEqual([])
    expect(roundFromQueue(q, new Set(), (c) => c.id !== 'a', 3, 5, 5)).toEqual([])
    expect(roundFromQueue([card('a'), card('x', 'x', 'pinyin'), card('b'), card('c')], new Set(), () => true, 3, 5, 6).map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })
  it('removes the round, drops finished words, and puts back the cards that come back, spaced from their word', () => {
    const q = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => card(x))
    const round = q.slice(0, 3)
    const again = { ...q[1] }
    const out = afterRound(q, round, [{ comesBack: null, wordFinished: true }, { comesBack: again, wordFinished: false }, { comesBack: null, wordFinished: false }], () => 0)
    expect(out.map((c) => c.id)).toEqual(['d', 'e', 'f', 'b', 'g'])
    expect(out.includes(again)).toBe(true)
  })
  it('a finished word takes its other cards out of the queue', () => {
    const q = [card('a'), card('b'), card('c'), card('a2', 'a', 'pinyin'), card('d')]
    expect(afterRound(q, q.slice(0, 3), [{ comesBack: null, wordFinished: true }, { comesBack: null, wordFinished: false }, { comesBack: null, wordFinished: false }]).map((c) => c.id)).toEqual(['d'])
  })
})
