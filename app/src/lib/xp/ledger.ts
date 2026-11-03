// XP persistence. Lifetime XP is the sum of days.xp (never lessons.xpTotal, which would double count).
// Writers dispatch XP_CHANGED_EVENT after their transaction commits; XP is best effort and must never
// break the answer path.
import { useEffect, useState } from 'react'
import { Rating, State, type Grade } from 'ts-fsrs'
import { db, today, type StudyCard, type XpSource } from '../db'
import { emptyDay } from '../progress'
import { creditXp, practiceXp, reviewXp } from './award'
import { XP_CHANGED_EVENT, notifyXpChanged } from './events'

export { XP_CHANGED_EVENT, notifyXpChanged }

/** Sum of every day's XP. */
export async function getLifetimeXp(): Promise<number> {
  let total = 0
  await db.days.each((d) => { total += d.xp ?? 0 })
  return total
}

/** XP earned on the local day of `now` (includes the goal cheer). */
export async function todayXp(now = new Date()): Promise<number> {
  return (await db.days.get(today(now)))?.xp ?? 0
}

/** Lifetime XP, loaded on mount and refreshed on XP_CHANGED_EVENT. null until the first load. */
export function useLifetimeXp(): number | null {
  const [xp, setXp] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    const load = () => { getLifetimeXp().then((v) => { if (live) setXp(v) }).catch(() => {}) }
    load()
    window.addEventListener(XP_CHANGED_EVENT, load)
    return () => { live = false; window.removeEventListener(XP_CHANGED_EVENT, load) }
  }, [])
  return xp
}

/**
 * Adds XP to the day of `now` (the quiet cap applies) in its own transaction, then notifies.
 * Returns the XP actually credited; 0 on any failure.
 */
export async function recordXp(source: XpSource, amount: number, now = new Date(), lessonId?: string | null): Promise<number> {
  let credited = 0
  try {
    const date = today(now)
    await db.transaction('rw', db.days, async () => {
      const day = (await db.days.get(date)) ?? emptyDay(date)
      credited = creditXp(day, source, amount, lessonId)
      if (credited !== 0) await db.days.put(day)
    })
  } catch { return 0 }
  if (credited !== 0) notifyXpChanged()
  return credited
}

/**
 * Review XP for answering `card` with `grade` (call inside rate()'s transaction, before the review
 * is added): only a card that is due and not New earns a review payment; others earn the smaller practice payment; a card is paid at most once per local day.
 */
export async function reviewXpFor(card: StudyCard, grade: Grade, now: Date): Promise<number> {
  const base = reviewXp({ rating: grade, stateBefore: card.state, due: +card.due <= +now, scheduledDays: card.scheduled_days })
  // Not due, or a New card: a small practice payment instead, so extra flashcard sessions still earn.
  const isReview = card.state !== State.New && +card.due <= +now
  const amount = base > 0 ? base : isReview ? 0 : practiceXp(grade)
  if (amount <= 0) return 0
  const date = today(now)
  const earlier = await db.reviews.where('cardId').equals(card.id).filter((r) => today(r.reviewedAt) === date).toArray()
  // One payment per card per local day (the taper): any earlier non-Again answer today, due or practice, used it up.
  const paid = earlier.some((r) => r.rating === Rating.Hard || r.rating === Rating.Good || r.rating === Rating.Easy)
  return paid ? 0 : amount
}

/** Credits already-computed XP to a day inside an open transaction on db.days. Swallows errors. Returns credited XP. */
export async function creditInTransaction(source: XpSource, amount: number, now: Date, lessonId?: string | null): Promise<number> {
  try {
    if (!(amount > 0)) return 0
    const date = today(now)
    const day = (await db.days.get(date)) ?? emptyDay(date)
    const credited = creditXp(day, source, amount, lessonId)
    if (credited !== 0) await db.days.put(day)
    return credited
  } catch { return 0 }
}
