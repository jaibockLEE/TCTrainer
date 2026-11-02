// Seeded generators for the merge property tests (test support only; not exported from shared/index.ts).
import type { CardsPage, DaysPage, LessonsPage, MasteryPage, ReviewRow, ReviewsChunk, SyncMastery } from '../pages'

export type Rng = () => number

/** mulberry32: small deterministic generator. */
export function seeded(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1))
export const pick = <T>(r: Rng, xs: readonly T[]): T => xs[int(r, 0, xs.length - 1)]
const chance = (r: Rng, p: number): boolean => r() < p
const some = <T>(r: Rng, p: number, f: () => T): T | undefined => (chance(r, p) ? f() : undefined)
const DAYS = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-09', '2026-10-20', '2026-10-31']
const T0 = Date.UTC(2026, 9, 1)

/** Occasionally adds an unknown field, to prove extras survive. */
function extras(r: Rng): Record<string, unknown> {
  return chance(r, 0.3) ? { [pick(r, ['x1', 'x2'])]: pick(r, [1, 2, 'a', 'b', { k: 1 }]) } : {}
}

function defined<T extends object>(o: T): T {
  for (const k of Object.keys(o)) if ((o as Record<string, unknown>)[k] === undefined) delete (o as Record<string, unknown>)[k]
  return o
}

export function genCards(r: Rng): CardsPage {
  const cards: CardsPage['cards'] = {}
  for (let i = int(r, 0, 4); i > 0; i--) {
    const wordId = pick(r, ['1-1-1', '1-1-2', '2-3-4'])
    const skill = pick(r, ['recognition', 'recall', 'writing'] as const)
    const id = `${wordId}:${skill}`
    cards[id] = defined({
      id, wordId, skill,
      introduced: pick(r, DAYS),
      due: T0 + int(r, 0, 3) * 864e5,
      stability: int(r, 1, 3), difficulty: int(r, 1, 3), elapsed_days: int(r, 0, 2), scheduled_days: int(r, 0, 2),
      learning_steps: 0, reps: int(r, 0, 3), lapses: int(r, 0, 2), state: int(r, 0, 3),
      last_review: some(r, 0.8, () => T0 + int(r, 0, 2) * 1000),
      tries: some(r, 0.5, () => int(r, 0, 4)), struggle: some(r, 0.5, () => int(r, 0, 4)), guidedLeft: some(r, 0.4, () => int(r, 0, 3)),
      deviceId: some(r, 0.5, () => pick(r, ['dA', 'dB'])),
      ...extras(r),
    })
  }
  return { schema: 1, cards }
}

export function genReviews(r: Rng): ReviewsChunk {
  const rows: ReviewRow[] = []
  for (let i = int(r, 0, 5); i > 0; i--) rows.push([pick(r, ['a:recall', 'b:recall']), int(r, 1, 4), int(r, 0, 3), T0 + int(r, 0, 3) * 1000, int(r, 0, 3) * 100])
  return { schema: 1, deviceId: 'dev1', n: 0, rows }
}

export function genDays(r: Rng): DaysPage {
  const days: DaysPage['days'] = {}
  for (let i = int(r, 0, 3); i > 0; i--) {
    const date = pick(r, DAYS.slice(0, 4))
    const xpBy = some(r, 0.6, () => defined({ lesson: some(r, 0.7, () => int(r, 0, 50)), review: some(r, 0.7, () => int(r, 0, 50)), goal: some(r, 0.4, () => 10) }) as Record<string, number>)
    days[date] = defined({
      date,
      answers: Object.fromEntries(['flashcards', 'writing', 'pinyin'].filter(() => chance(r, 0.5)).map((k) => [k, int(r, 1, 9)])),
      finished: ['flashcards', 'writing', 'pinyin', 'lesson'].filter(() => chance(r, 0.4)),
      rule: some(r, 0.5, () => 2),
      complete: some(r, 0.5, () => chance(r, 0.5)),
      xp: some(r, 0.7, () => int(r, 0, 120)),
      xpBy,
      xpByLesson: some(r, 0.5, () => defined({ '1-1': some(r, 0.7, () => int(r, 0, 50)), '2-3': some(r, 0.7, () => int(r, 0, 50)) }) as Record<string, number>),
      xpBackfill: some(r, 0.3, () => chance(r, 0.5)),
      lessonMs: some(r, 0.5, () => int(r, 0, 9) * 1000),
      lessonRuns: some(r, 0.5, () => int(r, 0, 4)),
      ...extras(r),
    })
  }
  return { schema: 1, month: '2026-10', days }
}

export function genLessons(r: Rng): LessonsPage {
  const lessons: LessonsPage['lessons'] = {}
  for (let i = int(r, 0, 3); i > 0; i--) {
    const lessonId = pick(r, ['1-1', '1-2', '4-5'])
    lessons[lessonId] = defined({
      lessonId,
      completedAt: T0 + int(r, 0, 2) * 1000,
      runs: int(r, 1, 5), bestAccuracy: int(r, 0, 4) / 4, lastAccuracy: int(r, 0, 4) / 4, xpTotal: int(r, 0, 300),
      runsToday: some(r, 0.6, () => ({ date: pick(r, DAYS.slice(0, 3)), n: int(r, 1, 3) })),
      missed: Object.fromEntries(['w1', 'w2', 'w3'].filter(() => chance(r, 0.4)).map((k) => [k, int(r, 1, 3)])),
      ...extras(r),
    })
  }
  return { schema: 1, lessons }
}

function genProfile(r: Rng) {
  return {
    guided: int(r, 0, 3), reliable: int(r, 0, 3), blind: int(r, 0, 2), blindOk: int(r, 0, 2), blindDays: DAYS.filter(() => chance(r, 0.2)),
    requiredReliable: int(r, 3, 5),
    attempts: Array.from({ length: int(r, 0, 3) }, () => ({ m: int(r, 0, 5), d: pick(r, DAYS), mode: pick(r, ['guided', 'blind'] as const) })),
    ...(chance(r, 0.3) ? { strokes: int(r, 3, 12) } : {}),
  }
}

export function genMastery(r: Rng): MasteryPage {
  const rows: MasteryPage['rows'] = {}
  for (let i = int(r, 0, 3); i > 0; i--) {
    const key = pick(r, ['w:1-1-1', 'c:你', 'c:好'])
    const char = key[0] === 'c'
    const row: SyncMastery = defined({
      key, kind: char ? 'char' as const : 'word' as const,
      level: int(r, 0, char ? 3 : 5), lastGainDay: pick(r, DAYS), lastXpDay: some(r, 0.5, () => pick(r, DAYS)),
      passDays: DAYS.filter(() => chance(r, 0.5)).concat(chance(r, 0.5) ? ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05'] : []),
      lastWritten: char ? some(r, 0.5, () => T0 + int(r, 0, 3)) : undefined,
      writing: char ? some(r, 0.7, () => genProfile(r)) : undefined,
      updatedAt: T0 + int(r, 0, 3),
      ...extras(r),
    })
    rows[key] = row
  }
  return { schema: 1, rows }
}
