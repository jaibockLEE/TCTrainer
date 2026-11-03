// Pure logic behind the Friends screen (no React, no network), so it can be unit-tested.
import type { BoardData, BoardFailure, BoardMe, BoardRow, BoardView } from '../lib/leaderboard'

export const CODE_LENGTH = 8
export const TOP_N = 10
export const WEEKS_BACK = 8
const DAY = 86_400_000

/** Calm, constant copy for every failure. Nothing here blames the learner. */
export function failureCopy(kind: BoardFailure | null): string {
  switch (kind) {
    case null: return ''
    case 'network': return "Couldn't reach the server. Check your connection and try again."
    case 'rate': return 'Too many tries, wait a little and try again.'
    case 'unavailable': return "Friends isn't available right now. Please try again later."
    case 'unauthorised': return 'Your session ended. Sign in again to use Friends.'
    case 'bad_code': return 'That code did not work. Check it and try again.'
    case 'full': return 'That group is full.'
    case 'limit': return 'You are already in as many groups as you can be in.'
    case 'off': return "Friends isn't switched on."
    case 'forbidden': return "You can't do that in this group."
    case 'bad_request': return 'That was not accepted. Try a different name.'
    default: return 'Something went wrong. Please try again.'
  }
}

/** Join codes are forgiving: any case, spaces and dashes are dropped, 8 characters at most. */
export function normaliseCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH)
}
export const codeComplete = (s: string) => normaliseCode(s).length === CODE_LENGTH
/** "ABCD EFGH" for reading a code aloud or copying it by eye. */
export const showCode = (c: string) => (c.length > 4 ? `${c.slice(0, 4)} ${c.slice(4)}` : c)

/** Whole-name checks that mirror the server's shape rules loosely; the server has the final say. */
export function cleanName(s: string): string {
  return s.normalize('NFKC').replace(/\s+/gu, ' ').trim()
}
export function nameProblem(s: string, max: number): string {
  const v = cleanName(s)
  const n = Array.from(v).length
  if (n < 2) return 'Use at least 2 characters.'
  if (n > max) return `Use ${max} characters or fewer.`
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*$/u.test(v)) return 'Use letters, numbers and spaces only.'
  return ''
}

// ---- weeks --------------------------------------------------------------------------------------

const ymd = (d: Date) => d.toISOString().slice(0, 10)
/** The current UTC Monday (YYYY-MM-DD): the server's week boundary. */
export function currentWeekUtc(now: number): string {
  const d = new Date(now)
  const dow = (d.getUTCDay() + 6) % 7
  return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY))
}
export function addDays(date: string, n: number): string {
  return ymd(new Date(Date.parse(date + 'T00:00:00Z') + n * DAY))
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "27 Oct" */
export function shortDate(date: string): string {
  const d = new Date(Date.parse(date + 'T00:00:00Z'))
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

export interface WeekChoice { start: string | null; label: string }
/** This week, last week, then earlier weeks up to 8 back. `start: null` means "the server's current week". */
export function weekChoices(now: number): WeekChoice[] {
  const cur = currentWeekUtc(now)
  const out: WeekChoice[] = [{ start: null, label: 'This week' }]
  for (let i = 1; i <= WEEKS_BACK; i++) {
    const start = addDays(cur, -7 * i)
    out.push({ start, label: i === 1 ? 'Last week' : `Week of ${shortDate(start)}` })
  }
  return out
}
export function isCurrentWeek(week: string | null, now: number): boolean {
  return week === null || week === currentWeekUtc(now)
}

// ---- times --------------------------------------------------------------------------------------

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago". */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.floor(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}
/** The "as of" label under the table; offline it reads "Last updated 3 hours ago". */
export function asOfText(generatedAt: number, now: number, offline: boolean): string {
  if (!generatedAt) return ''
  return offline ? `Last updated ${agoText(generatedAt, now)}` : `As of ${agoText(generatedAt, now)}`
}

// ---- board rows ---------------------------------------------------------------------------------

export type Segment = { type: 'row'; row: BoardRow } | { type: 'gap' }

/**
 * Top rows, then (when the learner is further down) a separator and their neighbours. The server sends the top
 * 10 plus the row above, the row itself and the row below. A separator is only drawn when those are not simply the
 * next ranks, so "11th place" is not cut off from the top 10 by a pointless gap.
 */
export function segmentRows(rows: BoardRow[]): Segment[] {
  const out: Segment[] = []
  rows.forEach((row, i) => {
    if (i === TOP_N) {
      const prev = rows[i - 1]!
      const contiguous = row.rank !== undefined && prev.rank !== undefined && row.rank === prev.rank + 1
      if (!contiguous) out.push({ type: 'gap' })
    }
    out.push({ type: 'row', row })
  })
  return out
}

/** Rank as text, only when the server sent one. */
export const rankText = (r: { rank?: number }): string => (r.rank === undefined ? '' : String(r.rank))
export const daysText = (n: number) => `${n} of 7`
export const metricOf = (r: BoardRow, view: BoardView) => (view === 'steady' ? r.activeDays : r.xp)
export const xpText = (n: number) => `${n.toLocaleString('en-US')} XP`

export function weekHeadline(week: string, now: number): string {
  if (isCurrentWeek(week, now)) return 'This week'
  return week === addDays(currentWeekUtc(now), -7) ? 'Last week' : `Week of ${shortDate(week)}`
}

/** The supportive sentence above the table. Never mentions losing, falling or time left. */
export function supportLine(board: BoardData, now: number): string {
  const me = board.me
  if (!isCurrentWeek(board.week, now)) {
    const label = board.week === addDays(currentWeekUtc(now), -7) ? 'Last week' : `In the week of ${shortDate(board.week)}`
    return `${label} you earned ${me.xp.toLocaleString('en-US')} XP and practised on ${me.activeDays} of 7 days.`
  }
  if (me.xp === 0 && me.activeDays === 0) return 'Everyone starts the week at zero. One short practice puts you on the board.'
  return `This week you have earned ${me.xp.toLocaleString('en-US')} XP and practised on ${me.activeDays} of 7 days.`
}

/** What to say about the learner's own position, or why there is none. Neutral when they are not listed. */
export function positionLine(board: BoardData): string {
  const me = board.me
  if (!me.visible) return 'You are hidden from your group right now.'
  if (!me.showRank) return 'Your rank is hidden. Only you can see your own score.'
  if (!board.rows.some((r) => r.isMe)) return 'You are not shown on this board right now. Your own score is above.'
  if (me.rank === undefined) return ''
  const shown = board.group.shownCount
  return shown === undefined || shown === board.group.memberCount
    ? `You are number ${me.rank} of ${board.group.memberCount} in the group.`
    : `You are number ${me.rank} of ${shown} shown on the board.`
}

/** Rows sorted for display are already ordered by the server; this only confirms there is something to draw. */
export const hasRows = (b: BoardData | null) => !!b && b.rows.length > 0

// ---- screens ------------------------------------------------------------------------------------

export type Screen = 'loading' | 'unavailable' | 'intro' | 'groups' | 'board'
/** Which screen the learner is on, from what /me says. */
export function screenFor(me: BoardMe | null, ready: boolean): Screen {
  if (!me) return ready ? 'unavailable' : 'loading'
  if (me.groups.length === 0) return me.profile.visible ? 'groups' : 'intro'
  return 'board'
}
export const canAddGroup = (me: BoardMe) => me.groups.length < me.limits.maxGroups

/** The "Friends" tab shows only with the flag on AND a signed-in learner. */
export function showFriendsTab(leaderboardFlag: boolean, status: string): boolean {
  return leaderboardFlag && status === 'signed-in'
}

// ---- being shown on the board ----------------------------------------------------------------------

/** The label next to the "Show me" tick box, shown before the learner confirms a join. */
export function showMeLabel(nickname: string, avatar: string): string {
  const who = [nickname, avatar].filter(Boolean).join(' ')
  return `Show me on this group's board${who ? ` as ${who}` : ''} (your email is never shown).`
}
export const SHOW_ME_HELP = 'You can hide yourself any time in Friends → Settings.'

/** "5 members, 3 shown on the board". Counts only: nobody who is hidden is named. */
export function membersLine(memberCount: number, shownCount?: number): string {
  const members = `${memberCount} ${memberCount === 1 ? 'member' : 'members'}`
  return shownCount === undefined ? members : `${members}, ${shownCount} shown on the board`
}

export const HIDDEN_CARD_KEY = 'tctrainer.friends.hiddenCard'
/** A small key/value store (localStorage-shaped) so the dismissal logic can be tested. */
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

/**
 * The one-time card for a member who is in a group but hidden. It is offered while they are hidden and have not yet
 * answered on this device; answering either way means it is not shown again.
 */
export function shouldOfferShowMe(me: BoardMe | null, store: KV | null): boolean {
  if (!me || me.groups.length === 0 || me.profile.visible) return false
  try { return store?.getItem(HIDDEN_CARD_KEY) !== 'done' } catch { return true }
}
export function rememberShowMeAnswer(store: KV | null): void {
  try { store?.setItem(HIDDEN_CARD_KEY, 'done') } catch { /* storage unavailable: it may show once more */ }
}
