import { describe, expect, it } from 'vitest'
import { ageText, asUserPage, pageCount, sinceText } from './adminUsers'
import { placesLine, routeAtLevel, routeDepth, routeUp, type FriendsRoute } from '../components/leaderboardModel'

describe('asUserPage', () => {
  it('reads users and groups and ignores junk', () => {
    const p = asUserPage({
      page: 2, pageSize: 50, total: 120,
      users: [
        { id: 'u1', email: 'a@x.test', nickname: 'Fox', avatar: '🦊', created: 5, lastActive: 9, accountAgeDays: 3, role: 'admin', deviceCount: 2, boardStatus: 'no_group',
          groups: [{ id: 'g', name: 'C', role: 'owner', memberCount: 4, standing: 'listed_flagged' }, { id: 'h', name: 'D', role: 'x', standing: 'bogus' }],
          teacherRequest: { status: 'pending', created: 7 } },
        { nope: true },
      ],
    })!
    expect(p).toMatchObject({ page: 2, total: 120 })
    expect(p.users).toHaveLength(1)
    expect(p.users[0]).toMatchObject({ role: 'admin', deviceCount: 2, boardStatus: 'no_group', teacherRequest: { status: 'pending' } })
    expect(p.users[0]!.groups.map((g) => [g.role, g.standing])).toEqual([['owner', 'listed_flagged'], ['member', 'listed']])
  })
  it('rejects a body without users', () => { expect(asUserPage({})).toBeNull(); expect(asUserPage(null)).toBeNull() })
})

describe('text helpers', () => {
  const DAY = 86_400_000
  it('says how long ago', () => {
    expect(sinceText(0, 10 * DAY)).toBe('never')
    expect(sinceText(10 * DAY, 10 * DAY + 5)).toBe('today')
    expect(sinceText(9 * DAY, 10 * DAY)).toBe('yesterday')
    expect(sinceText(4 * DAY, 10 * DAY)).toBe('6 days ago')
    expect(sinceText(1, 200 * DAY)).toBe('6 months ago')
  })
  it('ages and pages', () => {
    expect(ageText(0)).toBe('less than a day'); expect(ageText(1)).toBe('1 day'); expect(ageText(9)).toBe('9 days'); expect(ageText(90)).toBe('3 months')
    expect(pageCount(0, 50)).toBe(1); expect(pageCount(50, 50)).toBe(1); expect(pageCount(51, 50)).toBe(2)
  })
})

describe('Friends routes', () => {
  const sub: FriendsRoute = { kind: 'admin', sub: 'members' }
  it('has a history depth per level', () => {
    expect(routeDepth(null)).toBe(0)
    expect(routeDepth({ kind: 'admin', sub: null })).toBe(1)
    expect(routeDepth(sub)).toBe(2)
    expect(routeDepth({ kind: 'super', sub: null })).toBe(1)
    expect(routeDepth({ kind: 'super', sub: 'people' })).toBe(2)
    expect(routeDepth({ kind: 'super', sub: 'feedback' })).toBe(2)
    expect(routeDepth({ kind: 'super', sub: 'admins' })).toBe(2)
  })
  it('goes up one level at a time', () => {
    expect(routeUp(sub)).toEqual({ kind: 'admin', sub: null })
    expect(routeUp(routeUp(sub))).toBeNull()
    expect(routeUp({ kind: 'super', sub: null })).toBeNull()
    expect(routeUp({ kind: 'super', sub: 'feedback' })).toEqual({ kind: 'super', sub: null })
    expect(routeUp(routeUp({ kind: 'super', sub: 'admins' }))).toBeNull()
  })
  it('follows the browser back to a level in Super admin tools', () => {
    const page: FriendsRoute = { kind: 'super', sub: 'people' }
    expect(routeAtLevel(page, 2)).toEqual(page)
    expect(routeAtLevel(page, 1)).toEqual({ kind: 'super', sub: null })
    expect(routeAtLevel(page, 0)).toBeNull()
    expect(routeAtLevel({ kind: 'super', sub: null }, 1)).toEqual({ kind: 'super', sub: null })
    expect(routeAtLevel(null, 2)).toBeNull()
  })
  it('keeps the admin route when going back to its own level', () => {
    expect(routeAtLevel(sub, 0)).toBeNull()
    expect(routeAtLevel(sub, 1)).toEqual({ kind: 'admin', sub: null })
    expect(routeAtLevel(sub, 2)).toEqual(sub)
  })
  it('words the places line', () => { expect(placesLine(7, 60)).toBe('7 of 60 places used') })
})
