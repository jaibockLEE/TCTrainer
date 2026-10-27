// The text of the reminder and weekly notifications, written on the device
// from its own records when the server's signal arrives (see sw.ts). Free of
// the word list and settings so the service worker can use it.
import { State } from 'ts-fsrs'
import { today, type DayRecord, type ReviewEntry } from './db'
import { addDays, dayCounts, streaks } from './streak'

export interface NotificationText { title: string; body: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
/** Same choice all day, a different one on different days. */
const pick = <T,>(options: T[], date: string) => options[[...date].reduce((h, c) => h + c.charCodeAt(0), 0) % options.length]

export function dailyReminder(days: DayRecord[], now: Date): NotificationText {
  const date = today(now)
  const counted = new Set(days.filter(dayCounts).map((d) => d.date))
  const { streak, freezes } = streaks(counted, date)
  if (counted.has(date)) {
    // The goal is done: nothing to nudge, so cheer instead.
    return {
      title: pick([`Goal done ✓ ${plural(streak, 'day')} strong 🔥`, 'Nice work today ✓', 'You showed up today ✓'], date),
      body: pick([
        `Your ${streak}-day streak is safe. See you tomorrow!`,
        'Today’s goal is done, and your words are stickier for it. Rest up!',
        'Every session adds up. Enjoy the rest of your day!',
      ], date),
    }
  }
  if (streak > 0) {
    return {
      title: pick([`Keep your ${streak}-day streak going 🔥`, `Day ${streak + 1} is waiting 🔥`, `Your ${streak}-day streak needs you 🔥`], date),
      body: pick([
        'Finish today’s goal: a few minutes of review keeps your words fresh.',
        'Your due reviews are ready. Short and often is how words stick.',
        'A quick session now keeps today’s words from slipping away.',
      ], date) + (freezes > 0 ? ' (A streak freeze is saved if you need it.)' : ''),
    }
  }
  return {
    title: pick(['Time for today’s Mandarin', 'Ready for a few minutes of Mandarin?', 'Your words are waiting'], date),
    body: 'Finish today’s goal to start a streak.',
  }
}

interface WeekNumbers { answers: number; right: number; newWords: number; daysComplete: number }

function weekNumbers(reviews: ReviewEntry[], counted: Set<string>, from: Date, to: Date, lastDate: string): WeekNumbers {
  const inWeek = reviews.filter((r) => +r.reviewedAt >= +from && +r.reviewedAt < +to)
  const newWords = new Set(inWeek.filter((r) => r.stateBefore === State.New && r.rating !== 1).map((r) => r.cardId.split(':')[0]))
  let daysComplete = 0
  for (let i = 0; i < 7; i++) if (counted.has(addDays(lastDate, -i))) daysComplete++
  return { answers: inWeek.length, right: inWeek.filter((r) => r.rating !== 1).length, newWords: newWords.size, daysComplete }
}

/** The Sunday summary: this week's practice, and what improved since last week. */
export function weeklySummary(reviews: ReviewEntry[], days: DayRecord[], now: Date): NotificationText {
  const date = today(now)
  const counted = new Set(days.filter(dayCounts).map((d) => d.date))
  const { streak } = streaks(counted, date)
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const mid = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 7)
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 14)
  const week = weekNumbers(reviews, counted, mid, end, date)
  const last = weekNumbers(reviews, counted, start, mid, addDays(date, -7))

  if (!week.answers) {
    return { title: 'Your week in Mandarin', body: 'No practice this week. A few minutes today gets you going again.' }
  }
  const accuracy = Math.round((week.right / week.answers) * 100)
  const lastAccuracy = last.answers ? Math.round((last.right / last.answers) * 100) : null
  const parts = [
    `${week.daysComplete} of 7 days complete`,
    plural(week.answers, 'answer') + ` (${accuracy}% right)`,
  ]
  if (week.newWords) parts.push(plural(week.newWords, 'new word'))

  // The biggest improvement over last week, if there was one.
  let highlight = ''
  if (lastAccuracy !== null && accuracy - lastAccuracy >= 3) highlight = `Accuracy up from ${lastAccuracy}% to ${accuracy}%.`
  else if (week.daysComplete > last.daysComplete) highlight = `${plural(week.daysComplete - last.daysComplete, 'more day')} complete than last week.`
  else if (last.answers && week.answers >= last.answers * 1.2) highlight = `${week.answers - last.answers} more answers than last week.`

  return {
    title: streak > 1 ? `Your week in Mandarin 🔥 ${streak}-day streak` : 'Your week in Mandarin',
    body: `${parts.join(' · ')}.${highlight ? ` ${highlight}` : ''}`,
  }
}
