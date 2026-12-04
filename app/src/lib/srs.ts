import { lessonOfWordId } from '@shared/focus'
import { createEmptyCard, fsrs, Rating, State, type Grade } from 'ts-fsrs'
import { db, today, type ReviewEntry, type Skill, type StudyCard } from './db'
import { HISTORY_DAYS, showsWeakTag, sinceLastMiss, TAG_MIN_LAPSES, weakReason, type WeakReason } from './weak'
import { getSettings } from './settings'
import { skillsFor, type Exercise } from './exercises'
import { recordAnswer } from './progress'
import { creditInTransaction, reviewXpFor } from './xp/ledger'
import { notifyXpChanged } from './xp/events'
import { STUDY_WORDS, WORDS, WORDS_BY_ID, writtenForm } from './vocab'
import { guidedLeftFor } from './writing'
import { recordEvidence, type EvidenceTier } from './mastery'

/**
 * One short learning step: a new word answered correctly is learned straight
 * away (next review in about two days); a missed word comes back a minute
 * later until it's answered correctly. A learned word that's forgotten comes
 * back after 10 minutes.
 */
export const scheduler = fsrs({ enable_fuzz: true, request_retention: 0.9, learning_steps: ['1m'], relearning_steps: ['10m'] })

/**
 * A card answered right this many times IN A ROW in one session doesn't come back in it, even when its learning or
 * relearning step would bring it back within the session window. Any passing grade (Hard, Good, Easy) counts as right;
 * a miss (Again) starts the count again; a partly credited answer neither counts nor resets (sessionRightStreak).
 */
export const MAX_CORRECT_PER_SESSION = 2
/** Extra practice serves words answered correctly within this long after all the others. */
const RECENTLY_RIGHT_MS = 60 * 60 * 1000

/**
 * The lesson that owns a word for XP and the weekly-lessons board: the lesson that FIRST taught it. A word that reappears in
 * a later lesson has `repeatOf` pointing at the first teaching, so repeats credit that first lesson (the same rule as the
 * guided lessons' new-word XP). Null for ids outside any lesson.
 */
export function xpLessonOfWordId(wordId: string): string | null {
  return lessonOfWordId(WORDS_BY_ID.get(wordId)?.repeatOf ?? wordId)
}

export { LEECH_LAPSES } from './weak'
/** Learning steps due within this window stay in the current session. */
const SESSION_WINDOW_MS = 20 * 60 * 1000

/**
 * Legacy marker: a writing card with `tries >= FIRST_TRIES` has been rated under the adaptive system
 * (lib/writing.ts), which replaced the old fixed 5-tries -> guided -> blind machine. lib/masteryBackfill.ts mirrors it.
 */
export const FIRST_TRIES = 5

/**
 * The writing fields of a card after it is graded. Every completed write (guided or blank) is one rating;
 * the blank-square decision comes from the per-character profiles, not from these fields. They are kept
 * consistent for old data and backups: `tries` is at least FIRST_TRIES, `struggle` accumulates
 * (0 per Good, 1 per Hard, 2 per Again, capped), `guidedLeft` is the reliable guided reps still needed
 * across the word's characters (0 = all ready or unguided).
 */
export function writingProgress(card: StudyCard, grade: Grade, guidedLeft: number): Pick<StudyCard, 'tries' | 'struggle' | 'guidedLeft'> {
  const struggle = Math.min(99, (card.struggle ?? 0) + (grade === Rating.Good || grade === Rating.Easy ? 0 : grade === Rating.Hard ? 1 : 2))
  return { tries: Math.max(card.tries ?? 0, FIRST_TRIES), struggle, guidedLeft: Math.max(0, guidedLeft) }
}

export type { Exercise } from './exercises'

/**
 * Words in the lessons the student has ticked. A word repeated in a later
 * lesson (和 in Book 1 Lessons 3 and 6) counts for both, since they share cards.
 */
export function activeWordIds(): Set<string> {
  const { activeLessons } = getSettings()
  return new Set(WORDS.filter((w) => activeLessons.includes(`${w.book}-${w.lesson}`)).map((w) => w.repeatOf ?? w.id))
}

export function newCard(wordId: string, skill: Skill, now: Date): StudyCard {
  return { ...createEmptyCard(now), id: `${wordId}:${skill}`, wordId, skill, introduced: today(now) }
}

/**
 * Adds today's new flashcards: follow-up skills (recall, listening) for words
 * the student already recognizes, then new words from the active lessons up
 * to the daily limit.
 */
export async function introduceFlashcards(now = new Date()): Promise<void> {
  const all = await db.cards.toArray()
  const have = new Set(all.map((c) => c.id))
  const additions: StudyCard[] = []
  const { newPerDay } = getSettings()
  const active = activeWordIds()
  const day = today(now)

  // Follow-up skills start the day after a word is first recognized,
  // with their own daily limit so they don't crowd out new words.
  let followUps = newPerDay - all.filter((c) => c.skill !== 'recognition' && c.introduced === day).length
  for (const c of all) {
    if (followUps <= 0) break
    if (c.skill !== 'recognition' || c.state !== State.Review || c.introduced === day || !active.has(c.wordId)) continue
    for (const skill of ['recall', 'listening'] as const) {
      if (followUps > 0 && !have.has(`${c.wordId}:${skill}`)) {
        additions.push(newCard(c.wordId, skill, now))
        followUps--
      }
    }
  }

  const introducedToday = new Set(
    all.filter((c) => c.skill === 'recognition' && c.introduced === day).map((c) => c.wordId),
  ).size
  let remaining = newPerDay - introducedToday
  for (const w of STUDY_WORDS) {
    if (remaining <= 0) break
    if (!active.has(w.id)) continue
    if (have.has(`${w.id}:recognition`)) continue
    additions.push(newCard(w.id, 'recognition', now))
    remaining--
  }

  if (additions.length) await db.cards.bulkPut(additions)
}

/**
 * The end of the current local calendar day (next local midnight; DST-safe because it is built from
 * calendar fields). Review-state cards due before this count as due today, so the day's review pile is
 * fixed when the day starts and only shrinks as it is worked through, instead of growing as the clock
 * passes each card's time of day.
 */
export function dueCutoff(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
}

/**
 * Whether a card is due today. New cards and learning/relearning steps are due once their time arrives
 * (they are minutes away and stay session-based); long-term Review cards are due if due before tonight's midnight.
 * Every due count and selection goes through this so the UI never disagrees with what a session serves.
 */
export function isDue(card: Pick<StudyCard, 'state' | 'due'>, now: Date = new Date()): boolean {
  const due = +new Date(card.due)
  if (card.state === State.Review) return due < +dueCutoff(now)
  return due <= +now
}

/** Cards due today in the ticked lessons: reviews first (most overdue first), then new cards in lesson order. */
export async function dueCards(skills: Skill[], now = new Date()): Promise<StudyCard[]> {
  const active = activeWordIds()
  const due = (await db.cards.where('due').below(dueCutoff(now)).toArray()).filter((c) => isDue(c, now) && skills.includes(c.skill) && active.has(c.wordId))
  const reviews = due.filter((c) => c.state !== State.New).sort((a, b) => +a.due - +b.due)
  const fresh = due.filter((c) => c.state === State.New)
  const order = new Map(STUDY_WORDS.map((w, i) => [w.id, i]))
  fresh.sort((a, b) => order.get(a.wordId)! - order.get(b.wordId)! || a.skill.localeCompare(b.skill))
  return [...reviews, ...fresh]
}

/** One mixed review session's size. */
export const DUE_SESSION_SIZE = 30

const EVERY_SKILL: Skill[] = ['recognition', 'recall', 'listening', 'pinyin', 'meaning', 'speaking', 'writing']

/** The cards a mixed review takes: reviews only (never New), most overdue first, at most `limit`. */
export function pickDueReviews(cards: StudyCard[], limit = DUE_SESSION_SIZE): StudyCard[] {
  return cards.filter((c) => c.state !== State.New).sort((a, b) => +a.due - +b.due).slice(0, limit)
}

/**
 * Every review due now across all skills in the ticked lessons (the same set the exercise rows
 * and the daily goal count), most overdue first. `limit` caps one session; pass Infinity to count.
 */
export async function dueAll(now = new Date(), limit = DUE_SESSION_SIZE): Promise<StudyCard[]> {
  return pickDueReviews(await dueCards(EVERY_SKILL, now), limit)
}

/** Words from the active lessons that can start this exercise today. */
async function newWordsFor(skill: Skill, now: Date): Promise<string[]> {
  const { newPerDay } = getSettings()
  const active = activeWordIds()
  const cards = await db.cards.where('skill').equals(skill).toArray()
  const have = new Set(cards.map((c) => c.wordId))
  const introducedToday = cards.filter((c) => c.introduced === today(now)).length
  return STUDY_WORDS
    .filter((w) => active.has(w.id) && !have.has(w.id))
    .slice(0, Math.max(0, newPerDay - introducedToday))
    .map((w) => w.id)
}

export interface ExerciseSummary { reviews: number; fresh: number }

/** How many reviews and new words an exercise has waiting. */
export async function exerciseSummary(exercise: Exercise, now = new Date()): Promise<ExerciseSummary> {
  if (exercise === 'flashcards') await introduceFlashcards(now)
  const due = await dueCards(skillsFor(exercise), now)
  const fresh = due.filter((c) => c.state === State.New).length
  const waiting = exercise === 'flashcards' ? 0 : (await newWordsFor(exercise, now)).length
  return { reviews: due.length - fresh, fresh: fresh + waiting }
}

/** Starts today's session for an exercise, introducing its new words. */
export async function startExercise(exercise: Exercise, now = new Date()): Promise<StudyCard[]> {
  if (exercise === 'flashcards') {
    await introduceFlashcards(now)
  } else {
    const ids = await newWordsFor(exercise, now)
    await db.cards.bulkPut(ids.map((id) => newCard(id, exercise, now)))
  }
  return dueCards(skillsFor(exercise), now)
}

/** The card each exercise starts a word on (flashcards start with recognition). */
const firstSkill = (exercise: Exercise): Skill => (exercise === 'flashcards' ? 'recognition' : exercise)

/**
 * Extra practice beyond the daily plan: new words from the active lessons
 * first (ignoring the daily limit), then the cards most likely to be
 * forgotten, reviewed early. Returns up to `count` cards.
 */
export async function practiceMore(exercise: Exercise, count = 10, now = new Date()): Promise<StudyCard[]> {
  const skill = firstSkill(exercise)
  const skills = skillsFor(exercise)
  const active = activeWordIds()
  // Only the ticked lessons' words.
  const existing = (await db.cards.toArray()).filter((c) => skills.includes(c.skill) && active.has(c.wordId))
  const started = new Set(existing.filter((c) => c.skill === skill).map((c) => c.wordId))

  const fresh = STUDY_WORDS
    .filter((w) => active.has(w.id) && !started.has(w.id))
    .slice(0, count)
    .map((w) => newCard(w.id, skill, now))
  if (fresh.length) await db.cards.bulkPut(fresh)

  // Then early reviews, so a drill can always be repeated: words most likely
  // to be forgotten first, and words just answered correctly last (the ones
  // practiced longest ago first, so repeated drills cycle through the lessons).
  const lastSeen = (c: StudyCard) => (c.last_review ? +new Date(c.last_review) : 0)
  const recentlyRight = (c: StudyCard) => c.state === State.Review && +now - lastSeen(c) < RECENTLY_RIGHT_MS
  const pool = existing
  const review = [
    ...pool.filter((c) => !recentlyRight(c)).sort((a, b) => retrievability(a, now) - retrievability(b, now)),
    ...pool.filter(recentlyRight).sort((a, b) => lastSeen(a) - lastSeen(b)),
  ].slice(0, count - fresh.length)
  return [...fresh, ...review]
}

/** Every word of a lesson in one exercise, starting any words not yet begun. */
export async function lessonPractice(wordIds: string[], exercise: Exercise, now = new Date()): Promise<StudyCard[]> {
  const skill = firstSkill(exercise)
  const skills = skillsFor(exercise)
  const ids = [...new Set(wordIds)]
  const have = await db.cards.where('wordId').anyOf(ids).toArray()
  const started = new Set(have.filter((c) => c.skill === skill).map((c) => c.wordId))
  const fresh = ids.filter((id) => !started.has(id)).map((id) => newCard(id, skill, now))
  if (fresh.length) await db.cards.bulkPut(fresh)
  const cards = [...have.filter((c) => skills.includes(c.skill)), ...fresh]
  const order = new Map(ids.map((id, i) => [id, i]))
  return cards.sort((a, b) => order.get(a.wordId)! - order.get(b.wordId)! || a.skill.localeCompare(b.skill))
}

export function retrievability(card: StudyCard, now = new Date()): number {
  if (card.state === State.New) return 0
  return scheduler.get_retrievability(card, now, false)
}

/** Misses within this long push a weak card up the list (worst first). */
const RECENT_MISS_MS = 14 * 24 * 60 * 60 * 1000

export interface WeakEntry {
  card: StudyCard
  reason: WeakReason
  /** The "weak word" tag shows on it (lib/weak.ts showsWeakTag). */
  tagged: boolean
}

/**
 * The student's weak cards in the ticked lessons (lib/weak.ts: missed and not yet answered right on enough days since,
 * or likely to be forgotten now), worst first, at most `limit`. One indexed read of the last HISTORY_DAYS of reviews.
 */
export async function weakEntries(limit = 20, now = new Date()): Promise<WeakEntry[]> {
  const active = activeWordIds()
  const cards = (await db.cards.toArray()).filter((c) => c.state !== State.New && active.has(c.wordId))
  const ids = new Set(cards.map((c) => c.id))
  const history = new Map<string, ReviewEntry[]>()
  const recentMisses = new Map<string, number>()
  const recentFrom = +now - RECENT_MISS_MS
  await db.reviews.where('reviewedAt').between(new Date(+now - HISTORY_DAYS * 86_400_000), now, true, true).each((r) => {
    if (!ids.has(r.cardId)) return
    const list = history.get(r.cardId)
    if (list) list.push(r)
    else history.set(r.cardId, [r])
    if (r.rating === Rating.Again && +new Date(r.reviewedAt) >= recentFrom) recentMisses.set(r.cardId, (recentMisses.get(r.cardId) ?? 0) + 1)
  })

  const out: (WeakEntry & { score: number })[] = []
  for (const card of cards) {
    const r = retrievability(card, now)
    const reason = weakReason(card, r, sinceLastMiss(history.get(card.id) ?? []))
    if (!reason) continue
    out.push({ card, reason, tagged: showsWeakTag(card, reason), score: r - 0.1 * (card.lapses + (recentMisses.get(card.id) ?? 0)) })
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit).map(({ card, reason, tagged }) => ({ card, reason, tagged }))
}

/** The weak cards only (see weakEntries). */
export async function weakCards(limit = 20, now = new Date()): Promise<StudyCard[]> {
  return (await weakEntries(limit, now)).map((e) => e.card)
}

/** Whether a card shows the "weak word" tag now (its own review history, read by the cardId index). */
export async function hasWeakTag(card: StudyCard, now = new Date()): Promise<boolean> {
  if (card.lapses < TAG_MIN_LAPSES) return false
  const reviews = await db.reviews.where('cardId').equals(card.id).toArray()
  return showsWeakTag(card, weakReason(card, retrievability(card, now), sinceLastMiss(reviews.filter((r) => +new Date(r.reviewedAt) >= +now - HISTORY_DAYS * 86_400_000))))
}

/** Which mastery evidence a correct answer on a card skill is. Writing advances through the write step instead. */
const SKILL_TIER: Partial<Record<Skill, EvidenceTier>> = {
  recognition: 'recognition', pinyin: 'recognition', meaning: 'recognition',
  recall: 'recall', listening: 'recall', speaking: 'recall',
}

export interface RateOptions {
  /**
   * The answer was a speaking score below the pass mark that earned partial credit (lib/speech/score.ts). The card is
   * scheduled by its grade (Hard) as usual, but the answer is not mastery evidence: only a pass moves a word up.
   */
  partialCredit?: boolean
}

/**
 * Rates a card. Review XP (xp/award.ts) is credited in the same transaction unless `award` is
 * false (guided lessons pay their own XP for the answer). XP problems never fail the answer.
 */
export async function rate(card: StudyCard, grade: Grade, durationMs: number, now = new Date(), award = true, opts: RateOptions = {}) {
  const { card: next } = scheduler.next(card, now, grade)
  const updated: StudyCard = { ...card, ...next }
  if (card.skill === 'writing') {
    let left = 0
    try {
      const w = WORDS_BY_ID.get(card.wordId)
      if (w) left = await guidedLeftFor([...writtenForm(w)].filter((c) => /[㐀-鿿]/.test(c)))
    } catch { /* best effort */ }
    Object.assign(updated, writingProgress(card, grade, left))
  }
  let credited = 0
  await db.transaction('rw', db.cards, db.reviews, db.days, async () => {
    await db.cards.put(updated)
    let xp = 0
    if (award) { try { xp = await reviewXpFor(card, grade, now) } catch { /* best effort */ } }
    await db.reviews.add({ cardId: card.id, rating: grade, stateBefore: card.state, reviewedAt: now, durationMs })
    await recordAnswer(card.skill, now)
    if (xp > 0) credited = await creditInTransaction('review', xp, now, xpLessonOfWordId(card.wordId))
  })
  if (credited !== 0) notifyXpChanged()
  const tier = SKILL_TIER[card.skill]
  if (tier && grade !== Rating.Again && !opts.partialCredit) {
    try { await recordEvidence(card.wordId, tier, true, now, { fsrsIntervalDays: updated.scheduled_days }) } catch { /* best effort */ }
  }
  return updated
}

/** Whether a just-rated card should come back later in the same session. */
export function staysInSession(card: StudyCard, now = new Date()): boolean {
  return +card.due - +now <= SESSION_WINDOW_MS
}

/** The card's right-in-a-row count in this session after one answer: Again → 0, partial credit → unchanged, else +1. */
export function sessionRightStreak(prev: number, grade: Grade, partialCredit = false): number {
  if (grade === Rating.Again) return 0
  return partialCredit ? prev : prev + 1
}

/**
 * Whether a just-rated card comes back later in this session: its due is within the session window AND it has not
 * been answered right MAX_CORRECT_PER_SESSION times in a row (`streak`, from sessionRightStreak).
 */
export function comesBackInSession(card: StudyCard, streak: number, now = new Date()): boolean {
  return staysInSession(card, now) && streak < MAX_CORRECT_PER_SESSION
}

export function previewIntervals(card: StudyCard, now = new Date()): Record<Grade, string> {
  const preview = scheduler.repeat(card, now)
  const out = {} as Record<Grade, string>
  for (const g of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as Grade[]) {
    out[g] = formatInterval(+preview[g].card.due - +now)
  }
  return out
}

/** How long until a card comes back if it's graded `grade` now (ms). */
export function nextReviewIn(card: StudyCard, grade: Grade, now = new Date()): number {
  return +scheduler.next(card, now, grade).card.due - +now
}

export function formatInterval(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000))
  if (min < 60) return `${min}m`
  const h = Math.round(min / 60)
  if (h < 24) return `${h}h`
  const d = Math.round(h / 24)
  if (d < 31) return `${d}d`
  const mo = Math.round(d / 30)
  if (mo < 12) return `${mo}mo`
  return `${(d / 365).toFixed(1)}y`
}
