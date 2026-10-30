import { describe, expect, it } from 'vitest'
import { BackupError, parseBackup } from './backup'

const card = { id: 'b1-1-1:pinyin', wordId: 'b1-1-1', skill: 'pinyin', due: '2026-10-07T10:00:00.000Z', last_review: '2026-10-06T10:00:00.000Z',
  stability: 2, difficulty: 5, elapsed_days: 0, scheduled_days: 1, learning_steps: 0, reps: 1, lapses: 0, state: 2, introduced: '2026-10-06' }
const review = (day: string, skill = 'pinyin') => ({ id: 1, cardId: `b1-1-1:${skill}`, rating: 3, stateBefore: 0, reviewedAt: `${day}T12:00:00.000Z`, durationMs: 900 })

describe('parseBackup', () => {
  it('reads a first-version backup: dates restored, streak history rebuilt', () => {
    const { backup, summary } = parseBackup(JSON.parse(JSON.stringify({
      cards: [card], reviews: [review('2026-10-05'), review('2026-10-06', 'recognition')], settings: { newPerDay: 15 },
    })))
    expect(backup.cards[0].due).toBeInstanceOf(Date)
    expect(+backup.cards[0].due).toBe(Date.parse(card.due))
    expect(backup.reviews[0].reviewedAt).toBeInstanceOf(Date)
    expect(summary).toMatchObject({ cards: 1, answers: 2, days: 2, rebuiltDays: true })
    expect(backup.days.find((d) => d.answers.flashcards)).toBeTruthy()
    expect(backup.settings).toEqual({ newPerDay: 15 })
  })

  it('reads the current format with its own streak history', () => {
    const days = [{ date: '2026-10-06', answers: { pinyin: 12 }, finished: ['pinyin'] }]
    const { summary, backup } = parseBackup(JSON.parse(JSON.stringify({
      app: 'tc-trainer', format: 2, exportedAt: '2026-10-06T15:00:00.000Z', cards: [card], reviews: [review('2026-10-06')], days, settings: {}, voice: { ref: 14, recordings: 6 },
    })))
    expect(summary).toMatchObject({ cards: 1, answers: 1, days: 1, rebuiltDays: false })
    expect(summary.exportedAt?.toISOString()).toBe('2026-10-06T15:00:00.000Z')
    expect(backup.voice).toEqual({ ref: 14, recordings: 6 })
  })

  it('reads format 3 with lesson records, dropping damaged ones', () => {
    const lessons = [
      { lessonId: '4-5', completedAt: '2026-10-06T12:00:00.000Z', runs: 2, bestAccuracy: 0.9, lastAccuracy: 0.8, xpTotal: 300, missed: {} },
      { lessonId: '4-6', completedAt: 'nonsense' },
      { completedAt: '2026-10-06T12:00:00.000Z' },
    ]
    const { backup, summary } = parseBackup(JSON.parse(JSON.stringify({
      app: 'tc-trainer', format: 3, cards: [], reviews: [], days: [], lessons, settings: { lessonHearts: false },
    })))
    expect(summary.lessons).toBe(1)
    expect(backup.lessons[0].completedAt).toBeInstanceOf(Date)
    expect(backup.lessons[0]).toMatchObject({ lessonId: '4-5', runs: 2, xpTotal: 300 })
    expect(backup.settings).toEqual({ lessonHearts: false })
  })

  it('reads format 1 and 2 files without lessons', () => {
    const v2 = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 2, cards: [card], reviews: [], days: [], settings: {} })))
    expect(v2.backup.lessons).toEqual([])
    expect(v2.summary.lessons).toBe(0)
    const v1 = parseBackup(JSON.parse(JSON.stringify({ cards: [card], reviews: [review('2026-10-06')], settings: {} })))
    expect(v1.backup.lessons).toEqual([])
  })

  it('rejects files that are not TC Trainer backups', () => {
    expect(() => parseBackup({ hello: 'world' })).toThrow(BackupError)
    expect(() => parseBackup(null)).toThrow(BackupError)
    expect(() => parseBackup({ app: 'other', cards: [], reviews: [] })).toThrow(BackupError)
    expect(() => parseBackup({ cards: [{ id: 'x' }], reviews: [] })).toThrow(/damaged/)
    expect(() => parseBackup({ app: 'tc-trainer', format: 99, cards: [], reviews: [] })).toThrow(/newer version/)
  })
})

describe('guided-lesson time in backups', () => {
  it('keeps lessonMs and lessonRuns on day records', () => {
    const days = [{ date: '2026-10-06', answers: { lesson: 22 }, finished: [], rule: 2, complete: true, lessonMs: 312000, lessonRuns: 1 }]
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 3, cards: [], reviews: [], days, lessons: [], settings: {} })))
    expect(backup.days[0]).toMatchObject({ lessonMs: 312000, lessonRuns: 1, complete: true })
  })
})
