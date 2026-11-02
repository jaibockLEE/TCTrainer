import { afterEach, describe, expect, it, vi } from 'vitest'
import { addAdmin, adminFailureCopy, listAdmins, mapAdminFailure, removeAdmin } from './admins'

afterEach(() => { vi.unstubAllGlobals() })

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('admins client', () => {
  it('maps statuses to calm failures', () => {
    expect(mapAdminFailure(401)).toBe('unauthorised')
    expect(mapAdminFailure(403)).toBe('forbidden')
    expect(mapAdminFailure(400)).toBe('bad_request')
    expect(mapAdminFailure(409)).toBe('full')
    expect(mapAdminFailure(500)).toBe('other')
    for (const k of ['network', 'forbidden', 'unauthorised', 'bad_request', 'full', 'other'] as const) expect(adminFailureCopy(k).length).toBeGreaterThan(10)
  })

  it('lists, adds and removes with the CSRF header on writes only', async () => {
    const calls: { method: string; headers: Record<string, string>; body?: string }[] = []
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      calls.push({ method: String(init.method), headers: init.headers as Record<string, string>, body: init.body as string | undefined })
      if (init.method === 'GET') return reply(200, { superAdmin: 'o@x.test', admins: [{ email: 'a@x.test', signedUp: false, since: 5 }, { nope: 1 }], limit: 100 })
      return reply(200, { ok: true, signedUp: false })
    })
    const list = await listAdmins()
    expect(list).toEqual({ ok: true, data: { superAdmin: 'o@x.test', admins: [{ email: 'a@x.test', signedUp: false, since: 5 }], limit: 100 } })
    expect((await addAdmin('b@x.test')).ok).toBe(true)
    expect((await removeAdmin('b@x.test')).ok).toBe(true)
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST', 'DELETE'])
    expect(Object.keys(calls[0]!.headers)).toEqual([])
    expect(Object.keys(calls[1]!.headers).length).toBeGreaterThan(0)
    expect(JSON.parse(calls[2]!.body!)).toEqual({ email: 'b@x.test' })
  })

  it('reports 403 and network errors without throwing', async () => {
    vi.stubGlobal('fetch', async () => reply(403, { error: 'forbidden' }))
    expect(await listAdmins()).toEqual({ ok: false, kind: 'forbidden' })
    vi.stubGlobal('fetch', async () => { throw new Error('offline') })
    expect(await addAdmin('a@x.test')).toEqual({ ok: false, kind: 'network' })
  })
})
