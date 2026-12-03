import 'fake-indexeddb/auto'
import { Rating } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, today } from '../db'
import { WORDS_BY_ID } from '../vocab'
import { getWritingProfiles } from '../writing'
import type { PlanStep, WriteRep } from './steps'
import { finishCharacter, groupWritesByChar, loadWriteCandidates, rateCompletedWords, rateWritingForRun, writeXpPaidChars } from './writeResult'
import { writeChars } from './writeSelect'
import { gradeCharacter, summarizeReps } from './writeScore'
import { WORDS, writtenForm, type Word } from '../vocab'

const writtenFormIs = (w: Word, f: string) => writtenForm(w) === f

Object.assign(globalThis, { window: new EventTarget() })

const word = WORDS.find((w) => !w.repeatOf && writeChars(w).length === 1)!
const char = writeChars(word)[0]
const NOW = new Date(2026, 9, 31, 12)
const reps = (m = 0, assisted = false, n = 5): WriteRep[] => Array.from({ length: n }, () => ({ mistakes: m, assisted }))

beforeEach(async () => {
  await Promise.all([db.mastery.clear(), db.cards.clear(), db.reviews.clear()])
})

describe('finishCharacter', () => {
  it('records every rep as a guided attempt and the character evidence', async () => {
    const r = await finishCharacter(char, reps(0), { now: NOW, strokes: 4 })
    expect(r).toEqual({ qualified: true, assisted: false, recorded: 5 })
    const p = (await getWritingProfiles([char])).get(char)!
    expect(p.guided).toBe(5)
    expect(p.reliable).toBe(5)
    const row = await db.mastery.get(`c:${char}`)
    expect(row?.level).toBe(2)
    expect(row?.writing?.attempts).toHaveLength(5)
  })

  it('an assisted rep is a demo (not reliable); an unqualified character gets only level 1', async () => {
    const r = await finishCharacter(char, reps(1, true), { now: NOW })
    expect(r).toMatchObject({ qualified: false, assisted: true })
    const p = (await getWritingProfiles([char])).get(char)!
    expect(p).toMatchObject({ guided: 5, reliable: 0 })
    expect((await db.mastery.get(`c:${char}`))?.level).toBe(1)
  })

  it('stamps lastXpDay only when XP was paid, and writeXpPaidChars reads it', async () => {
    await finishCharacter(char, reps(0), { now: NOW })
    expect(await writeXpPaidChars([char], NOW)).toEqual([])
    await finishCharacter(char, reps(0), { now: NOW, xpAwarded: true })
    expect((await db.mastery.get(`c:${char}`))?.lastXpDay).toBe(today(NOW))
    expect(await writeXpPaidChars([char, '無'], NOW)).toEqual([char])
    expect(await writeXpPaidChars([char], new Date(2026, 10, 2))).toEqual([])
  })
})

describe('help the learner asked for (assisted) vs no help', () => {
  const id = word.id
  const clean = (m = 0): WriteRep[] => Array.from({ length: 5 }, () => ({ mistakes: m, assisted: false }))

  it('a run with no requested help is 5 of 5 unassisted, and an unassisted run with <= 2 mistakes per rep rates Good', async () => {
    for (const m of [0, 1, 2]) {
      await Promise.all([db.mastery.clear(), db.cards.clear(), db.reviews.clear()])
      const reps5 = clean(m)
      expect(summarizeReps(reps5)).toMatchObject({ unassisted: 5, count: 5, assisted: false, qualified: true })
      expect(gradeCharacter(reps5)).toBe(Rating.Good)
      const r = await rateWritingForRun(id, [char], [{ char, reps: reps5 }], { now: NOW })
      expect(r).toMatchObject({ rated: true, grade: Rating.Good, evidence: true })
      const p = await finishCharacter(char, reps5, { now: NOW })
      expect(p).toMatchObject({ qualified: true, assisted: false })
      expect((await getWritingProfiles([char])).get(char)).toMatchObject({ guided: 5, reliable: m <= 2 ? 5 : 0 })
    }
  })

  it('pressing Show me on one rep makes that rep (only) assisted; the character still qualifies and rates Good', async () => {
    const reps5: WriteRep[] = clean(0).map((r, i) => (i === 2 ? { mistakes: 0, assisted: true } : r))
    const sum = summarizeReps(reps5)
    expect(sum).toMatchObject({ unassisted: 4, count: 5, assisted: true, qualified: true })
    expect(gradeCharacter(reps5)).toBe(Rating.Good)   // mean (6 + 0 * 4) / 5 rounds to 1
    await finishCharacter(char, reps5, { now: NOW })
    const p = (await getWritingProfiles([char])).get(char)!
    expect(p).toMatchObject({ guided: 5, reliable: 4 })   // only the assisted rep is not reliable
  })

  it('help on most reps is Keep practising and rates Hard', () => {
    const reps5: WriteRep[] = clean(0).map((r, i) => (i < 3 ? { mistakes: 0, assisted: true } : r))
    expect(summarizeReps(reps5).qualified).toBe(false)
    expect(gradeCharacter(reps5)).toBe(Rating.Hard)   // (6 * 3) / 5 = 3.6 -> 4
  })
})

describe('rateWritingForRun', () => {
  const id = word.id
  it('creates and rates a missing card once, Good for a clean write, and records word evidence', async () => {
    const r = await rateWritingForRun(id, [char], [{ char, reps: reps(0) }], { now: NOW })
    expect(r).toEqual({ rated: true, grade: Rating.Good, evidence: true })
    expect(await db.cards.get(`${id}:writing`)).toBeTruthy()
    expect(await db.reviews.count()).toBe(1)
    expect((await db.mastery.get(`w:${id}`))?.level).toBeGreaterThanOrEqual(1)
  })

  it('does not rate when a character was skipped or unfinished', async () => {
    expect((await rateWritingForRun(id, [char], [{ char, reps: [], skipped: true }], { now: NOW })).rated).toBe(false)
    expect((await rateWritingForRun(id, [char], [{ char, reps: reps(0, false, 3) }], { now: NOW })).rated).toBe(false)
    expect(await db.reviews.count()).toBe(0)
  })

  it('leaves a card that is not due alone unless the grade is Again; Hard/Again follow the mistake rule', async () => {
    await rateWritingForRun(id, [char], [{ char, reps: reps(0) }], { now: NOW })
    expect(await db.reviews.count()).toBe(1)
    const hard = await rateWritingForRun(id, [char], [{ char, reps: reps(4) }], { now: NOW })
    expect(hard).toMatchObject({ rated: false, grade: Rating.Hard, evidence: false })
    const again = await rateWritingForRun(id, [char], [{ char, reps: reps(9) }], { now: NOW })
    expect(again).toMatchObject({ rated: true, grade: Rating.Again })
    expect(await db.reviews.count()).toBe(2)
  })

  it('an unknown word is a no-op', async () => {
    expect(await rateWritingForRun('nope', [char], [{ char, reps: reps(0) }], { now: NOW })).toEqual({ rated: false, grade: null, evidence: false })
  })
})

describe('rateCompletedWords', () => {
  const step = (c: string): PlanStep => ({ id: `write-word:${word.id}`, type: 'write-word', phase: 'write', attempt: 0, wordId: word.id, chars: [c], reps: 5 })
  it('rates a two-character word once, when both characters are finished, by its worst character', async () => {
    const two = WORDS.find((w) => !w.repeatOf && writeChars(w).length === 2)!
    const [a, b] = writeChars(two)
    const plan: PlanStep[] = [{ id: `write-word:${two.id}`, type: 'write-word', phase: 'write', attempt: 0, wordId: two.id, chars: [a, b], reps: 5 }]
    const clean = [{ wordId: two.id, char: a, reps: reps(0) }, { wordId: two.id, char: b, reps: reps(0) }]
    expect(await rateCompletedWords(plan, [clean[0]], new Set(), { now: NOW })).toEqual([])   // only one character finished
    expect(await rateCompletedWords(plan, clean, new Set(), { now: NOW })).toEqual([two.id])
    const reviews = await db.reviews.where('cardId').equals(`${two.id}:writing`).toArray()
    expect(reviews.map((r) => r.rating)).toEqual([Rating.Good])
  })

  it('a word with a repeated character (謝謝) needs both positions finished and takes the worse one', async () => {
    const xx = WORDS.find((w) => !w.repeatOf && writtenFormIs(w, '謝謝'))!
    const plan: PlanStep[] = [{ id: `write-word:${xx.id}`, type: 'write-word', phase: 'write', attempt: 0, wordId: xx.id, chars: ['謝', '謝'], reps: 5 }]
    const first = { wordId: xx.id, char: '謝', reps: reps(0) }
    const second = { wordId: xx.id, char: '謝', reps: reps(4) }
    expect(await rateCompletedWords(plan, [first], new Set(), { now: NOW })).toEqual([])   // one position is not the word
    expect(await rateCompletedWords(plan, [first, second], new Set(), { now: NOW })).toEqual([xx.id])
    const reviews = await db.reviews.where('cardId').equals(`${xx.id}:writing`).toArray()
    expect(reviews.map((r) => r.rating)).toEqual([gradeCharacter(reps(4))])
  })

  it('a long word rated with its step\'s 3 reps', async () => {
    const long = WORDS.find((w) => !w.repeatOf && writeChars(w).length === 10)!
    const cs = writeChars(long)
    const plan: PlanStep[] = [{ id: `write-word:${long.id}`, type: 'write-word', phase: 'write', attempt: 0, wordId: long.id, chars: cs, reps: 3 }]
    const writes = cs.map((c) => ({ wordId: long.id, char: c, reps: reps(0, false, 3) }))
    expect(await rateCompletedWords(plan, writes, new Set(), { now: NOW })).toEqual([long.id])
  })

  it('rates each finished word once and honours `already`', async () => {
    const plan = [step(char)]
    const writes = [{ wordId: word.id, char, reps: reps(0) }]
    expect(await rateCompletedWords(plan, writes, new Set([word.id]), { now: NOW })).toEqual([])
    expect(await rateCompletedWords(plan, writes, new Set(), { now: NOW })).toEqual([word.id])
    expect(await db.reviews.count()).toBe(1)
    expect(await rateCompletedWords(plan, [{ wordId: word.id, char, reps: [], skipped: true }], new Set(), { now: NOW })).toEqual([])
  })
})

describe('groupWritesByChar', () => {
  it('one entry per character of a step: 謝謝 gives 謝 with all 10 reps, XP if either position earned it; skipped ones are left out', () => {
    const r = (char: string, m: number, xp = 0, skipped = false) => ({ char, reps: skipped ? [] : reps(m), skipped, xp })
    expect(groupWritesByChar([r('謝', 0, 1), r('謝', 2)])).toEqual([{ char: '謝', reps: [...reps(0), ...reps(2)], xpAwarded: true }])
    expect(groupWritesByChar([r('學', 0), r('校', 1, 1)]).map((g) => [g.char, g.reps.length, g.xpAwarded])).toEqual([['學', 5, false], ['校', 5, true]])
    expect(groupWritesByChar([r('一', 0, 0, true)])).toEqual([])
  })

  it('a repeated character finished as one group records every write on the profile (10 attempts)', async () => {
    const g = groupWritesByChar([{ char, reps: reps(0), skipped: false, xp: 0 }, { char, reps: reps(0), skipped: false, xp: 0 }])
    const out = await finishCharacter(g[0].char, g[0].reps, { now: NOW })
    expect(out.recorded).toBe(10)
    expect((await getWritingProfiles([char])).get(char)!.guided).toBe(10)
  })
})

describe('loadWriteCandidates', () => {
  it('loads profiles of the lesson characters, nothing when the setting is off', async () => {
    await finishCharacter(char, reps(0), { now: NOW })
    const w = WORDS_BY_ID.get(word.id)!
    const on = await loadWriteCandidates([w], new Set([char]), true)
    expect(on.profiles.get(char)?.guided).toBe(5)
    const off = await loadWriteCandidates([w], new Set([char]), false)
    expect(off.enabled).toBe(false)
    expect(off.profiles.size).toBe(0)
  })
})
