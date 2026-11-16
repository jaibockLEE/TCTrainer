import { describe, expect, it } from 'vitest'
import { AVATARS, AVATAR_NAMES } from '@shared'
import type { BoardMe, BoardRow } from '../lib/leaderboard'
import {
  addDays, agoText, asOfText, canAddGroup, cleanName, canAdmin, codeComplete, currentWeekUtc, failureCopy, avatarKeyTarget, joinAvatar, ownNickStart, suggestPair, joinNickname, joinNotice, nicknameProblem, memberActions, membersLine, nameProblem, normaliseCode, pickManaged,
  rankText, roleLabel, screenFor, segmentRows, showCode, showFriendsTab, weekChoices, weekHeadline,
} from './leaderboardModel'

const row = (i: number, over: Partial<BoardRow> = {}): BoardRow => ({ rank: i, key: String(i).padStart(16, '0'), nickname: `N${i}`, avatar: '🦦', xp: 100 - i, activeDays: 3, isMe: false, ...over })
const NOW = Date.UTC(2026, 10, 1, 12) // Sunday 1 Nov 2026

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
  it('finds the Monday of the learner’s own week (local calendar)', () => {
    expect(currentWeekUtc(NOW)).toBe('2026-10-26')
    expect(currentWeekUtc(new Date(2026, 10, 2, 0, 0).getTime())).toBe('2026-11-02') // local Monday midnight
    // Sunday 8 PM local is still last week, whatever UTC says (the bug: an empty board on Sunday evenings in America).
    expect(currentWeekUtc(new Date(2026, 10, 15, 20, 0).getTime())).toBe('2026-11-09')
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
  it('none of the copy uses loss, demotion or time-pressure language', () => {
    const all = [
      joinNotice('Quick Panda', '🐼'),
      ...(['network', 'rate', 'unavailable', 'unauthorised', 'bad_code', 'full', 'limit', 'off', 'forbidden', 'bad_request', 'other'] as const).map(failureCopy),
    ].join(' ')
    expect(all).not.toMatch(/overtaken|demot|relegat|lost|losing|falling|flagged|hurry|ends in|countdown|left to|practise/i)
  })
  it('rate-limited copy is calm', () => {
    expect(failureCopy('rate')).toBe('Too many tries, wait a little and try again.')
    expect(failureCopy(null)).toBe('')
  })
})

describe('screens', () => {
  const me = (over: Partial<BoardMe['profile']> = {}, groups = 0): BoardMe => ({
    role: 'user', canCreateGroups: false,
    profile: { nickname: 'A', defaultNickname: 'A', customNickname: false, avatar: '🦦', customNamesAllowed: false, ...over },
    avatars: [], groups: Array.from({ length: groups }, (_, i) => ({ id: `g${i}`, name: 'G', role: 'member' as const, memberCount: 1, canManage: false, focus: { enabled: false, lessons: [] } })),
    week: { start: '', xp: 0, activeDays: 0 }, limits: { maxGroups: 5, memberCap: 60 },
  })
  it('picks the screen from /me', () => {
    expect(screenFor(null, false)).toBe('loading')
    expect(screenFor(null, true)).toBe('unavailable')
    expect(screenFor(me(), true)).toBe('groups')
    expect(screenFor(me({}, 1), true)).toBe('board')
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

describe('shown to the group', () => {
  it('says plainly who sees what before joining, with the email promise', () => {
    expect(joinNotice('Quick Panda', '🐼')).toBe('Members of this group will see your nickname (Quick Panda 🐼), emoji and weekly XP and rank. Your email is never shown.')
    expect(joinNotice()).toBe('Members of this group will see your nickname, emoji and weekly XP and rank. Your email is never shown.')
  })
  it('counts members', () => {
    expect(membersLine(5)).toBe('5 members')
    expect(membersLine(1)).toBe('1 member')
  })
})

describe('group admin tools', () => {
  const m = (role: 'owner' | 'admin' | 'member', isMe = false, reported = false) => ({ role, isMe, reported })
  it('member row actions: owner none, member can be made admin or removed, admin can lose admin, self cannot be removed', () => {
    expect(memberActions(m('owner'))).toEqual([])
    expect(memberActions(m('owner', true))).toEqual([])
    expect(memberActions(m('member'))).toEqual(['make-admin', 'remove'])
    expect(memberActions(m('admin'))).toEqual(['remove-admin', 'remove'])
    expect(memberActions(m('member', false, true))).toEqual(['clear-report', 'make-admin', 'remove'])
    expect(memberActions(m('admin', true))).toEqual(['remove-admin'])
  })
  it('rename is offered (to other people only) when custom names are on', () => {
    expect(memberActions(m('member'), true)).toEqual(['rename', 'make-admin', 'remove'])
    expect(memberActions(m('member', false, true), true)).toEqual(['clear-report', 'rename', 'make-admin', 'remove'])
    expect(memberActions(m('owner'), true)).toEqual(['rename'])
    expect(memberActions(m('owner', true), true)).toEqual([])
    expect(memberActions(m('admin', true), true)).toEqual(['remove-admin'])
  })
  it('nickname problems: length, characters, word checker; calm text; clean names pass', () => {
    expect(nicknameProblem('Mei Mei')).toBe('')
    expect(nicknameProblem('小明')).toBe('')
    expect(nicknameProblem('')).toMatch(/at least 2/)
    expect(nicknameProblem('a'.repeat(21))).toMatch(/20 characters or fewer/)
    expect(nicknameProblem('hi!')).toMatch(/letters, numbers and spaces/)
    expect(nicknameProblem('f u c k')).toBe('Please pick a different name.')
  })
  it('joinNickname sends only a changed, allowed name', () => {
    const me = (customNamesAllowed: boolean, nickname = 'Quick Panda', customNickname = false) =>
      ({ profile: { nickname, defaultNickname: 'Quick Panda', customNickname, avatar: '🐼', customNamesAllowed } }) as unknown as BoardMe
    expect(joinNickname(me(true), null)).toBeUndefined()
    expect(joinNickname(me(true), 'Quick Panda')).toBe('Quick Panda') // the made-up name is not kept for a group
    expect(joinNickname(me(true, 'Lucky Ann', true), 'Lucky Ann')).toBeUndefined() // their own earlier choice is
    expect(joinNickname(me(true), '  Lucky   Ann ')).toBe('Lucky Ann')
    expect(joinNickname(me(false), 'Lucky Ann')).toBeUndefined()
    expect(joinNickname(me(true), '   ')).toBeUndefined()
    expect(joinNickname(null, 'Lucky Ann')).toBeUndefined()
  })
  it('the nickname field starts empty unless the learner already chose one', () => {
    expect(ownNickStart({ nickname: 'Quick Panda', customNickname: false })).toBe('')
    expect(ownNickStart({ nickname: 'Lucky Ann', customNickname: true })).toBe('Lucky Ann')
    expect(ownNickStart(undefined)).toBe('')
  })
  it('emoji picker keys: arrows wrap, Home/End jump, other keys are left alone', () => {
    expect(avatarKeyTarget('ArrowRight', 0, 24)).toBe(1)
    expect(avatarKeyTarget('ArrowDown', 23, 24)).toBe(0)
    expect(avatarKeyTarget('ArrowLeft', 0, 24)).toBe(23)
    expect(avatarKeyTarget('ArrowUp', 5, 24)).toBe(4)
    expect(avatarKeyTarget('Home', 9, 24)).toBe(0)
    expect(avatarKeyTarget('End', 9, 24)).toBe(23)
    expect(avatarKeyTarget('a', 9, 24)).toBeNull()
    expect(avatarKeyTarget('ArrowRight', 0, 0)).toBeNull()
  })
  it('joinAvatar sends only an offered emoji that changed', () => {
    const me = { profile: { avatar: AVATARS[2] } } as unknown as BoardMe
    expect(joinAvatar(me, null)).toBeUndefined()
    expect(joinAvatar(me, AVATARS[2]!)).toBeUndefined()
    expect(joinAvatar(me, AVATARS[3]!)).toBe(AVATARS[3])
    expect(joinAvatar(me, '💩')).toBeUndefined()
    expect(joinAvatar(null, AVATARS[3]!)).toBeUndefined()
  })
  it('suggestPair gives a valid, different nickname and emoji; every emoji has a spoken name', () => {
    const cur = { nickname: 'Quick Panda', avatar: AVATARS[0]! }
    for (const r of [() => 0, () => 0.999, Math.random]) {
      const p = suggestPair(cur, r)
      expect(nicknameProblem(p.nickname)).toBe('')
      expect(AVATARS).toContain(p.avatar)
    }
    let n = 0
    const seq = () => [0, 0, 0, 0.5][n++ % 4]! // first try repeats the current pair, the second differs
    expect(suggestPair(cur, seq)).not.toEqual(cur)
    expect(AVATAR_NAMES.length).toBe(AVATARS.length)
    expect(new Set(AVATAR_NAMES).size).toBe(AVATARS.length)
  })
  it('role labels and group picking', () => {
    expect([roleLabel('owner'), roleLabel('admin'), roleLabel('member')]).toEqual(['Owner', 'Admin', 'Member'])
    const gs = [{ id: 'a' }, { id: 'b' }]
    expect(pickManaged(gs, 'b')).toBe(gs[1])
    expect(pickManaged(gs, 'zzz')).toBe(gs[0])
    expect(pickManaged(gs, null)).toBe(gs[0])
    expect(pickManaged([], 'a')).toBeNull()
  })
  it('the admin tools are offered to global admins and to group admins, not to plain members', () => {
    const base = { role: 'user', groups: [] } as unknown as BoardMe
    expect(canAdmin(base)).toBe(false)
    expect(canAdmin({ ...base, role: 'admin' } as BoardMe)).toBe(true)
    expect(canAdmin({ ...base, role: 'super' } as BoardMe)).toBe(true)
    expect(canAdmin({ ...base, groups: [{ canManage: true }] } as unknown as BoardMe)).toBe(true)
    expect(canAdmin({ ...base, groups: [{ canManage: false }] } as unknown as BoardMe)).toBe(false)
  })
})
