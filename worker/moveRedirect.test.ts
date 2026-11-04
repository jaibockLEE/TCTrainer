import { describe, expect, it } from 'vitest'
import { moveResponse, parseMoveDate } from './moveRedirect'

const env = { SITE_URL: 'https://tctrainer.app', OLD_HOST: 'tctrainer.jaibock.workers.dev', MOVE_REDIRECT_AFTER: '2027-01-04' }
const BEFORE = Date.UTC(2027, 0, 3, 23, 59, 59)
const AFTER = Date.UTC(2027, 0, 4, 0, 0, 0)
const req = (url: string, method = 'GET') => new Request(url, { method })

describe('parseMoveDate', () => {
  it('accepts real ISO dates as UTC midnight', () => expect(parseMoveDate('2027-01-04')).toBe(Date.UTC(2027, 0, 4)))
  it.each([undefined, '', 'soon', '2027-13-01', '2027-02-30', '2027-1-4', '2027-01-04T00:00:00Z'])('rejects %s', (v) => expect(parseMoveDate(v)).toBeNull())
})

describe('www redirect', () => {
  it('301s to the bare domain keeping path and query', () => {
    const r = moveResponse(req('https://www.tctrainer.app/lesson/3?x=1&y=2'), env, BEFORE)!
    expect(r.status).toBe(301)
    expect(r.headers.get('Location')).toBe('https://tctrainer.app/lesson/3?x=1&y=2')
  })
  it('is case-insensitive, ignores ports and works on the root', () => {
    expect(moveResponse(req('https://WWW.TCTrainer.App:443/'), env, BEFORE)!.headers.get('Location')).toBe('https://tctrainer.app/')
  })
  it('uses 308 for non-GET so the method survives', () => {
    expect(moveResponse(req('https://www.tctrainer.app/api/x', 'POST'), env, BEFORE)!.status).toBe(308)
  })
  it('redirects regardless of the date vars', () => {
    expect(moveResponse(req('https://www.tctrainer.app/'), { SITE_URL: env.SITE_URL }, 0)!.status).toBe(301)
  })
})

describe('old host', () => {
  const old = (p = '/') => req('https://tctrainer.jaibock.workers.dev' + p)
  it('serves normally before the date (even one second before)', () => {
    expect(moveResponse(old(), env, BEFORE)).toBeNull()
    expect(moveResponse(old('/api/config'), env, BEFORE)).toBeNull()
  })
  it('301s GET and HEAD from the date on, keeping path and query', () => {
    // A #join=CODE fragment never reaches the server; the browser re-attaches it to the Location target by itself.
    const r = moveResponse(old('/some/path/?a=b'), env, AFTER)!
    expect(r.status).toBe(301)
    expect(r.headers.get('Location')).toBe('https://tctrainer.app/some/path/?a=b')
    expect(moveResponse(req('https://tctrainer.jaibock.workers.dev/', 'HEAD'), env, AFTER)!.status).toBe(301)
  })
  it('matches host case-insensitively and with a port or trailing dot', () => {
    expect(moveResponse(req('https://TCTrainer.Jaibock.Workers.Dev:8443/x'), env, AFTER)!.status).toBe(301)
    expect(moveResponse(req('https://tctrainer.jaibock.workers.dev./x'), env, AFTER)!.status).toBe(301)
    expect(moveResponse(old(), { ...env, OLD_HOST: 'TCTrainer.Jaibock.Workers.Dev' }, AFTER)!.status).toBe(301)
  })
  it('answers /api/* with a 410 JSON, no-store, for every method and never a redirect', async () => {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      const r = moveResponse(req('https://tctrainer.jaibock.workers.dev/api/sync/push', method), env, AFTER)!
      expect(r.status).toBe(410)
      expect(r.headers.get('Location')).toBeNull()
      expect(r.headers.get('Cache-Control')).toBe('no-store')
      expect(r.headers.get('Content-Type')).toContain('application/json')
      expect(await r.json()).toEqual({ error: 'moved', message: 'This address has moved to tctrainer.app', url: 'https://tctrainer.app' })
    }
    expect(moveResponse(old('/api'), env, AFTER)!.status).toBe(410)
  })
  it('does not treat /apiary as an API path', () => expect(moveResponse(old('/apiary'), env, AFTER)!.status).toBe(301))
  it('lets non-GET non-API requests through', () => {
    expect(moveResponse(req('https://tctrainer.jaibock.workers.dev/', 'POST'), env, AFTER)).toBeNull()
  })
  it.each([undefined, '', 'garbage', '2027-02-30'])('never redirects when MOVE_REDIRECT_AFTER is %s', (v) => {
    expect(moveResponse(old(), { ...env, MOVE_REDIRECT_AFTER: v }, AFTER + 1e12)).toBeNull()
    expect(moveResponse(old('/api/x'), { ...env, MOVE_REDIRECT_AFTER: v }, AFTER + 1e12)).toBeNull()
  })
  it('never redirects without OLD_HOST', () => {
    expect(moveResponse(old(), { ...env, OLD_HOST: undefined }, AFTER)).toBeNull()
  })
})

describe('everything else', () => {
  it('never redirects the new host, on any date or method', () => {
    for (const t of [0, BEFORE, AFTER, AFTER + 1e12]) {
      expect(moveResponse(req('https://tctrainer.app/api/x', 'POST'), env, t)).toBeNull()
      expect(moveResponse(req('https://tctrainer.app/?q=1'), env, t)).toBeNull()
      expect(moveResponse(req('https://TCTrainer.app:443/'), env, t)).toBeNull()
    }
  })
  it('ignores unrelated hosts and a missing or invalid SITE_URL', () => {
    expect(moveResponse(req('http://localhost:8787/'), env, AFTER)).toBeNull()
    expect(moveResponse(req('https://tctrainer.jaibock.workers.dev/'), { ...env, SITE_URL: undefined }, AFTER)).toBeNull()
    expect(moveResponse(req('https://tctrainer.jaibock.workers.dev/'), { ...env, SITE_URL: 'nope' }, AFTER)).toBeNull()
  })
})
