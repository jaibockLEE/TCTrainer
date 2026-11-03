import { describe, expect, it } from 'vitest'
import type { BoardData, BoardMe, BoardRow } from '../lib/leaderboard'
import {
  addDays, agoText, asOfText, canAddGroup, cleanName, codeComplete, currentWeekUtc, failureCopy, nameProblem, normaliseCode, positionLine,
  SHOW_ME_HELP, membersLine, rememberShowMeAnswer, shouldOfferShowMe, showMeLabel,
  rankText, screenFor, segmentRows, showCode, showFriendsTab, supportLine, weekChoices, weekHeadline,
} from './leaderboardModel'

const row = (i: number, over: Partial<BoardRow> = {}): BoardRow => ({ rank: i, key: String(i).padStart(16, '0'), nickname: `N${i}`, avatar: '🦦', xp: 100 - i, activeDays: 3, isMe: false, ...over })
const NOW = Date.UTC(2026, 10, 1, 12) // Sunday 1 Nov 2026
const board = (over: Partial<BoardData> = {}): BoardData => ({
  group: { id: 'g', name: 'G', memberCount: 12 }, week: '2026-10-26', view: 'xp', generatedAt: NOW, rows: [row(1, { isMe: true })],
  me: { key: 'k', nickname: 'N1', avatar: '🦦', xp: 99, activeDays: 3, visible: true, showRank: true, rank: 1 }, ...over,
})

describe('code input', () => {
  it('uppercases, strips spaces/dashes/punctuation and caps at 8', () => {
    expect(normaliseCode(' abcd-efgh ')).toBe('ABCDEFGH')
    expect(normaliseCode('abcd efgh jkmn')).toBe('ABCDEFGH')
    expect(normaliseCode('a.b,c!')).toBe('ABC')
    expect(codeComplete('abcd efgh')).toBe(true)
    expect(codeComplete('abcd efg')).toBe(false)
    expect(showCode('ABCDEFGH')).toBe('ABCD EFGH')
    expect(showCode('ABC')).toBe('ABC')
  })
})

describe('names', () => {
  it('cleans and checks length and characters', () => {
    expect(cleanName('  Class   3B ')).toBe('Class 3B')
    expect(nameProblem('A', 20)).toMatch(/at least 2/)
    expect(nameProblem('x'.repeat(21), 20)).toMatch(/20 characters/)
    expect(nameProblem('no<>', 20)).toMatch(/letters/)
    expect(nameProblem('Class 3B', 30)).toBe('')
    expect(nameProblem('小明同學', 20)).toBe('')
  })
})

describe('weeks', () => {
  it('finds the UTC Monday', () => {
    expect(currentWeekUtc(NOW)).toBe('2026-10-26')
    expect(currentWeekUtc(Date.UTC(2026, 10, 2, 0, 0))).toBe('2026-11-02')
    expect(addDays('2026-10-26', -7)).toBe('2026-10-19')
  })
  it('offers this week, last week and up to 8 weeks back', () => {
    const c = weekChoices(NOW)
    expect(c).toHaveLength(9)
    expect(c[0]).toEqual({ start: null, label: 'This week' })
    expect(c[1]).toEqual({ start: '2026-10-19', label: 'Last week' })
    expect(c[2]!.label).toBe('Week of 12 Oct')
    expect(c[8]!.start).toBe('2026-08-31')
  })
  it('headlines', () => {
    expect(weekHeadline('2026-10-26', NOW)).toBe('This week')
    expect(weekHeadline('2026-10-19', NOW)).toBe('Last week')
    expect(weekHeadline('2026-10-05', NOW)).toBe('Week of 5 Oct')
  })
})

describe('as-of text', () => {
  it('reads naturally and says "Last updated" offline', () => {
    expect(agoText(NOW, NOW + 20_000)).toBe('just now')
    expect(agoText(NOW, NOW + 60_000)).toBe('1 minute ago')
    expect(agoText(NOW, NOW + 5 * 60_000)).toBe('5 minutes ago')
    expect(agoText(NOW, NOW + 3 * 3600_000)).toBe('3 hours ago')
    expect(agoText(NOW, NOW + 30 * 3600_000)).toBe('yesterday')
    expect(agoText(NOW, NOW + 4 * 86400_000)).toBe('4 days ago')
    expect(asOfText(NOW, NOW + 3 * 3600_000, true)).toBe('Last updated 3 hours ago')
    expect(asOfText(NOW, NOW + 3 * 3600_000, false)).toBe('As of 3 hours ago')
    expect(asOfText(0, NOW, false)).toBe('')
  })
})

describe('row segments', () => {
  it('has no separator for a short board', () => {
    expect(segmentRows([row(1), row(2), row(3)]).every((s) => s.type === 'row')).toBe(true)
  })
  it("puts one separator between the top 10 and the learner's neighbours", () => {
    const rows = [...Array.from({ length: 10 }, (_, i) => row(i + 1)), row(24), row(25, { isMe: true }), row(26)]
    const segs = segmentRows(rows)
    expect(segs.filter((s) => s.type === 'gap')).toHaveLength(1)
    expect(segs[10]).toEqual({ type: 'gap' })
    expect(segs).toHaveLength(14)
  })
  it('no separator when the next row is simply the next rank', () => {
    const rows = [...Array.from({ length: 10 }, (_, i) => row(i + 1)), row(11, { isMe: true }), row(12)]
    expect(segmentRows(rows).some((s) => s.type === 'gap')).toBe(false)
  })
  it('ties share a rank and rankText shows only what is there', () => {
    expect(rankText({ rank: 2 })).toBe('2')
    expect(rankText({})).toBe('')
    expect(segmentRows([row(1), row(1), row(3)])).toHaveLength(3)
  })
})

describe('copy', () => {
  it('support line: this week at zero, this week with progress, last week', () => {
    const zero = board({ me: { ...board().me, xp: 0, activeDays: 0 } })
    expect(supportLine(zero, NOW)).toMatch(/Everyone starts the week at zero/)
    expect(supportLine(board(), NOW)).toBe('This week you have earned 99 XP and practised on 3 of 7 days.')
    expect(supportLine(board({ week: '2026-10-19' }), NOW)).toMatch(/^Last week you earned 99 XP/)
  })
  it('none of the copy uses loss, demotion or time-pressure language', () => {
    const all = [
      supportLine(board(), NOW), supportLine(board({ week: '2026-10-19' }), NOW), positionLine(board()),
      positionLine(board({ me: { ...board().me, showRank: false } })), positionLine(board({ rows: [] })),
      ...(['network', 'rate', 'unavailable', 'unauthorised', 'bad_code', 'full', 'limit', 'off', 'forbidden', 'bad_request', 'other'] as const).map(failureCopy),
    ].join(' ')
    expect(all).not.toMatch(/overtaken|demot|relegat|lost|losing|falling|flagged|hurry|ends in|countdown|left to/i)
  })
  it('position line: hidden rank, hidden me, not listed (neutral), ranked', () => {
    expect(positionLine(board({ me: { ...board().me, showRank: false, rank: undefined } }))).toMatch(/Your rank is hidden/)
    expect(positionLine(board({ me: { ...board().me, visible: false } }))).toMatch(/hidden from your group/)
    expect(positionLine(board({ rows: [row(1)] }))).toMatch(/not shown on this board right now/)
    expect(positionLine(board())).toBe('You are number 1 of 12 in the group.')
  })
  it('rate-limited copy is calm', () => {
    expect(failureCopy('rate')).toBe('Too many tries, wait a little and try again.')
    expect(failureCopy(null)).toBe('')
  })
})

describe('screens', () => {
  const me = (over: Partial<BoardMe['profile']> = {}, groups = 0): BoardMe => ({
    role: 'user', canCreateGroups: false,
    profile: { visible: false, showRank: true, nickname: 'A', defaultNickname: 'A', customNickname: false, avatar: '🦦', customNamesAllowed: false, ...over },
    avatars: [], groups: Array.from({ length: groups }, (_, i) => ({ id: `g${i}`, name: 'G', role: 'member' as const, memberCount: 1, canManage: false, focus: { enabled: false, lessons: [] } })),
    week: { start: '', xp: 0, activeDays: 0 }, limits: { maxGroups: 5, memberCap: 60 },
  })
  it('picks the screen from /me', () => {
    expect(screenFor(null, false)).toBe('loading')
    expect(screenFor(null, true)).toBe('unavailable')
    expect(screenFor(me(), true)).toBe('intro')
    expect(screenFor(me({ visible: true }), true)).toBe('groups')
    expect(screenFor(me({ visible: true }, 1), true)).toBe('board')
    expect(screenFor(me({ visible: false }, 1), true)).toBe('board')
  })
  it('group limit', () => {
    expect(canAddGroup(me({}, 4))).toBe(true)
    expect(canAddGroup(me({}, 5))).toBe(false)
  })
  it('the Friends tab needs the flag AND a signed-in learner', () => {
    expect(showFriendsTab(true, 'signed-in')).toBe(true)
    expect(showFriendsTab(false, 'signed-in')).toBe(false)
    for (const st of ['signed-out', 'loading', 'expired']) expect(showFriendsTab(true, st)).toBe(false)
  })
})

describe('showing me on the board', () => {
  const mem = () => { const d = new Map<string, string>(); return { getItem: (k: string) => d.get(k) ?? null, setItem: (k: string, v: string) => void d.set(k, v) } }
  const meWith = (visible: boolean, groups = 1): BoardMe => ({
    role: 'user', canCreateGroups: false, avatars: [], week: { start: '2026-10-26', xp: 0, activeDays: 0 }, limits: { maxGroups: 5, memberCap: 60 },
    profile: { visible, showRank: true, nickname: 'Quick Panda', defaultNickname: 'Quick Panda', customNickname: false, avatar: '🐼', customNamesAllowed: false },
    groups: Array.from({ length: groups }, (_, i) => ({ id: `g${i}`, name: 'G', role: 'member' as const, memberCount: 2, canManage: false, focus: { enabled: false, lessons: [] } })),
  } as unknown as BoardMe)

  it('words the tick box with nickname, emoji and the email promise', () => {
    expect(showMeLabel('Quick Panda', '🐼')).toBe("Show me on this group's board as Quick Panda 🐼 (your email is never shown).")
    expect(showMeLabel('', '')).toBe("Show me on this group's board (your email is never shown).")
    expect(SHOW_ME_HELP).toBe('You can hide yourself any time in Friends → Settings.')
  })

  it('counts members and those shown, with no names', () => {
    expect(membersLine(5, 3)).toBe('5 members, 3 shown on the board')
    expect(membersLine(1, 1)).toBe('1 member, 1 shown on the board')
    expect(membersLine(4)).toBe('4 members')
    expect(positionLine(board({ group: { id: 'g', name: 'G', memberCount: 5, shownCount: 3 } }))).toBe('You are number 1 of 3 shown on the board.')
  })

  it('offers the one-time card only to a hidden member of a group, once per device', () => {
    const store = mem()
    expect(shouldOfferShowMe(meWith(false), store)).toBe(true)
    expect(shouldOfferShowMe(meWith(true), store)).toBe(false)
    expect(shouldOfferShowMe(meWith(false, 0), store)).toBe(false)
    expect(shouldOfferShowMe(null, store)).toBe(false)
    rememberShowMeAnswer(store)
    expect(shouldOfferShowMe(meWith(false), store)).toBe(false)
    expect(shouldOfferShowMe(meWith(false), null)).toBe(true)
  })
})
