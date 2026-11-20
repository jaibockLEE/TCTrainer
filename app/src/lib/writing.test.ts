import 'fake-indexeddb/auto'
import { Rating } from 'ts-fsrs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type WritingProfile } from './db'
import { gradeWriting } from './grading'
import { parseBackup } from './backup'
import { recordCharEvidence } from './mastery'
import {
  applyAttempt, baseRequired, cleanWritingProfile, emptyProfile, getWritingProfiles, guidedLeftFor, guidedRemaining, isUnguided,
  readyForBlind, recordWritingAttempt, requiredReliable, writingMode, writingStatus, type AttemptInput,
} from './writing'

Object.assign(globalThis, { window: new EventTarget() })

const D = (n: number) => `2026-10-${String(n).padStart(2, '0')}`
/** Applies guided attempts (mistake counts) on day 1. */
function guided(counts: number[], strokes = 2, start?: WritingProfile, day = D(1)): WritingProfile {
  let p = start
  for (const m of counts) p = applyAttempt(p, { mode: 'guided', mistakes: m, day, strokes }).profile
  return p!
}
const blind = (p: WritingProfile, m: number, day: string, extra: Partial<AttemptInput> = {}) =>
  applyAttempt(p, { mode: 'blind', mistakes: m, day, strokes: p.strokes, ...extra })

describe('stroke bands', () => {
  it('maps stroke counts to base requirements at every boundary', () => {
    const table: [number, number][] = [[1, 3], [4, 3], [5, 5], [8, 5], [9, 7], [12, 7], [13, 10], [16, 10], [17, 12], [30, 12]]
    for (const [strokes, n] of table) expect(baseRequired(strokes), `${strokes} strokes`).toBe(n)
  })
  it('falls back to 8 strokes (5) when unknown', () => {
    expect(baseRequired(undefined)).toBe(5)
    expect(baseRequired(0)).toBe(5)
    expect(requiredReliable(undefined, undefined)).toBe(5)
  })
})

describe('adaptation', () => {
  it('adds 2 when the last 5 attempts average more than 3 mistakes', () => {
    const p = guided([4, 4, 4, 4, 4], 6)
    expect(requiredReliable(p, 6)).toBe(7)
    expect(requiredReliable(guided([3, 3, 3, 3, 3], 6), 6)).toBe(5) // mean exactly 3: no change
  })
  it('only the last 5 count', () => {
    expect(requiredReliable(guided([9, 9, 9, 0, 1, 1, 1, 1], 6), 6)).toBe(5)
  })
  it('subtracts 1 after 3 perfect attempts, never below 3', () => {
    expect(requiredReliable(guided([0, 0, 0], 6), 6)).toBe(4)
    expect(requiredReliable(guided([0, 0], 6), 6)).toBe(5)
    expect(requiredReliable(guided([0, 0, 0], 2), 2)).toBe(3)
    expect(requiredReliable(guided([0, 0, 0], 20), 20)).toBe(11)
  })
  it('recomputes after each attempt', () => {
    let p = guided([5, 5, 5], 6)
    expect(p.requiredReliable).toBe(7)
    p = guided([0, 0, 0, 0, 0], 6, p)
    expect(p.requiredReliable).toBe(4)
  })
})

describe('readiness', () => {
  it('easy characters (ren, tian, da) are ready after 3 reliable attempts', () => {
    expect(readyForBlind(guided([0, 1], 2), 2)).toBe(false)
    expect(readyForBlind(guided([0, 1, 2], 2), 2)).toBe(true)
    expect(readyForBlind(guided([0, 0, 0], 4), 4)).toBe(true)
  })
  it('dense characters need 10+ reliable attempts', () => {
    expect(readyForBlind(guided(Array(9).fill(1), 14), 14)).toBe(false)
    expect(readyForBlind(guided(Array(10).fill(1), 14), 14)).toBe(true)
    expect(readyForBlind(guided(Array(11).fill(0), 20), 20)).toBe(true)
    expect(readyForBlind(guided(Array(10).fill(0), 20), 20)).toBe(false)
  })
  it('needs 4 of the last 5 reliable', () => {
    // 3 reliable overall but the last 5 contain only 3 reliable: not ready for a 2-stroke char needing 3
    const p = guided([1, 1, 1, 5, 5], 2)
    expect(p.reliable).toBe(3)
    expect(readyForBlind(p, 2)).toBe(false)
    expect(readyForBlind(guided([5, 1, 1, 1, 1], 2), 2)).toBe(true)
  })
  it('with fewer than 5 attempts all must be reliable', () => {
    expect(readyForBlind(guided([1, 1, 1, 5], 2), 2)).toBe(false)
    expect(readyForBlind(guided([1, 1, 1, 1], 2), 2)).toBe(true)
  })
  it('a stroke demo is never reliable', () => {
    const p = applyAttempt(undefined, { mode: 'guided', mistakes: 0, demo: true, day: D(1), strokes: 3 }).profile
    expect(p.reliable).toBe(0)
    expect(p.attempts[0].m).toBeGreaterThan(2)
  })
  it('status text and counts', () => {
    expect(writingStatus(undefined, 10).label).toBe('Guided practice 0 / 7')
    expect(writingStatus(guided([1, 1, 1, 1], 10), 10).label).toBe('Guided practice 4 / 7')
    expect(writingStatus(guided([1, 1, 1], 2), 2).label).toBe('Ready for a blank square')
    expect(guidedRemaining(guided([1], 2), 2)).toBe(2)
    expect(guidedRemaining(guided([1, 1, 1], 2), 2)).toBe(0)
  })
  it('keeps only the latest 8 attempts but all counts', () => {
    const p = guided(Array(12).fill(1), 14)
    expect(p.attempts).toHaveLength(8)
    expect(p.guided).toBe(12)
    expect(p.reliable).toBe(12)
  })
})

describe('blank attempts', () => {
  const ready = guided([0, 1, 1], 2)
  it('two successes on different days graduate; the same day does not', () => {
    const a = blind(ready, 1, D(2))
    expect(a.outcome).toBe('blind-success')
    expect(writingStatus(a.profile, 2).label).toBe('Blank-square streak 1 / 2')
    const same = blind(a.profile, 0, D(2))
    expect(isUnguided(same.profile)).toBe(false)
    expect(same.profile.blindOk).toBe(2)
    const b = blind(a.profile, 2, D(3))
    expect(b.outcome).toBe('blind-graduated')
    expect(isUnguided(b.profile)).toBe(true)
    expect(writingMode(b.profile, 2)).toBe('unguided')
  })
  it('a failed blank attempt returns to guided, keeps history, and needs only 2 more reliable reps', () => {
    const a = blind(ready, 1, D(2)).profile
    const f = blind(a, 4, D(3))
    expect(f.outcome).toBe('blind-retry')
    const p = f.profile
    expect(p.reliable).toBe(3)
    expect(p.guided).toBe(3)
    expect(p.blind).toBe(2)
    expect(p.blindOk).toBe(1)
    expect(p.attempts).toHaveLength(5)
    expect(p.requiredReliable).toBe(5)
    expect(writingMode(p, 2)).toBe('guided')
    expect(p.blindDays).toEqual([])
    expect(readyForBlind(guided([1], 2, p), 2)).toBe(false)
    expect(readyForBlind(guided([1, 1], 2, p), 2)).toBe(true)
  })
  it('a demo or hint during a blank attempt is a failure', () => {
    expect(blind(ready, 0, D(2), { demo: true }).outcome).toBe('blind-retry')
    expect(blind(ready, 3, D(2)).outcome).toBe('blind-retry')
  })
  it('a graduated character that fails goes back to guided and must graduate again', () => {
    const g = blind(blind(ready, 0, D(2)).profile, 0, D(3)).profile
    const f = blind(g, 5, D(4)).profile
    expect(writingMode(f, 2)).toBe('guided')
    expect(f.blindOk).toBe(2)
  })
})

describe('reliable and blank-square success scale with stroke count', () => {
  it('a guided attempt is reliable with <= max(2, allowed) mistakes', () => {
    expect(applyAttempt(undefined, { mode: 'guided', mistakes: 2, day: D(1), strokes: 4 }).outcome).toBe('reliable')
    expect(applyAttempt(undefined, { mode: 'guided', mistakes: 3, day: D(1), strokes: 4 }).outcome).toBe('unreliable')
    expect(applyAttempt(undefined, { mode: 'guided', mistakes: 3, day: D(1), strokes: 11 }).outcome).toBe('reliable')
    expect(applyAttempt(undefined, { mode: 'guided', mistakes: 4, day: D(1), strokes: 16 }).outcome).toBe('reliable')
    expect(applyAttempt(undefined, { mode: 'guided', mistakes: 5, day: D(1), strokes: 16 }).outcome).toBe('unreliable')
    expect(applyAttempt(undefined, { mode: 'guided', mistakes: 3, day: D(1) }).outcome).toBe('unreliable')   // unknown: 2
  })
  it('a blank square of a 16-stroke character with 4 mistakes is a success (and Good), with 5 it is not', () => {
    const p = guided(Array.from({ length: 12 }, () => 0), 16)
    expect(readyForBlind(p, 16)).toBe(true)
    expect(blind(p, 4, D(2)).outcome).toBe('blind-success')
    expect(gradeWriting({ checked: 1, mistakes: 4, usedDemo: false, tracing: false, strokes: 16 })).toBe(Rating.Good)
    expect(blind(p, 5, D(2)).outcome).toBe('blind-retry')
  })
  it('readiness counts reliable attempts by the stroke allowance', () => {
    const p = guided(Array.from({ length: 12 }, () => 3), 13)   // 13 strokes: allowance 3, so every attempt is reliable
    expect(p.reliable).toBe(12)
    expect(readyForBlind(p, 13)).toBe(true)
  })
})

describe('rating mapping', () => {
  const rate = (mistakes: number, usedDemo = false) => gradeWriting({ checked: 1, mistakes, usedDemo, tracing: true })
  it('guided: <= 2 Good, 3-5 Hard, more or a demo Again; never Easy', () => {
    expect([0, 2].map((m) => rate(m))).toEqual([Rating.Good, Rating.Good])
    expect([3, 5].map((m) => rate(m))).toEqual([Rating.Hard, Rating.Hard])
    expect(rate(6)).toBe(Rating.Again)
    expect(rate(0, true)).toBe(Rating.Again)
  })
})

describe('persistence', () => {
  beforeEach(async () => { await db.delete(); await db.open() })

  it('stores a profile on the character row and updates it', async () => {
    const r = await recordWritingAttempt('\u4eba', { mode: 'guided', mistakes: 1, strokes: 2 }, new Date(2026, 9, 1, 12))
    expect(r?.outcome).toBe('reliable')
    await recordWritingAttempt('\u4eba', { mode: 'guided', mistakes: 4, strokes: 2 }, new Date(2026, 9, 1, 13))
    const p = (await getWritingProfiles(['\u4eba', '\u5927'])).get('\u4eba')!
    expect(p).toMatchObject({ guided: 2, reliable: 1, strokes: 2 })
    expect(p.attempts.map((a) => a.m)).toEqual([1, 4])
    expect(p.attempts[0].d).toBe('2026-10-01')
    const row = await db.mastery.get('c:\u4eba')
    expect(row).toMatchObject({ kind: 'char', level: 0 })
  })

  it('coexists with character mastery evidence', async () => {
    await recordWritingAttempt('\u5929', { mode: 'guided', mistakes: 0, strokes: 4 })
    await recordCharEvidence('\u5929', { qualified: true, assisted: false })
    const row = (await db.mastery.get('c:\u5929'))!
    expect(row.level).toBe(2)
    expect(row.writing?.guided).toBe(1)
    await recordWritingAttempt('\u5929', { mode: 'guided', mistakes: 0, strokes: 4 })
    expect((await db.mastery.get('c:\u5929'))!.level).toBe(2)
  })

  it('sums the guided reps still needed over a word', async () => {
    await recordWritingAttempt('\u4eba', { mode: 'guided', mistakes: 0, strokes: 2 })
    await recordWritingAttempt('\u5927', { mode: 'guided', mistakes: 0, strokes: 3 })
    expect(await guidedLeftFor(['\u4eba', '\u5927', '\u6c92'])).toBe(4)
    expect(await guidedLeftFor([])).toBe(0)
  })

  it('never throws when the database is unusable', async () => {
    db.close()
    expect(await recordWritingAttempt('\u4eba', { mode: 'guided', mistakes: 0 })).toBeNull()
    expect((await getWritingProfiles(['\u4eba'])).size).toBe(0)
    await db.open()
  })
})

describe('backups', () => {
  it('round-trips the writing profile through parseBackup', () => {
    const profile = guided([0, 3, 1], 9)
    const row = { key: 'c:\u7684', kind: 'char', level: 0, lastGainDay: '', passDays: [], updatedAt: 5, writing: profile }
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], mastery: [row] })))
    expect(backup.mastery[0].writing).toEqual(profile)
  })
  it('drops a damaged profile but keeps the row, and ignores profiles on word rows', () => {
    const rows = [
      { key: 'c:\u7684', kind: 'char', level: 1, lastGainDay: D(1), passDays: [], updatedAt: 1, writing: 'junk' },
      { key: 'w:b1-1-1', kind: 'word', level: 1, lastGainDay: D(1), passDays: [], updatedAt: 1, writing: emptyProfile(2) },
    ]
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], mastery: rows })))
    expect(backup.mastery).toHaveLength(2)
    expect(backup.mastery[0].writing).toBeUndefined()
    expect(backup.mastery[1].writing).toBeUndefined()
  })
  it('older rows without the field still load; partial profiles are repaired', () => {
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], mastery: [{ key: 'c:\u4eba', kind: 'char', level: 2, lastGainDay: D(1), passDays: [D(1)], updatedAt: 1 }] })))
    expect(backup.mastery[0].writing).toBeUndefined()
    expect(cleanWritingProfile({ guided: 4, reliable: 9, attempts: [{ m: 1, d: D(1), mode: 'guided' }, { bad: 1 }] })).toMatchObject({ guided: 4, reliable: 4, attempts: [{ m: 1 }], requiredReliable: 3 })
  })
})
