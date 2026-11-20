// Resume: snapshot validation, the 14-day / changed-file rules, storage, and a run that continues identically after a round trip.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { WORDS } from '../vocab'
import { buildPlan } from './generate'
import { nextGuided } from './next'
import type { LessonIndexEntry } from './load'
import { mulberry32 } from './rng'
import {
  RESUME_MAX_AGE_MS, RESUME_VERSION, discardRun, freshSeed, hasProgressed, lastUsedLines, linesUsed, listRuns, loadRun, parseSnapshot,
  progressOf, restoreState, resumeInfo, resumeLabel, saveRun, snapshotOf, usable,
} from './resume'
import { initRun, isExerciseStep, runReducer, summarize, type RunAction, type RunState } from './runner'
import type { LessonFile } from './types'
import lesson45 from '../../../public/lessons/4-5.json'

const lesson = lesson45 as unknown as LessonFile
const NOW = Date.UTC(2026, 9, 31, 12)
const DAY = 86_400_000
const plan = (seed: number) => buildPlan(lesson, { words: WORDS, rng: mulberry32(seed), speakAvailable: true })

/** A scripted student: every 4th answer wrong, out-of-hearts continues without hearts. */
function step(s: RunState, n: number): RunAction {
  if (s.phase === 'out-of-hearts') return { type: 'CONTINUE_WITHOUT_HEARTS' }
  // Feedback, a teach card, or the card that opens the "Fix your mistakes" section: Continue.
  if (s.status === 'feedback' || s.fixIntro || (s.current && !isExerciseStep(s.current))) return { type: 'CONTINUE', now: NOW + n }
  const correct = n % 4 !== 0
  return { type: 'ANSWER', result: { correct, ms: 1000 + n, verdict: { correct, expected: 'x' } }, now: NOW + n }
}
function play(s: RunState, from: number, to: number): RunState {
  for (let n = from; n < to && s.phase !== 'done'; n++) s = runReducer(s, step(s, n))
  return s
}
const start = () => initRun(plan(11), { seed: 11, now: NOW, hearts: true, repeatToday: 0 })
const roundTrip = <T>(x: T): T => JSON.parse(JSON.stringify(x))

beforeEach(async () => { await db.lessonRuns.clear() })

describe('freshSeed', () => {
  it('is a 32-bit integer and differs between calls', () => {
    const seeds = new Set(Array.from({ length: 20 }, freshSeed))
    expect(seeds.size).toBeGreaterThan(15)
    for (const s of seeds) expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true)
  })
})

describe('snapshot', () => {
  it('survives JSON and is accepted by parseSnapshot', () => {
    const state = play(start(), 0, 40)
    expect(hasProgressed(state)).toBe(true)
    const snap = roundTrip(snapshotOf(state, { recordedXp: 30, startXp: 100 }))
    expect(parseSnapshot(snap)).toEqual(snap)
    expect(snap.v).toBe(RESUME_VERSION)
  })

  it('rejects other versions and damaged content', () => {
    const snap = snapshotOf(play(start(), 0, 10), { recordedXp: 0, startXp: null })
    expect(parseSnapshot({ ...snap, v: 99 })).toBeNull()
    expect(parseSnapshot(null)).toBeNull()
    expect(parseSnapshot({ ...snap, state: { ...snap.state, plan: 'x' } })).toBeNull()
    expect(parseSnapshot({ ...snap, state: { ...snap.state, queue: [{ nope: 1 }] } })).toBeNull()
    expect(parseSnapshot({ ...snap, state: { ...snap.state, phase: 'weird' } })).toBeNull()
    expect(parseSnapshot({ ...snap, recordedXp: 'a' })).toBeNull()
    expect(parseSnapshot({ ...snap, state: { ...snap.state, current: null } })).toBeNull()
  })

  it('a fresh run has not progressed; one that moved on has', () => {
    expect(hasProgressed(start())).toBe(false)
    expect(hasProgressed(play(start(), 0, 1))).toBe(true)
  })

  it('reports exercises answered so far for the label', () => {
    const s = play(start(), 0, 80)
    const { at, of } = progressOf(s)
    expect(of).toBe(s.total)
    expect(at).toBe(Math.min(s.total, s.resolved + 1))
    expect(resumeLabel({ at: 12, of: 36 })).toBe('Resume · step 12 of 36')
    expect(resumeLabel({ at: 1, of: 0 })).toBe('Resume')
  })

  it('restoreState keeps the time already spent and re-links the current step', () => {
    const state = play(start(), 0, 30)
    const savedAt = NOW + 5000
    const back = restoreState(roundTrip(snapshotOf(state, { recordedXp: 0, startXp: null })), savedAt, savedAt + 3 * DAY)
    expect(back.startedAt).toBe(savedAt + 3 * DAY - (savedAt - state.startedAt))
    expect(back.current).toBe(back.queue[0])
  })
})

describe('the run continues identically after a round trip', () => {
  it('JSON round trip mid-run, then the same answers: same state and summary at every point', () => {
    for (const cut of [1, 7, 25, 60, 120]) {
      const mid = play(start(), 0, cut)
      const restored = restoreState(roundTrip(snapshotOf(mid, { recordedXp: 0, startXp: null })), NOW, NOW)
      expect(restored).toEqual(mid)
      const a = play(mid, cut, 600)
      const b = play(restored, cut, 600)
      expect(b).toEqual(a)
      expect(a.phase).toBe('done')
      expect(summarize(b)).toEqual(summarize(a))
    }
  })

  it('retries after a resume reshuffle the same way (the shuffle counter is part of the state)', () => {
    const mid = play(start(), 0, 50)
    expect(mid.shuffles).toBeGreaterThan(0)
    const restored = restoreState(roundTrip(snapshotOf(mid, { recordedXp: 0, startXp: null })), NOW, NOW)
    expect(play(restored, 50, 90).queue).toEqual(play(mid, 50, 90).queue)
  })
})

describe('rules for offering a resume', () => {
  const info = { lessonId: '4-5', savedAt: NOW - DAY, v: RESUME_VERSION, sig: 1000, at: 3, of: 30 }
  it('needs a recent save, the same lesson file and the current schema', () => {
    expect(usable(info, 1000, NOW)).toBe(true)
    expect(usable({ ...info, savedAt: NOW - RESUME_MAX_AGE_MS }, 1000, NOW)).toBe(true)
    expect(usable({ ...info, savedAt: NOW - RESUME_MAX_AGE_MS - 1 }, 1000, NOW)).toBe(false)
    expect(usable(info, 1001, NOW)).toBe(false)
    expect(usable({ ...info, v: 0 }, 1000, NOW)).toBe(false)
    expect(usable(undefined, 1000, NOW)).toBe(false)
  })
})

describe('storage', () => {
  const state = () => play(start(), 0, 40)
  const snap = () => snapshotOf(state(), { recordedXp: 20, startXp: 5 })

  it('saves and loads a run, with the progress label data', async () => {
    await saveRun('4-5', 1234, snap(), NOW)
    const got = await loadRun('4-5', 1234, NOW + DAY)
    expect(got?.snapshot).toEqual(roundTrip(snap()))
    expect(got?.info).toMatchObject({ lessonId: '4-5', sig: 1234, savedAt: NOW })
    expect(got!.info.at).toBeGreaterThan(1)
    expect((await listRuns()).has('4-5')).toBe(true)
  })

  it('discards a run older than 14 days or for a changed lesson file, and keeps lastUsed', async () => {
    await saveRun('4-5', 1234, snap(), NOW)
    expect(await loadRun('4-5', 999, NOW)).toBeNull()
    expect((await listRuns()).size).toBe(0)
    await saveRun('4-5', 1234, snap(), NOW)
    expect(await loadRun('4-5', 1234, NOW + RESUME_MAX_AGE_MS + 1)).toBeNull()
    expect(await loadRun('4-5', 1234, NOW)).toBeNull()
    expect((await lastUsedLines('4-5')).size).toBeGreaterThan(0)
  })

  it('discardRun (finish, start over) removes the run but remembers the lines used', async () => {
    await saveRun('4-5', 1234, snap(), NOW)
    await discardRun('4-5')
    expect(await loadRun('4-5', 1234, NOW)).toBeNull()
    expect([...(await lastUsedLines('4-5'))].sort()).toEqual(linesUsed(state().plan).sort())
    await discardRun('1-1') // nothing saved: no error
  })

  it('a damaged row is dropped instead of crashing', async () => {
    await db.lessonRuns.put({ lessonId: '4-5', savedAt: NOW, v: RESUME_VERSION, sig: 1, at: 1, of: 1, snapshot: { v: RESUME_VERSION, state: 5 }, lastUsed: [] })
    expect(await loadRun('4-5', 1, NOW)).toBeNull()
    expect(resumeInfo((await db.lessonRuns.get('4-5'))!)).toBeNull()
  })
})

describe('Continue prefers the run in progress', () => {
  const entry = (book: number, lesson: number, bytes: number): LessonIndexEntry => ({ id: `${book}-${lesson}`, book, lesson, title: { zh: '課', pinyin: 'ke', en: 'L' }, bytes, audioBytes: 0, hasAudio: false, steps: 20 })
  const index = [entry(1, 1, 10), entry(1, 2, 20), entry(4, 5, 30)]
  const run = (id: string, sig: number, savedAt: number) => ({ lessonId: id, savedAt, v: RESUME_VERSION, sig, at: 4, of: 36 })

  it('picks the most recently saved usable run, otherwise the usual lesson', () => {
    const runs = new Map([['4-5', run('4-5', 30, NOW - DAY)], ['1-2', run('1-2', 20, NOW - 2 * DAY)]])
    const n = nextGuided(index, new Map(), [], runs, NOW)!
    expect(n.entry.id).toBe('4-5')
    expect(n.resume?.at).toBe(4)
    const stale = new Map([['4-5', run('4-5', 31, NOW - DAY)]])
    const m = nextGuided(index, new Map(), [], stale, NOW)!
    expect(m.entry.id).toBe('1-1')
    expect(m.resume).toBeUndefined()
  })
})
