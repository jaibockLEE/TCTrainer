// POST /api/translate {text} -> {english}: a machine translation of a short piece of Chinese (the Camera and Handwriting
// tools' "English" switch). Workers AI (binding AI) runs the model; only the text is sent, never a photo or drawing.
// Guarded by the CSRF check, a size cap, a per-address rate limit (binding TRANSLATE_LIMIT, when bound) and the edge cache
// (the same text is translated once per data centre and kept 30 days). Without the AI binding it answers 503.
import { TRANSLATE_MAX_CHARS, type TranslateResponse } from '../shared'
import type { Env } from './env'
import { csrfCheck, errorResponse, json } from './http'
import { clientIp, ipRateKey } from './ip'

export const TRANSLATE_MODEL = '@cf/meta/m2m100-1.2b'
const CACHE_SECONDS = 30 * 24 * 3600
const HANZI = /[㐀-鿿豈-﫿]/

/** The text worth translating: trimmed, inner whitespace runs collapsed; null when empty, too long or without Chinese. */
export function translatable(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t || [...t].length > TRANSLATE_MAX_CHARS || !HANZI.test(t)) return null
  return t
}

async function cacheKey(text: string): Promise<Request> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${TRANSLATE_MODEL}\n${text}`))
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return new Request(`https://translate.cache/${hex}`)
}

const edgeCache = (): Cache | null => (typeof caches !== 'undefined' && 'default' in caches ? (caches as unknown as { default: Cache }).default : null)

export async function handleTranslate(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST') return errorResponse('not_found')
  const blocked = csrfCheck(request)
  if (blocked) return blocked
  if (!env.AI) return errorResponse('unavailable')

  let body: unknown
  try { body = await request.json() } catch { return errorResponse('bad_request') }
  const text = translatable((body as { text?: unknown } | null)?.text)
  if (!text) return errorResponse('bad_request')

  const cache = edgeCache()
  const key = await cacheKey(text)
  const hit = await cache?.match(key).catch(() => undefined)
  if (hit) return json((await hit.json()) as TranslateResponse)

  if (env.TRANSLATE_LIMIT) {
    const { success } = await env.TRANSLATE_LIMIT.limit({ key: ipRateKey(clientIp(request)) })
    if (!success) return errorResponse('rate_limited')
  }

  let english: string
  try {
    const out = (await env.AI.run(TRANSLATE_MODEL, { text, source_lang: 'zh', target_lang: 'en' })) as { translated_text?: unknown }
    english = typeof out?.translated_text === 'string' ? out.translated_text.trim() : ''
  } catch (e) {
    console.error(`translate: failed: ${e instanceof Error ? e.name : 'error'}`)
    return errorResponse('unavailable')
  }
  if (!english) return errorResponse('unavailable')

  const result: TranslateResponse = { english }
  if (cache) {
    const stored = new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` } })
    ctx.waitUntil(cache.put(key, stored).catch(() => undefined))
  }
  return json(result)
}
