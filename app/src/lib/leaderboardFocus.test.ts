import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuthForTests } from './auth'
import {
  asFocus, asFocusSettings, boardKey, getBoard, getFocusSettings, getBoardState, putFocusSettings, refreshBoard, resetBoardForTests, saveGroupFocus, select,
} from './leaderboard'

class FakeStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  resetAuthForTests()
  vi.stubGlobal('localStorage', new FakeStorage())
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  resetBoardForTests()
})
afterEach(() => { vi.unstubAllGlobals() })

const GROUP = { id: 'g1abcdefgh', name: 'Class 3B', role: 'member', memberCount: 3, canManage: false, focus: { enabled: true, lessons: ['2-3', '2-4'] } }
const ME = {
  role: 'user', canCreateGroups: false,
  profile: { visible: true, showRank: true, nickname: 'Brave Otter', defaultNickname: 'Brave Otter', customNickname: false, avatar: '🦦', customNamesAllowed: false },
  avatars: ['🦦'], groups: [GROUP], week: { start: '2026-10-26', xp: 40, activeDays: 2 }, limits: { maxGroups: 5, memberCap: 60 },
}
const FOCUS_BOARD = {
  group: { id: 'g1abcdefgh', name: 'Class 3B', memberCount: 3 }, week: '2026-10-26', view: 'focus', generatedAt: 5, focus: { enabled: true, lessons: ['2-3', '2-4'] },
  rows: [{ rank: 1, key: 'a'.repeat(16), nickname: 'Brave Otter', avatar: '🦦', xp: 55, isMe: true }],
  me: { key: 'a'.repeat(16), nickname: 'Brave Otter', avatar: '🦦', xp: 55, visible: true, showRank: true, rank: 1 },
}

describe('parsing focus data from the server', () => {
  it('asFocus keeps only well-formed lesson ids and is off without any', () => {
    expect(asFocus({ enabled: true, lessons: ['2-3', 'b2-3', 7, '10-1'] })).toEqual({ enabled: true, lessons: ['2-3', '10-1'] })
    expect(asFocus({ enabled: true, lessons: [] })).toEqual({ enabled: false, lessons: [] })
    expect(asFocus({ enabled: 'yes', lessons: ['2-3'] })).toEqual({ enabled: false, lessons: ['2-3'] })
    for (const junk of [null, undefined, 'x', 5, []]) expect(asFocus(junk)).toEqual({ enabled: false, lessons: [] })
  })
  it('asFocusSettings reads an admin view, keeping the saved list while switched off', () => {
    const s = asFocusSettings({ week: '2026-10-26', canManage: true, focus: { enabled: false, lessons: ['2-3'], from: '2026-10-26' }, upcoming: { enabled: true, lessons: ['3-1'], from: '2026-11-02' } })
    expect(s).toEqual({ week: '2026-10-26', canManage: true, focus: { enabled: false, lessons: ['2-3'], from: '2026-10-26' }, upcoming: { enabled: true, lessons: ['3-1'], from: '2026-11-02' } })
    expect(asFocusSettings({ week: '2026-10-26', canManage: false, focus: { enabled: true, lessons: ['2-3'] } })).toMatchObject({ canManage: false, focus: { enabled: true, lessons: ['2-3'], from: null } })
    expect(asFocusSettings({ focus: {} })).toBeNull()
    expect(asFocusSettings(null)).toBeNull()
  })
})

describe('focus API calls', () => {
  it('GET sends no CSRF header; PUT sends X-TCT and the setting as JSON', async () => {
    fetchMock.mockImplementation(async () => reply(200, { week: '2026-10-26', canManage: true, focus: { enabled: true, lessons: ['2-3'], from: '2026-10-26' } }))
    const g = await getFocusSettings('g1abcdefgh')
    expect(g.ok && g.data.focus.lessons).toEqual(['2-3'])
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('/api/board/groups/g1abcdefgh/focus')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>)['X-TCT']).toBeUndefined()
    await putFocusSettings('g1abcdefgh', { enabled: true, lessons: ['2-3'], from: 'next' })
    const [, put] = fetchMock.mock.calls[1]! as [string, RequestInit]
    expect(put.method).toBe('PUT')
    expect((put.headers as Record<string, string>)['X-TCT']).toBe('1')
    expect(JSON.parse(put.body as string)).toEqual({ enabled: true, lessons: ['2-3'], from: 'next' })
  })

  it('a refusal (403) maps to forbidden and a bad setting (400) to bad_request, never throwing', async () => {
    fetchMock.mockImplementationOnce(async () => reply(403, { error: 'forbidden', message: 'Only group admins can manage this group' }))
    expect(await putFocusSettings('g1abcdefgh', { enabled: true, lessons: ['2-3'], from: 'now' })).toEqual({ ok: false, kind: 'forbidden' })
    fetchMock.mockImplementationOnce(async () => reply(400, { error: 'bad_request' }))
    expect(await putFocusSettings('g1abcdefgh', { enabled: true, lessons: [], from: 'now' })).toEqual({ ok: false, kind: 'bad_request' })
    fetchMock.mockImplementationOnce(async () => { throw new Error('offline') })
    expect(await getFocusSettings('g1abcdefgh')).toEqual({ ok: false, kind: 'network' })
  })

  it('the focus board is requested with view=focus, cached under its own key, and parsed without a Days value', async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).startsWith('/api/board/me') ? reply(200, ME) : reply(200, FOCUS_BOARD)))
    const b = await getBoard('g1abcdefgh', null, 'focus')
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/board?group=g1abcdefgh&view=focus')
    expect(b.ok && b.data.view).toBe('focus')
    expect(b.ok && b.data.focus).toEqual({ enabled: true, lessons: ['2-3', '2-4'] })
    expect(b.ok && b.data.rows[0]!.activeDays).toBe(0)
    expect(boardKey('g1', null, 'focus')).not.toBe(boardKey('g1', null, 'xp'))
  })
})

describe('store: selecting the focus view and saving a focus', () => {
  it('select({view:"focus"}) loads the focus board; a save refreshes /me so the card follows', async () => {
    let focusOn = true
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (u === '/api/board/me') return reply(200, { ...ME, groups: [{ ...GROUP, focus: focusOn ? GROUP.focus : { enabled: false, lessons: [] } }] })
      if (u.startsWith('/api/board?')) return reply(200, FOCUS_BOARD)
      if (init?.method === 'PUT') { focusOn = false; return reply(200, { week: '2026-10-26', canManage: true, focus: { enabled: false, lessons: [], from: '2026-10-26' } }) }
      return reply(200, { ok: true })
    })
    await refreshBoard({ force: true })
    expect(getBoardState().me?.groups[0]?.focus).toEqual({ enabled: true, lessons: ['2-3', '2-4'] })
    select({ view: 'focus' })
    await vi.waitFor(() => expect(getBoardState().board?.view).toBe('focus'))
    expect(getBoardState().board?.me.xp).toBe(55)
    const res = await saveGroupFocus('g1abcdefgh', { enabled: false, lessons: [], from: 'now' })
    expect(res.ok).toBe(true)
    expect(getBoardState().me?.groups[0]?.focus).toEqual({ enabled: false, lessons: [] })
  })
})
