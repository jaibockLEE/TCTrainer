import { describe, expect, it } from 'vitest'
import { BACKUP_FORMAT, BackupError, parseBackup } from './backup'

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

describe('format 4 (XP)', () => {
  const dueReview = (day: string) => ({ ...review(day), stateBefore: 2, rating: 3 })
  it('round-trips the optional day and lesson XP fields', () => {
    const days = [{ date: '2026-10-06', answers: {}, finished: [], xp: 40, xpBy: { lesson: 30, review: 10 }, xpBackfill: true }]
    const lessons = [{ lessonId: '1-1', completedAt: '2026-10-06T10:00:00.000Z', runs: 2, bestAccuracy: 1, lastAccuracy: 1, xpTotal: 30, runsToday: { date: '2026-10-06', n: 2 }, missed: {} }]
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 4, cards: [], reviews: [dueReview('2026-10-06')], days, lessons, settings: {} })))
    expect(backup.format).toBe(4)
    expect(backup.days).toEqual(days) // flagged day: not estimated again
    expect(backup.lessons[0].runsToday).toEqual({ date: '2026-10-06', n: 2 })
  })
  it('keeps the per-lesson XP of the Focus version in format 5 files (no format bump) and loads files without it', () => {
    const days = [
      { date: '2026-10-06', answers: {}, finished: [], xp: 40, xpBy: { lesson: 30, review: 10 }, xpByLesson: { '2-3': 25, '1-1': 15 }, xpBackfill: true },
      { date: '2026-10-05', answers: {}, finished: [], xp: 12, xpBy: { lesson: 12 }, xpBackfill: true },
    ]
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], days, lessons: [], mastery: [], settings: {} })))
    expect(BACKUP_FORMAT).toBe(5)
    expect(backup.days).toEqual(days)
    expect(backup.days[1].xpByLesson).toBeUndefined()
  })
  it('estimates review XP for days of older backups, keeping existing XP', () => {
    const days = [{ date: '2026-10-06', answers: { pinyin: 1 }, finished: [], xp: 25 }]
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 3, cards: [], reviews: [dueReview('2026-10-06')], days, lessons: [], settings: {} })))
    expect(backup.days).toHaveLength(1)
    expect(backup.days[0]).toMatchObject({ xp: 28, xpBy: { review: 3 }, xpBackfill: true })
  })
  it('estimates for rebuilt days of format 1 files', () => {
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ cards: [], reviews: [dueReview('2026-10-05')], settings: {} })))
    expect(backup.days[0]).toMatchObject({ xp: 3, xpBackfill: true })
  })
})

describe('format 5 (mastery)', () => {
  const recallCard = { ...card, id: 'b1-1-1:recall', skill: 'recall', state: 2 }
  const row = { key: 'w:b1-1-1', kind: 'word', level: 4, lastGainDay: '2026-10-06', passDays: ['2026-10-05', '2026-10-06'], updatedAt: 1 }
  it('exports format 5 and round-trips mastery rows unchanged', () => {
    expect(BACKUP_FORMAT).toBe(5)
    const char = { key: 'c:x', kind: 'char', level: 2, lastGainDay: '2026-10-06', passDays: ['2026-10-06'], lastWritten: 5, updatedAt: 1 }
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [recallCard], reviews: [], days: [], lessons: [], mastery: [row, char], settings: {} })))
    expect(backup.mastery).toEqual([row, char])
  })
  it('drops damaged mastery rows', () => {
    const bad = [null, { key: 'x:1', kind: 'word', level: 1, lastGainDay: 'd' }, { ...row, key: 'w:a', level: 9 }, { ...row, key: 'c:y', kind: 'word', level: 1 },
      { ...row, key: 'w:b', level: 1.5 }, { ...row, key: 'w:c', lastGainDay: 3 }, { ...row, key: 'c:z', kind: 'char', level: 4 }]
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], mastery: [row, ...bad], settings: {} })))
    expect(backup.mastery).toEqual([row])
  })
  it('rebuilds mastery from the cards when the file has none (older formats)', () => {
    const { backup } = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 4, cards: [recallCard], reviews: [], days: [], settings: {} })))
    expect(backup.mastery).toHaveLength(1)
    expect(backup.mastery[0]).toMatchObject({ key: 'w:b1-1-1', kind: 'word', level: 3 })
    const v1 = parseBackup(JSON.parse(JSON.stringify({ cards: [], reviews: [], settings: {} })))
    expect(v1.backup.mastery).toEqual([])
  })
})
