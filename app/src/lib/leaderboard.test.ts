import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuthForTests } from './auth'
import {
  boardKey, cacheBoard, cachedBoard, cachedMe, clearBoardCache, createNewGroup, deleteMyData, getBoardState, joinWithCode, leaveGroup,
  mapBoardFailure, pickGroup, refreshBoard, refreshDue, removeGroupMember, reportNickname, resetBoardForTests, revealInviteCode, rotateGroupCode, saveProfile,
  select, setGroupMemberRole, clearMemberReport, listMembers, listManagedGroups, asManagedGroups, MIN_REFRESH_MS, OPEN_REFRESH_MS, type BoardData, type BoardMe,
} from './leaderboard'

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}
const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const ME: BoardMe = {
  role: 'admin', canCreateGroups: true,
  profile: { nickname: 'Brave Otter', defaultNickname: 'Brave Otter', customNickname: false, avatar: '🦦', customNamesAllowed: false },
  avatars: ['🦦', '🐼'],
  groups: [{ id: 'g1abcdefgh', name: 'Class 3B', role: 'owner', memberCount: 3, canManage: true, focus: { enabled: false, lessons: [] } }],
  week: { start: '2026-10-26', xp: 40, activeDays: 2 },
  limits: { maxGroups: 5, memberCap: 60 },
}
const BOARD: BoardData = {
  group: { id: 'g1abcdefgh', name: 'Class 3B', memberCount: 3 }, week: '2026-10-26', view: 'xp', generatedAt: 1000,
  rows: [{ rank: 1, key: 'a'.repeat(16), nickname: 'Brave Otter', avatar: '🦦', xp: 40, activeDays: 2, isMe: true }],
  me: { key: 'a'.repeat(16), nickname: 'Brave Otter', avatar: '🦦', xp: 40, activeDays: 2, rank: 1 },
}

let fetchMock: ReturnType<typeof vi.fn>
const keyOf = (url: unknown, init?: RequestInit) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}`
const route = (over: Record<string, () => Response> = {}) =>
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const key = keyOf(url, init)
    if (over[key]) return over[key]!()
    if (key === 'GET /api/board/me') return reply(200, ME)
    if (key === 'GET /api/board') return reply(200, BOARD)
    return reply(200, { ok: true })
  })
const callsTo = (k: string) => fetchMock.mock.calls.filter((c) => keyOf(c[0], c[1] as RequestInit | undefined) === k)
const store = () => localStorage as unknown as FakeStorage

beforeEach(() => {
  resetAuthForTests()
  vi.stubGlobal('localStorage', new FakeStorage())
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  resetBoardForTests()
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('mapBoardFailure', () => {
  it('maps every status the board routes use', () => {
    expect(mapBoardFailure(400, { error: 'bad_code' })).toBe('bad_code')
    expect(mapBoardFailure(400, { error: 'bad_request' })).toBe('bad_request')
    expect(mapBoardFailure(429, { error: 'rate_limited' })).toBe('rate')
    expect(mapBoardFailure(401, { error: 'unauthorized' })).toBe('unauthorised')
    expect(mapBoardFailure(404, { error: 'not_found' })).toBe('off')
    expect(mapBoardFailure(403, null)).toBe('forbidden')
    expect(mapBoardFailure(409, { error: 'conflict', message: 'This group is full' })).toBe('full')
    expect(mapBoardFailure(409, { error: 'conflict', message: 'You can be in up to 5 groups' })).toBe('limit')
    expect(mapBoardFailure(503, {})).toBe('unavailable')
    expect(mapBoardFailure(500, {})).toBe('other')
  })
})

describe('API calls', () => {
  it('sends X-TCT on non-GET only, same-origin credentials, JSON bodies', async () => {
    route({ 'PUT /api/board/profile': () => reply(200, { profile: ME.profile }) })
    await saveProfile({ avatar: '🐼' })
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('/api/board/profile')
    expect(init.method).toBe('PUT')
    expect((init.headers as Record<string, string>)['X-TCT']).toBe('1')
    expect(init.credentials).toBe('same-origin')
    expect(JSON.parse(init.body as string)).toEqual({ avatar: '🐼' })
    const get = callsTo('GET /api/board/me')[0]![1] as RequestInit
    expect((get.headers as Record<string, string>)['X-TCT']).toBeUndefined()
  })

  it('creates a group and returns the one-time code', async () => {
    route({ 'POST /api/board/groups': () => reply(201, { group: { id: 'g2abcdefgh', name: 'New', role: 'owner', memberCount: 1 }, code: 'ABCDEFGH' }) })
    const res = await createNewGroup('New')
    expect(res.ok && res.data.code).toBe('ABCDEFGH')
    expect(JSON.parse((callsTo('POST /api/board/groups')[0]![1] as RequestInit).body as string)).toEqual({ name: 'New' })
    expect(getBoardState().sel.group).toBe('g1abcdefgh') // /me (the fake still lists only g1) decides what exists
  })

  it('sends the chosen nickname with the join (only when there is one) and renames a member by key', async () => {
    route({ 'POST /api/board/join': () => reply(200, { group: { id: 'g1abcdefgh', name: 'Class 3B', role: 'member', memberCount: 4 } }) })
    await joinWithCode('ABCDEFGH')
    await joinWithCode('ABCDEFGH', 'Lucky Ann')
    const bodies = callsTo('POST /api/board/join').map((c) => JSON.parse((c[1] as RequestInit).body as string))
    expect(bodies).toEqual([{ code: 'ABCDEFGH' }, { code: 'ABCDEFGH', nickname: 'Lucky Ann' }])
    const key = 'b'.repeat(16)
    route({ [`PUT /api/board/groups/g1abcdefgh/members/${key}/nickname`]: () => reply(200, { ok: true, nickname: 'Mei Mei' }) })
    const { renameGroupMember } = await import('./leaderboard')
    const res = await renameGroupMember('g1abcdefgh', key, 'Mei Mei')
    expect(res.ok && res.data.nickname).toBe('Mei Mei')
    const c = callsTo(`PUT /api/board/groups/g1abcdefgh/members/${key}/nickname`)[0]![1] as RequestInit
    expect(JSON.parse(c.body as string)).toEqual({ nickname: 'Mei Mei' })
  })

  it('joins with a code and reports each failure kind', async () => {
    route({ 'POST /api/board/join': () => reply(200, { group: { id: 'g1abcdefgh', name: 'Class 3B', role: 'member', memberCount: 4 } }) })
    expect((await joinWithCode('ABCDEFGH')).ok).toBe(true)
    const cases: [number, unknown, string][] = [
      [400, { error: 'bad_code', message: 'x' }, 'bad_code'], [409, { error: 'conflict', message: 'This group is full' }, 'full'],
      [409, { error: 'conflict', message: 'up to 5' }, 'limit'], [429, { error: 'rate_limited' }, 'rate'],
    ]
    for (const [status, body, kind] of cases) {
      route({ 'POST /api/board/join': () => reply(status, body) })
      const res = await joinWithCode('ABCDEFGH')
      expect(res.ok ? null : res.kind).toBe(kind)
      expect(getBoardState().error).toBe(kind)
    }
  })

  it('sends only the code when joining (members are always shown to their group)', async () => {
    route({ 'POST /api/board/join': () => reply(200, { group: { id: 'g1abcdefgh', name: 'Class 3B', role: 'member', memberCount: 4 } }) })
    await joinWithCode('ABCDEFGH')
    const bodies = callsTo('POST /api/board/join').map((c) => JSON.parse(String((c[1] as RequestInit).body)))
    expect(bodies).toEqual([{ code: 'ABCDEFGH' }])
  })

  it('sets and removes a group admin with POST .../members/:key/role, reading the three roles', async () => {
    const k = 'c'.repeat(16)
    route({
      ['POST /api/board/groups/g1abcdefgh/members/' + k + '/role']: () => reply(200, { ok: true, role: 'admin' }),
      'GET /api/board/groups/g1abcdefgh/members': () => reply(200, { members: [
        { key: k, nickname: 'X', avatar: '🐼', role: 'admin', reported: false, isMe: false },
        { key: 'd'.repeat(16), nickname: 'Y', avatar: '🦦', role: 'owner', reported: false, isMe: true },
        { key: 'e'.repeat(16), nickname: 'Z', avatar: '🐯', role: 'weird', reported: false, isMe: false },
      ] }),
    })
    expect((await setGroupMemberRole('g1abcdefgh', k, 'admin')).ok).toBe(true)
    await setGroupMemberRole('g1abcdefgh', k, 'member')
    const bodies = callsTo('POST /api/board/groups/g1abcdefgh/members/' + k + '/role').map((c) => JSON.parse(String((c[1] as RequestInit).body)))
    expect(bodies).toEqual([{ role: 'admin' }, { role: 'member' }])
    const mem = await listMembers('g1abcdefgh')
    expect(mem.ok && mem.data.map((m) => m.role)).toEqual(['admin', 'owner', 'member'])
  })

  it('covers leave, rotate, members, remove, clear-report, report and delete-my-data', async () => {
    const k = 'c'.repeat(16)
    route({
      'POST /api/board/groups/g1abcdefgh/rotate-code': () => reply(200, { code: 'NEWCODE2' }),
      'GET /api/board/groups/g1abcdefgh/invite': () => reply(200, { available: true, code: 'NEWCODE2' }),
      'GET /api/board/groups/g1abcdefgh/members': () => reply(200, { members: [{ key: k, nickname: 'X', avatar: '🐼', role: 'member', reported: true, isMe: false }] }),
    })
    expect(await rotateGroupCode('g1abcdefgh')).toEqual({ ok: true, data: 'NEWCODE2' })
    expect(await revealInviteCode('g1abcdefgh')).toEqual({ ok: true, data: { code: 'NEWCODE2' } })
    const mem = await listMembers('g1abcdefgh')
    expect(mem.ok && mem.data[0]!.reported).toBe(true)
    await removeGroupMember('g1abcdefgh', k)
    await clearMemberReport('g1abcdefgh', k)
    await reportNickname('g1abcdefgh', k)
    await leaveGroup('g1abcdefgh')
    await deleteMyData()
    const seen = fetchMock.mock.calls.map((c) => keyOf(c[0], c[1] as RequestInit | undefined))
    expect(seen).toContain(`DELETE /api/board/groups/g1abcdefgh/members/${k}`)
    expect(seen).toContain(`POST /api/board/groups/g1abcdefgh/members/${k}/clear-report`)
    expect(seen).toContain('POST /api/board/groups/g1abcdefgh/report')
    expect(seen).toContain('POST /api/board/groups/g1abcdefgh/leave')
    expect(seen).toContain('DELETE /api/board/me')
    expect(JSON.parse((callsTo('POST /api/board/groups/g1abcdefgh/report')[0]![1] as RequestInit).body as string)).toEqual({ key: k })
  })

  it('a thrown fetch is a network failure; a bad body is "other"', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'))
    expect(await saveProfile({ avatar: '🐼' })).toEqual({ ok: false, kind: 'network' })
    route({ 'PUT /api/board/profile': () => reply(200, { nope: 1 }) })
    expect(await saveProfile({ avatar: '🐼' })).toEqual({ ok: false, kind: 'other' })
  })
})

describe('loading, caching and the offline path', () => {
  it('loads /me and the first group board, and caches both', async () => {
    route()
    await refreshBoard({ now: 5000 })
    const s = getBoardState()
    expect(s.me?.profile.nickname).toBe('Brave Otter')
    expect(s.sel.group).toBe('g1abcdefgh')
    expect(s.board?.rows[0]!.rank).toBe(1)
    expect(s.error).toBeNull()
    expect(cachedMe()?.at).toBe(5000)
    expect(cachedBoard(boardKey('g1abcdefgh', null, 'xp'))?.data.generatedAt).toBe(1000)
  })

  it('offline: shows the cached board and marks it stale', async () => {
    route()
    await refreshBoard({ now: 5000 })
    fetchMock.mockRejectedValue(new TypeError('offline'))
    await refreshBoard({ force: true, now: 9000 })
    const s = getBoardState()
    expect(s.error).toBe('network')
    expect(s.stale).toBe(true)
    expect(s.board?.generatedAt).toBe(1000)
    expect(s.me).not.toBeNull()
  })

  it('a cold start offline falls back to the cached /me and board', async () => {
    route()
    await refreshBoard({ now: 5000 })
    const saved = store().m.get('tctrainer.board')!
    resetBoardForTests()
    store().m.set('tctrainer.board', saved)
    fetchMock.mockRejectedValue(new TypeError('offline'))
    await refreshBoard({ now: 100000 })
    const s = getBoardState()
    expect(s.me?.groups).toHaveLength(1)
    expect(s.board?.group.name).toBe('Class 3B')
    expect(s.stale).toBe(true)
    expect(s.ready).toBe(true)
  })

  it('works with localStorage that throws (in-memory fallback, no exception)', async () => {
    vi.stubGlobal('localStorage', broken)
    route()
    await refreshBoard({ now: 5000 })
    expect(getBoardState().board).not.toBeNull()
    expect(cachedBoard(boardKey('g1abcdefgh', null, 'xp'))).not.toBeNull()
    clearBoardCache()
    expect(cachedMe()).toBeNull()
  })

  it('ignores a corrupt cache', async () => {
    store().m.set('tctrainer.board', '{not json')
    expect(cachedMe()).toBeNull()
    route()
    await refreshBoard({ now: 1 })
    expect(getBoardState().board).not.toBeNull()
  })

  it('keeps at most 12 cached boards, dropping the oldest', () => {
    for (let i = 0; i < 15; i++) cacheBoard(`k${i}`, BOARD, 100 + i)
    expect(cachedBoard('k0')).toBeNull()
    expect(cachedBoard('k2')).toBeNull()
    expect(cachedBoard('k3')).not.toBeNull()
    expect(cachedBoard('k14')).not.toBeNull()
  })

  it('a 404 (flag off) is reported, not swallowed', async () => {
    route({ 'GET /api/board/me': () => reply(404, { error: 'not_found' }) })
    await refreshBoard({ now: 1 })
    expect(getBoardState().error).toBe('off')
    expect(getBoardState().me).toBeNull()
  })

  it('leaving the last group clears the selection; deleting data clears the cached boards', async () => {
    route()
    await refreshBoard({ now: 1 })
    route({ 'GET /api/board/me': () => reply(200, { ...ME, groups: [] }) })
    await leaveGroup('g1abcdefgh')
    expect(getBoardState().sel.group).toBeNull()
    expect(getBoardState().board).toBeNull()
    await deleteMyData()
    expect(cachedBoard(boardKey('g1abcdefgh', null, 'xp'))).toBeNull()
  })
})

describe('refresh throttle', () => {
  it('refreshDue: first time, after a minute, or when the clock went backwards', () => {
    expect(refreshDue(null, 5)).toBe(true)
    expect(refreshDue(1000, 1000 + MIN_REFRESH_MS - 1)).toBe(false)
    expect(refreshDue(1000, 1000 + MIN_REFRESH_MS)).toBe(true)
    expect(refreshDue(5000, 1000)).toBe(true)
  })

  it('does not fetch again within 60 s unless forced', async () => {
    route()
    expect(await refreshBoard({ now: 10_000 })).toBe(true)
    const n = fetchMock.mock.calls.length
    expect(await refreshBoard({ now: 20_000 })).toBe(false)
    expect(await refreshBoard({ now: 69_000 })).toBe(false)
    expect(fetchMock.mock.calls.length).toBe(n)
    expect(await refreshBoard({ now: 71_000 })).toBe(true)
    expect(fetchMock.mock.calls.length).toBe(n + 2)
    expect(await refreshBoard({ now: 72_000, force: true })).toBe(true)
  })

  it('force bypasses the throttle even right after a fetch, and every GET opts out of the HTTP cache', async () => {
    route()
    await refreshBoard({ now: 10_000 })
    const n = callsTo('GET /api/board').length
    expect(await refreshBoard({ now: 10_500, force: true })).toBe(true)
    expect(callsTo('GET /api/board').length).toBe(n + 1)
    expect(callsTo('GET /api/board/me').length).toBe(2)
    for (const c of fetchMock.mock.calls) if (((c[1] as RequestInit).method ?? 'GET') === 'GET') expect((c[1] as RequestInit).cache).toBe('no-store')
  })

  it('opening uses a shorter gap: refetches data older than 10 s, skips fresher data, and the default stays one minute', async () => {
    route()
    await refreshBoard({ now: 100_000 })
    const n = callsTo('GET /api/board').length
    expect(await refreshBoard({ now: 105_000, minGap: OPEN_REFRESH_MS })).toBe(false)
    expect(await refreshBoard({ now: 111_000, minGap: OPEN_REFRESH_MS })).toBe(true)
    expect(callsTo('GET /api/board').length).toBe(n + 1)
    expect(await refreshBoard({ now: 125_000 })).toBe(false) // background use (Home): still the minute
  })

  it('a forced refresh that fails offline keeps the cached board and reports the network error', async () => {
    route()
    await refreshBoard({ now: 5000 })
    fetchMock.mockRejectedValue(new TypeError('offline'))
    expect(await refreshBoard({ force: true, now: 5100 })).toBe(true)
    const st = getBoardState()
    expect(st.error).toBe('network')
    expect(st.stale).toBe(true)
    expect(st.board?.generatedAt).toBe(1000)
    expect(st.loading).toBe(false)
  })

  it('joining forces an immediate refresh of /me and the board inside the throttle window', async () => {
    route({ 'POST /api/board/join': () => reply(200, { group: { id: 'g1abcdefgh', name: 'Class 3B', role: 'member', memberCount: 4 } }) })
    await refreshBoard({ now: Date.now() })
    const n = callsTo('GET /api/board').length
    await joinWithCode('ABCDEFGH')
    expect(callsTo('GET /api/board').length).toBe(n + 1)
    expect(callsTo('GET /api/board/me').length).toBe(2)
  })

  it('selecting another view or week fetches it', async () => {
    route()
    await refreshBoard({ now: Date.now() })
    select({ view: 'steady' })
    await vi.waitFor(() => expect(callsTo('GET /api/board').length).toBe(2))
    expect(String(callsTo('GET /api/board')[1]![0])).toContain('view=steady')
    select({ week: '2026-10-19' })
    await vi.waitFor(() => expect(callsTo('GET /api/board').length).toBe(3))
    expect(String(callsTo('GET /api/board')[2]![0])).toContain('week=2026-10-19')
  })
})

describe('pickGroup', () => {
  const gs = [{ id: 'a', name: 'A', role: 'member' as const, memberCount: 1, canManage: false, focus: { enabled: false, lessons: [] } }, { id: 'b', name: 'B', role: 'member' as const, memberCount: 1, canManage: false, focus: { enabled: false, lessons: [] } }]
  it('keeps a still-valid selection, else the first, else null', () => {
    expect(pickGroup(gs, 'b')).toBe('b')
    expect(pickGroup(gs, 'gone')).toBe('a')
    expect(pickGroup([], 'a')).toBeNull()
  })
})

describe('the groups an admin or the owner may manage', () => {
  it('reads GET /api/admin/groups, keeping only well-formed rows', async () => {
    route({
      'GET /api/admin/groups': () => reply(200, { role: 'super', groups: [
        { id: 'g1abcdefgh', name: 'Class A', memberCount: 3, mine: true }, { id: 'g2abcdefgh', name: 'Class B', memberCount: '7' }, { name: 'no id' }, null,
      ] }),
    })
    const res = await listManagedGroups()
    expect(res.ok && res.data).toEqual([
      { id: 'g1abcdefgh', name: 'Class A', memberCount: 3, mine: true }, { id: 'g2abcdefgh', name: 'Class B', memberCount: 7, mine: false },
    ])
    const [, init] = callsTo('GET /api/admin/groups')[0]! as [string, RequestInit]
    expect((init.headers as Record<string, string>)['X-TCT']).toBeUndefined()
    expect(init.credentials).toBe('same-origin')
  })
  it('maps a refusal to forbidden and an unreadable body to other', async () => {
    route({ 'GET /api/admin/groups': () => reply(403, { error: 'forbidden' }) })
    expect(await listManagedGroups()).toEqual({ ok: false, kind: 'forbidden' })
    expect(asManagedGroups({ groups: 'nope' })).toBeNull()
    expect(asManagedGroups(null)).toBeNull()
  })
})
