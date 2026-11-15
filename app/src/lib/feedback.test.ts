import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  asFeedbackPage, currentLang, deleteFeedback, draftState, feedbackFailureCopy, inboxFailureCopy, listFeedback, mapFeedbackStatus,
  markFeedbackRead, sendFeedback,
} from './feedback'

afterEach(() => { vi.unstubAllGlobals() })

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('draftState (the live count)', () => {
  it('counts the cleaned text and knows the limits', () => {
    expect(draftState('')).toEqual({ length: 0, tooShort: true, tooLong: false, ready: false })
    expect(draftState('   123456789  \n\n')).toMatchObject({ length: 9, tooShort: true })
    expect(draftState('1234567890')).toMatchObject({ length: 10, ready: true })
    expect(draftState('x'.repeat(2001))).toMatchObject({ length: 2001, tooLong: true, ready: false })
    expect(draftState('a\r\n\r\n\r\n\r\nbcdefghij').length).toBe(12) // 'a\n\nbcdefghij'
  })
})

describe('sendFeedback', () => {
  it('posts the cleaned message as JSON with the CSRF header and same-origin credentials', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(200, { ok: true }) })
    expect(await sendFeedback({ category: 'idea', message: '  More stories please!  ', appVersion: '2026-11-15 09:30', lang: 'en-GB' })).toEqual({ ok: true })
    const [c] = calls
    expect(c!.url).toBe('/api/feedback')
    expect(c!.init.method).toBe('POST')
    expect(c!.init.credentials).toBe('same-origin')
    expect(c!.init.headers).toMatchObject({ 'X-TCT': '1', 'Content-Type': 'application/json' })
    expect(JSON.parse(c!.init.body as string)).toEqual({ category: 'idea', message: 'More stories please!', appVersion: '2026-11-15 09:30', lang: 'en-GB' })
  })

  it('drops invalid optional fields and refuses an invalid message without a request', async () => {
    const fetch = vi.fn(async () => reply(200, { ok: true }))
    vi.stubGlobal('fetch', fetch)
    await sendFeedback({ category: 'bug', message: 'It crashed on lesson 2.', appVersion: '<x>', lang: 'nope nope' })
    expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ category: 'bug', message: 'It crashed on lesson 2.' })
    expect(await sendFeedback({ category: 'bug', message: 'short' })).toEqual({ ok: false, kind: 'invalid' })
    expect(await sendFeedback({ category: 'spam' as never, message: 'It crashed on lesson 2.' })).toEqual({ ok: false, kind: 'invalid' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('maps failures to calm copy', async () => {
    expect(mapFeedbackStatus(429)).toBe('rate_limited')
    expect(mapFeedbackStatus(503)).toBe('unavailable')
    expect(mapFeedbackStatus(400)).toBe('invalid')
    expect(mapFeedbackStatus(500)).toBe('other')
    expect(feedbackFailureCopy('rate_limited')).toBe("You've sent a lot of feedback today. Please try again tomorrow.")
    expect(feedbackFailureCopy('unavailable')).toContain("Feedback isn't available right now")
    vi.stubGlobal('fetch', async () => reply(429, { error: 'rate_limited' }))
    expect(await sendFeedback({ category: 'other', message: 'Hello there, nice app' })).toEqual({ ok: false, kind: 'rate_limited' })
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    expect(await sendFeedback({ category: 'other', message: 'Hello there, nice app' })).toEqual({ ok: false, kind: 'other' })
    vi.stubGlobal('navigator', { onLine: false, language: 'en' })
    expect(await sendFeedback({ category: 'other', message: 'Hello there, nice app' })).toEqual({ ok: false, kind: 'offline' })
  })

  it('reads the interface language only when it is a plain tag', () => {
    vi.stubGlobal('navigator', { language: 'zh-TW', onLine: true })
    expect(currentLang()).toBe('zh-TW')
    vi.stubGlobal('navigator', { language: 'x<y>', onLine: true })
    expect(currentLang()).toBeUndefined()
  })
})

describe('feedback inbox client', () => {
  it('parses a page defensively', () => {
    expect(asFeedbackPage(null)).toBeNull()
    const p = asFeedbackPage({ items: [{ id: 'a', message: '<b>hi</b>', category: 'weird', created: 5, signedIn: true, read: 1 }, { nope: 1 }], page: 2, pageSize: 50, total: 51, unread: 3 })
    expect(p).toEqual({ items: [{ id: 'a', created: 5, category: 'other', message: '<b>hi</b>', signedIn: true, userAgent: '', appVersion: '', lang: '', read: false }], page: 2, pageSize: 50, total: 51, unread: 3 })
  })

  it('lists with page and filter, marks read and deletes with the CSRF header on writes', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return init.method === 'GET' ? reply(200, { items: [], page: 1, pageSize: 50, total: 0, unread: 0 }) : reply(200, { ok: true })
    })
    expect((await listFeedback(2, true)).ok).toBe(true)
    expect((await markFeedbackRead('id-1', true)).ok).toBe(true)
    expect((await deleteFeedback('id/../x')).ok).toBe(true)
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual(['GET /api/admin/feedback?page=2&filter=unread', 'POST /api/admin/feedback/id-1/read', 'DELETE /api/admin/feedback/id%2F..%2Fx'])
    expect(calls[0]!.init.headers).toEqual({})
    expect(calls[1]!.init.headers).toMatchObject({ 'X-TCT': '1' })
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ read: true })
  })

  it('reports 403 and 503 calmly', async () => {
    vi.stubGlobal('fetch', async () => reply(403, { error: 'forbidden' }))
    expect(await listFeedback(1, false)).toEqual({ ok: false, kind: 'forbidden' })
    vi.stubGlobal('fetch', async () => reply(503, { error: 'unavailable' }))
    expect(await listFeedback(1, false)).toEqual({ ok: false, kind: 'unavailable' })
    expect(inboxFailureCopy('unavailable')).toBe("Feedback isn't available right now.")
  })
})
