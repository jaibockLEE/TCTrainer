import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEACHER_ACCESS } from './labels'
import {
  approveRequest, askFailureCopy, asMyRequest, asRequestList, cardState, declineRequest, decideFailureCopy, formatWhen, getMyRequest, listTeacherRequests,
  mapTeacherFailure, requestTeachersPage, sendRequest, takeTeachersRequest, type TeacherFailure,
} from './teacher'

afterEach(() => { vi.unstubAllGlobals() })

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('teacher client: mapping and copy', () => {
  it('maps statuses', () => {
    expect(mapTeacherFailure(401)).toBe('unauthorised')
    expect(mapTeacherFailure(403)).toBe('forbidden')
    expect(mapTeacherFailure(400)).toBe('bad_request')
    expect(mapTeacherFailure(404)).toBe('not_found')
    expect(mapTeacherFailure(409)).toBe('conflict')
    expect(mapTeacherFailure(429)).toBe('rate')
    expect(mapTeacherFailure(503)).toBe('other')
  })
  it('every failure has calm copy', () => {
    const kinds: TeacherFailure[] = ['network', 'unauthorised', 'forbidden', 'bad_request', 'rate', 'not_found', 'conflict', 'other']
    for (const k of kinds) {
      expect(askFailureCopy(k).length).toBeGreaterThan(10)
      expect(decideFailureCopy(k).length).toBeGreaterThan(10)
    }
    expect(askFailureCopy('rate')).toBe(TEACHER_ACCESS.rate)
    expect(askFailureCopy('bad_request')).toBe(TEACHER_ACCESS.noteBad)
  })
})

describe('teacher client: parsing', () => {
  it('reads my request and drops anything unexpected', () => {
    expect(asMyRequest({ status: 'pending', created: 5, note: 'hi' })).toEqual({ status: 'pending', created: 5, note: 'hi' })
    expect(asMyRequest({ status: 'none' })).toEqual({ status: 'none', created: undefined, note: undefined })
    expect(asMyRequest({ status: 'weird' })).toBeNull()
    expect(asMyRequest(null)).toBeNull()
  })
  it('reads the owner list, skipping rows without an id and email', () => {
    expect(asRequestList({ requests: [{ id: 'a', email: 'a@x.test', nickname: 'Quick Panda', note: 'n', created: 3 }, { nope: 1 }, { id: 'b', email: 'b@x.test' }] })).toEqual([
      { id: 'a', email: 'a@x.test', nickname: 'Quick Panda', note: 'n', created: 3 },
      { id: 'b', email: 'b@x.test', nickname: '', note: '', created: 0 },
    ])
    expect(asRequestList({})).toBeNull()
  })
  it('formats a date, and nothing for a missing one', () => {
    expect(formatWhen(0)).toBe('')
    expect(formatWhen(Date.UTC(2026, 10, 3, 12))).toMatch(/2026/)
  })
})

describe('teacher client: calls', () => {
  it('sends the CSRF header on writes only, trims the note and omits an empty one', async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body: init.body as string | undefined })
      return init.method === 'GET' ? reply(200, { status: 'none' }) : reply(201, { status: 'pending', created: 1, note: 'x' })
    })
    expect((await getMyRequest()).ok).toBe(true)
    expect((await sendRequest('  Class 3B  ')).ok).toBe(true)
    expect((await sendRequest('   ')).ok).toBe(true)
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /api/teacher/request', 'POST /api/teacher/request', 'POST /api/teacher/request'])
    expect(Object.keys(calls[0]!.headers)).toEqual([])
    expect(Object.keys(calls[1]!.headers).length).toBeGreaterThan(0)
    expect(JSON.parse(calls[1]!.body!)).toEqual({ note: 'Class 3B' })
    expect(JSON.parse(calls[2]!.body!)).toEqual({})
  })

  it('lists, approves and declines for the owner (id is URL-encoded)', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`)
      return init.method === 'GET' ? reply(200, { requests: [{ id: 'u1', email: 'a@x.test', nickname: 'N', note: '', created: 1 }] }) : reply(200, { ok: true })
    })
    const list = await listTeacherRequests()
    expect(list.ok && list.data).toHaveLength(1)
    expect((await approveRequest('u 1')).ok).toBe(true)
    expect((await declineRequest('u2')).ok).toBe(true)
    expect(calls).toEqual(['GET /api/admin/teacher-requests', 'POST /api/admin/teacher-requests/u%201/approve', 'POST /api/admin/teacher-requests/u2/decline'])
  })

  it('reports failures without throwing', async () => {
    vi.stubGlobal('fetch', async () => reply(403, { error: 'forbidden' }))
    expect(await listTeacherRequests()).toEqual({ ok: false, kind: 'forbidden' })
    vi.stubGlobal('fetch', async () => reply(429, { error: 'rate_limited' }))
    expect(await sendRequest('x')).toEqual({ ok: false, kind: 'rate' })
    vi.stubGlobal('fetch', async () => { throw new Error('offline') })
    expect(await getMyRequest()).toEqual({ ok: false, kind: 'network' })
    vi.stubGlobal('fetch', async () => reply(200, { status: 'nonsense' }))
    expect(await getMyRequest()).toEqual({ ok: false, kind: 'other' })
  })
})

describe('card state', () => {
  it('hides for teachers and while unknown; otherwise follows the request', () => {
    expect(cardState(true, { status: 'pending' })).toBe('hidden')
    expect(cardState(false, null)).toBe('hidden')
    expect(cardState(false, { status: 'none' })).toBe('none')
    expect(cardState(false, { status: 'pending' })).toBe('pending')
    expect(cardState(false, { status: 'declined' })).toBe('declined')
    expect(cardState(false, { status: 'approved' })).toBe('approved')
  })
})

describe('the For teachers hand-off from the intro', () => {
  it('is read once', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
    expect(takeTeachersRequest()).toBe(false)
    requestTeachersPage()
    expect(takeTeachersRequest()).toBe(true)
    expect(takeTeachersRequest()).toBe(false)
  })
  it('never throws when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } })
    expect(() => requestTeachersPage()).not.toThrow()
    expect(takeTeachersRequest()).toBe(false)
  })
})

describe('wording', () => {
  it('counts requests', () => {
    expect(TEACHER_ACCESS.listCount(0)).toBe('No requests waiting')
    expect(TEACHER_ACCESS.listCount(1)).toBe('1 request waiting')
    expect(TEACHER_ACCESS.listCount(3)).toBe('3 requests waiting')
  })
})
