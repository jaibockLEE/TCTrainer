// Backup files: download everything this device knows about the student,
// and restore it (replacing the device's progress) on this or another device.
import { db, daysFromReviews, today, type DayRecord, type LessonProgress, type MasteryRecord, type ReviewEntry, type StudyCard } from './db'
import { cleanWritingProfile } from './writing'
import { backfillMastery } from './masteryBackfill'
import { notifyMasteryChanged } from './mastery'
import { backfillDays } from './xp/backfill'
import { markAllDirty, withTrackingSuspended } from './sync/dirty'
import { getSettings, updateSettings, type Settings } from './settings'
import { tr } from './i18n'

const NOT_A_BACKUP = () => tr("This file isn't a TC Trainer backup.", '這個檔案不是 TC Trainer 的備份。')
const cardDamaged = (i: number) => tr(`Card ${i + 1} in the backup is damaged.`, `備份裡的第 ${i + 1} 張卡片已損壞。`)

const VOICE_KEY = 'tctrainer.voice'
/** 5 adds `mastery` rows (older files get them rebuilt from the cards). 4: days may carry xpBy/xpBackfill and lessons runsToday. 1-4 still load. */
export const BACKUP_FORMAT = 5

export interface Backup {
  app: 'tc-trainer'
  format: number
  exportedAt: string
  cards: StudyCard[]
  reviews: ReviewEntry[]
  days: DayRecord[]
  /** Guided-lesson records (absent in format 1 and 2 files). */
  lessons: LessonProgress[]
  /** Mastery rows (absent in format 1-4 files; parseBackup rebuilds them from the cards). */
  mastery: MasteryRecord[]
  settings: Partial<Settings>
  voice?: unknown
}

export interface BackupSummary {
  exportedAt: Date | null
  cards: number
  answers: number
  days: number
  lessons: number
  /** Older backups don't include the streak history; it's rebuilt from the answers. */
  rebuiltDays: boolean
}

export async function createBackup(now = new Date()): Promise<Backup> {
  let voice: unknown
  try { voice = JSON.parse(localStorage.getItem(VOICE_KEY) ?? 'null') ?? undefined } catch { /* none */ }
  return {
    app: 'tc-trainer',
    format: BACKUP_FORMAT,
    exportedAt: now.toISOString(),
    cards: await db.cards.toArray(),
    // `fromSync` is sync bookkeeping, not part of a review.
    reviews: (await db.reviews.toArray()).map(({ fromSync: _f, ...r }) => r),
    days: await db.days.toArray(),
    lessons: await db.lessons.toArray(),
    mastery: await db.mastery.toArray(),
    settings: getSettings(),
    voice,
  }
}

export function backupFileName(now = new Date()): string {
  return `tctrainer-progress-${now.toISOString().slice(0, 10)}.json`
}

/** Saves a backup file of everything on this device (Settings -> Download a backup, and the move notice). */
export async function downloadBackup(): Promise<void> {
  const blob = new Blob([JSON.stringify(await createBackup())], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = backupFileName()
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const toDate = (v: unknown): Date | null => {
  if (v === null || v === undefined) return null
  const d = new Date(v as string)
  return Number.isNaN(+d) ? null : d
}

/** A mastery row from a file, or nothing when it is damaged. */
function cleanMastery(m: unknown): MasteryRecord[] {
  const r = m as Partial<MasteryRecord> | null
  if (!r || typeof r.key !== 'string' || !/^[wc]:./.test(r.key)) return []
  const kind = r.key[0] === 'w' ? 'word' : 'char'
  if (r.kind !== kind || typeof r.level !== 'number' || !Number.isInteger(r.level) || r.level < 0 || r.level > (kind === 'word' ? 5 : 3)) return []
  if (typeof r.lastGainDay !== 'string') return []
  const passDays = (Array.isArray(r.passDays) ? r.passDays : []).filter((d): d is string => typeof d === 'string').slice(-10)
  const writing = kind === 'char' && r.writing !== undefined ? cleanWritingProfile(r.writing) : undefined
  const base: MasteryRecord = { ...r, key: r.key, kind, level: r.level, lastGainDay: r.lastGainDay, passDays, updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0 }
  if (writing) base.writing = writing
  else delete base.writing
  return [base]
}

export class BackupError extends Error {}

/**
 * Checks a parsed backup file and returns it with dates restored. Accepts the
 * current format and older ones (format 1: cards, reviews and settings only;
 * format 2: no lessons; formats below 4 get review XP estimated).
 */
export function parseBackup(raw: unknown): { backup: Backup; summary: BackupSummary } {
  const data = raw as Partial<Backup> | null
  if (!data || typeof data !== 'object' || !Array.isArray(data.cards) || !Array.isArray(data.reviews)) {
    throw new BackupError(NOT_A_BACKUP())
  }
  if (data.app !== undefined && data.app !== 'tc-trainer') throw new BackupError(NOT_A_BACKUP())
  if ((data.format ?? 1) > BACKUP_FORMAT) throw new BackupError(tr('This backup is from a newer version of TC Trainer. Update the app first.', '這個備份來自較新版本的 TC Trainer。請先更新 App。'))

  const cards = data.cards.map((c, i) => {
    if (!c || typeof c.id !== 'string' || typeof c.wordId !== 'string' || typeof c.skill !== 'string') {
      throw new BackupError(cardDamaged(i))
    }
    const due = toDate(c.due)
    if (!due) throw new BackupError(cardDamaged(i))
    return { ...c, due, last_review: toDate(c.last_review) ?? undefined } as StudyCard
  })
  const reviews = data.reviews.map((r, i) => {
    const reviewedAt = toDate(r?.reviewedAt)
    if (!r || typeof r.cardId !== 'string' || !reviewedAt) throw new BackupError(tr(`Answer ${i + 1} in the backup is damaged.`, `備份裡的第 ${i + 1} 筆作答紀錄已損壞。`))
    return { ...r, reviewedAt } as ReviewEntry
  })
  const rebuiltDays = !Array.isArray(data.days)
  let days = rebuiltDays ? daysFromReviews(reviews) : (data.days as DayRecord[]).filter((d) => d && typeof d.date === 'string')
  // Before format 4 there was no review XP: estimate it for the restored days (the Dexie upgrade doesn't run on restore).
  if ((data.format ?? 1) < 4) {
    const changed = new Map(backfillDays(days, reviews).map((d) => [d.date, d]))
    days = [...days.map((d) => changed.get(d.date) ?? d), ...[...changed.values()].filter((d) => !days.some((x) => x.date === d.date))]
  }

  const lessons = (Array.isArray(data.lessons) ? data.lessons : []).flatMap((l) => {
    const completedAt = toDate(l?.completedAt)
    if (!l || typeof l.lessonId !== 'string' || !completedAt) return []
    return [{ ...l, completedAt, missed: l.missed ?? {} } as LessonProgress]
  })

  const mastery = Array.isArray(data.mastery) ? data.mastery.flatMap(cleanMastery) : backfillMastery(cards, today())

  return {
    backup: {
      app: 'tc-trainer', format: data.format ?? 1, exportedAt: data.exportedAt ?? '',
      cards, reviews, days, lessons, mastery, settings: data.settings ?? {}, voice: data.voice,
    },
    summary: { exportedAt: toDate(data.exportedAt), cards: cards.length, answers: reviews.length, days: days.length, lessons: lessons.length, rebuiltDays },
  }
}

export async function readBackupFile(file: File) {
  let raw: unknown
  try { raw = JSON.parse(await file.text()) } catch { throw new BackupError(NOT_A_BACKUP()) }
  return parseBackup(raw)
}

/** Replaces all progress on this device with the backup's. */
export async function restoreBackup(backup: Backup) {
  // The sync hooks stay quiet during the bulk write; afterwards every page counts as changed so the next sync uploads it.
  await withTrackingSuspended(db, () => db.transaction('rw', db.cards, db.reviews, db.days, db.lessons, db.mastery, async () => {
    await Promise.all([db.cards.clear(), db.reviews.clear(), db.days.clear(), db.lessons.clear(), db.mastery.clear()])
    await db.cards.bulkPut(backup.cards)
    await db.reviews.bulkPut(backup.reviews)
    await db.days.bulkPut(backup.days)
    await db.lessons.bulkPut(backup.lessons)
    await db.mastery.bulkPut(backup.mastery)
  }))
  try { await markAllDirty(db) } catch { /* sync bookkeeping must never fail a restore */ }
  notifyMasteryChanged()
  // The stamps of another time and device are not carried over: the restored ticks and goals count as a change made now.
  const { activeLessons, syncPrefs: _stamps, ...rest } = backup.settings
  updateSettings({ ...rest, ...(Array.isArray(activeLessons) ? { activeLessons } : {}) })
  try {
    if (backup.voice) localStorage.setItem(VOICE_KEY, JSON.stringify(backup.voice))
    else localStorage.removeItem(VOICE_KEY)
  } catch { /* ignore */ }
}
