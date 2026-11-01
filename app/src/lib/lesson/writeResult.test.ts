import 'fake-indexeddb/auto'
import { Rating } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, today } from '../db'
import { WORDS_BY_ID } from '../vocab'
import { getWritingProfiles } from '../writing'
import type { PlanStep, WriteRep } from './steps'
import { finishCharacter, loadWriteCandidates, rateCompletedWords, rateWritingForRun, writeXpPaidChars } from './writeResult'
import { writeChars } from './writeSelect'
import { WORDS } from '../vocab'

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
  const step = (c: string): PlanStep => ({ id: `write-char:${word.id}:${c}`, type: 'write-char', phase: 'write', attempt: 0, wordId: word.id, char: c, reps: 5 })
  it('rates each finished word once and honours `already`', async () => {
    const plan = [step(char)]
    const writes = [{ wordId: word.id, char, reps: reps(0) }]
    expect(await rateCompletedWords(plan, writes, new Set([word.id]), { now: NOW })).toEqual([])
    expect(await rateCompletedWords(plan, writes, new Set(), { now: NOW })).toEqual([word.id])
    expect(await db.reviews.count()).toBe(1)
    expect(await rateCompletedWords(plan, [{ wordId: word.id, char, reps: [], skipped: true }], new Set(), { now: NOW })).toEqual([])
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
