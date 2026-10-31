import { createEmptyCard, fsrs, Rating, State, type Grade } from 'ts-fsrs'
import { db, today, type Skill, type StudyCard } from './db'
import { getSettings } from './settings'
import { skillsFor, type Exercise } from './exercises'
import { recordAnswer } from './progress'
import { creditInTransaction, reviewXpFor } from './xp/ledger'
import { notifyXpChanged } from './xp/events'
import { STUDY_WORDS, WORDS } from './vocab'
import { recordEvidence, type EvidenceTier } from './mastery'

/**
 * One short learning step: a new word answered correctly is learned straight
 * away (next review in about two days); a missed word comes back a minute
 * later until it's answered correctly. A learned word that's forgotten comes
 * back after 10 minutes.
 */
export const scheduler = fsrs({ enable_fuzz: true, request_retention: 0.9, learning_steps: ['1m'], relearning_steps: ['10m'] })

/** A card answered correctly this many times in one session doesn't come back in it. */
export const MAX_CORRECT_PER_SESSION = 3
/** Extra practice serves words answered correctly within this long after all the others. */
const RECENTLY_RIGHT_MS = 60 * 60 * 1000

/** Cards forgotten this many times are flagged as leeches. */
export const LEECH_LAPSES = 6
/** Learning steps due within this window stay in the current session. */
const SESSION_WINDOW_MS = 20 * 60 * 1000

/** A new word is first tried unguided this many times; how those go decides how much guided tracing follows. */
export const FIRST_TRIES = 5
/** Guided traces added back when a word that was done with its guide is then written badly from memory. */
const RELAPSE_TRACES = 2

export type WritingStage = 'try' | 'guided' | 'blind'

/**
 * Where a writing card is: its first unguided tries, guided tracing over an
 * outline, or writing from memory. Cards from before tries were counted
 * are past the first tries unless still new.
 */
export function writingStage(card: StudyCard): WritingStage {
  const tries = card.tries ?? (card.state === State.New ? 0 : FIRST_TRIES)
  if (tries < FIRST_TRIES) return 'try'
  return (card.guidedLeft ?? 0) > 0 ? 'guided' : 'blind'
}

/** Guided traces to schedule after the first tries: none for a word that went well, more the harder it was. */
export function guidedTracesFor(struggle: number): number {
  if (struggle <= 2) return 0
  if (struggle <= 5) return 2
  if (struggle <= 8) return 4
  return 6
}

/** The writing fields of a card after it is graded. */
function writingProgress(card: StudyCard, grade: Grade): Pick<StudyCard, 'tries' | 'struggle' | 'guidedLeft'> {
  const stage = writingStage(card)
  const tries = card.tries ?? (stage === 'try' ? 0 : FIRST_TRIES)
  const struggle = card.struggle ?? 0
  const guidedLeft = card.guidedLeft ?? 0
  if (stage === 'try') {
    const total = struggle + (grade === Rating.Good ? 0 : grade === Rating.Hard ? 1 : 2)
    return { tries: tries + 1, struggle: total, guidedLeft: tries + 1 >= FIRST_TRIES ? guidedTracesFor(total) : 0 }
  }
  if (stage === 'guided') return { tries, struggle, guidedLeft: guidedLeft - 1 }
  return { tries, struggle, guidedLeft: grade === Rating.Again ? RELAPSE_TRACES : 0 }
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

/** Cards due now in the ticked lessons: reviews first (most overdue first), then new cards in lesson order. */
export async function dueCards(skills: Skill[], now = new Date()): Promise<StudyCard[]> {
  const active = activeWordIds()
  const due = (await db.cards.where('due').belowOrEqual(now).toArray()).filter((c) => skills.includes(c.skill) && active.has(c.wordId))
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

/** How far back a missed answer still marks a card as weak. */
const RECENT_MISS_MS = 14 * 24 * 60 * 60 * 1000

/**
 * The student's weakest cards in the ticked lessons: ones they've forgotten before, missed
 * recently, or are most likely to forget now. Worst first.
 */
export async function weakCards(limit = 20, now = new Date()): Promise<StudyCard[]> {
  const active = activeWordIds()
  const cards = (await db.cards.toArray()).filter((c) => c.state !== State.New && active.has(c.wordId))
  const recent = await db.reviews.where('reviewedAt').above(new Date(+now - RECENT_MISS_MS)).toArray()
  const misses = new Map<string, number>()
  for (const r of recent) if (r.rating === Rating.Again) misses.set(r.cardId, (misses.get(r.cardId) ?? 0) + 1)

  const score = (c: StudyCard) => retrievability(c, now) - 0.1 * (c.lapses + (misses.get(c.id) ?? 0))
  return cards
    .filter((c) => c.lapses > 0 || misses.has(c.id) || retrievability(c, now) < 0.85)
    .sort((a, b) => score(a) - score(b))
    .slice(0, limit)
}

/** Which mastery evidence a correct answer on a card skill is. Writing advances through the write step instead. */
const SKILL_TIER: Partial<Record<Skill, EvidenceTier>> = {
  recognition: 'recognition', pinyin: 'recognition', meaning: 'recognition',
  recall: 'recall', listening: 'recall', speaking: 'recall',
}

/**
 * Rates a card. Review XP (xp/award.ts) is credited in the same transaction unless `award` is
 * false (guided lessons pay their own XP for the answer). XP problems never fail the answer.
 */
export async function rate(card: StudyCard, grade: Grade, durationMs: number, now = new Date(), award = true) {
  const { card: next } = scheduler.next(card, now, grade)
  const updated: StudyCard = { ...card, ...next }
  if (card.skill === 'writing') Object.assign(updated, writingProgress(card, grade))
  let credited = 0
  await db.transaction('rw', db.cards, db.reviews, db.days, async () => {
    await db.cards.put(updated)
    let xp = 0
    if (award) { try { xp = await reviewXpFor(card, grade, now) } catch { /* best effort */ } }
    await db.reviews.add({ cardId: card.id, rating: grade, stateBefore: card.state, reviewedAt: now, durationMs })
    await recordAnswer(card.skill, now)
    if (xp > 0) credited = await creditInTransaction('review', xp, now)
  })
  if (credited !== 0) notifyXpChanged()
  const tier = SKILL_TIER[card.skill]
  if (tier && grade !== Rating.Again) {
    try { await recordEvidence(card.wordId, tier, true, now, { fsrsIntervalDays: updated.scheduled_days }) } catch { /* best effort */ }
  }
  return updated
}

/** Whether a just-rated card should come back later in the same session. */
export function staysInSession(card: StudyCard, now = new Date()): boolean {
  return +card.due - +now <= SESSION_WINDOW_MS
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
