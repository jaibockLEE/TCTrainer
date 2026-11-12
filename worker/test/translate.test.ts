import { describe, expect, it, vi } from 'vitest'
import { CSRF_HEADER, CSRF_HEADER_VALUE, TRANSLATE_MAX_CHARS } from '../../shared'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
const { default: worker } = await import('../index')
const { translatable, TRANSLATE_MODEL } = await import('../translate')
import type { Env } from '../env'

const ctx = { waitUntil() {} } as unknown as ExecutionContext
function makeEnv(extra: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    PUSH: {} as Env['PUSH'],
    SITE_URL: 'https://example.test',
    ...extra,
  }
}
const ask = (body: unknown, headers: Record<string, string> = {}, method = 'POST') =>
  new Request('https://example.test/api/translate', {
    method,
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    headers: { Origin: 'https://example.test', [CSRF_HEADER]: CSRF_HEADER_VALUE, 'CF-Connecting-IP': '203.0.113.9', ...headers },
  })
const call = (req: Request, env: Env) => worker.fetch!(req as never, env, ctx)
const fakeAi = (english = 'The weather is nice today.') => {
  const run = vi.fn(async () => ({ translated_text: ` ${english} ` }))
  return { run }
}

describe('translatable', () => {
  it('trims and collapses whitespace, and needs some Chinese', () => {
    expect(translatable('  今天  天氣\n很好 ')).toBe('今天 天氣 很好')
    expect(translatable('hello')).toBeNull()
    expect(translatable('')).toBeNull()
    expect(translatable(42)).toBeNull()
  })
  it('refuses text over the size cap', () => {
    expect(translatable('好'.repeat(TRANSLATE_MAX_CHARS))).not.toBeNull()
    expect(translatable('好'.repeat(TRANSLATE_MAX_CHARS + 1))).toBeNull()
  })
})

describe('POST /api/translate', () => {
  it('translates Chinese to English with the model', async () => {
    const AI = fakeAi()
    const res = await call(ask({ text: '今天天氣很好。' }), makeEnv({ AI }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ english: 'The weather is nice today.' })
    expect(AI.run).toHaveBeenCalledWith(TRANSLATE_MODEL, { text: '今天天氣很好。', source_lang: 'zh', target_lang: 'en' })
  })

  it('answers 503 without the AI binding, or when the model fails or returns nothing', async () => {
    expect((await call(ask({ text: '你好' }), makeEnv())).status).toBe(503)
    const broken = { run: vi.fn(async () => { throw new Error('boom') }) }
    expect((await call(ask({ text: '你好' }), makeEnv({ AI: broken }))).status).toBe(503)
    expect((await call(ask({ text: '你好' }), makeEnv({ AI: fakeAi('') }))).status).toBe(503)
  })

  it('refuses bad bodies and text without Chinese', async () => {
    const AI = fakeAi()
    for (const body of ['not json', { text: 'hello' }, { text: '' }, {}, { text: '好'.repeat(TRANSLATE_MAX_CHARS + 1) }]) {
      expect((await call(ask(body), makeEnv({ AI }))).status).toBe(400)
    }
    expect(AI.run).not.toHaveBeenCalled()
  })

  it('needs the CSRF header and the same origin, and only takes POST', async () => {
    const AI = fakeAi()
    expect((await call(ask({ text: '你好' }, { [CSRF_HEADER]: '' }), makeEnv({ AI }))).status).toBe(403)
    expect((await call(ask({ text: '你好' }, { Origin: 'https://evil.test' }), makeEnv({ AI }))).status).toBe(403)
    expect((await call(ask(null, {}, 'GET'), makeEnv({ AI }))).status).toBe(404)
    expect(AI.run).not.toHaveBeenCalled()
  })

  it('is rate limited per address (an IPv6 /64 is one address)', async () => {
    const AI = fakeAi()
    const keys: string[] = []
    const TRANSLATE_LIMIT = { limit: vi.fn(async ({ key }: { key: string }) => { keys.push(key); return { success: keys.length < 2 } }) }
    const env = makeEnv({ AI, TRANSLATE_LIMIT })
    expect((await call(ask({ text: '你好' }, { 'CF-Connecting-IP': '2001:db8:1:2:aaaa::1' }), env)).status).toBe(200)
    const res = await call(ask({ text: '再見' }, { 'CF-Connecting-IP': '2001:db8:1:2:bbbb::2' }), env)
    expect(res.status).toBe(429)
    expect(keys).toEqual(['2001:db8:1:2::/64', '2001:db8:1:2::/64'])
    expect(AI.run).toHaveBeenCalledTimes(1)
  })
})
