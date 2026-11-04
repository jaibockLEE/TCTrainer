// Host routing for the move from the old workers.dev address to the canonical domain (see CLAUDE.md "Two hosts").
//   www.<canonical>   -> 301 to the canonical origin, same path and query (308 for non-GET so a POST is not turned into a GET)
//   OLD_HOST          -> served normally until MOVE_REDIRECT_AFTER (UTC midnight, ISO date); from then on GET/HEAD get a 301 to the
//                        canonical origin and /api/* gets a 410 JSON "moved" (never a redirect: POSTs must not silently re-send
//                        to another origin)
//   anything else     -> untouched. Missing or invalid vars never redirect (the safe default).
import type { Env } from './env'

export interface MoveEnv {
  SITE_URL?: string
  OLD_HOST?: string
  MOVE_REDIRECT_AFTER?: string
}

/** Lower-case host without port or a trailing dot. */
export const normalizeHost = (h: string) => h.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')

/** "2027-01-04" -> UTC midnight in ms; anything that is not a real calendar date -> null. */
export function parseMoveDate(s: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s ?? '').trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = Date.UTC(y, mo - 1, d)
  const back = new Date(t)
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t : null
}

/** A Response to send instead of serving the request, or null to carry on. */
export function moveResponse(request: Request, env: MoveEnv, now: number): Response | null {
  let url: URL
  let canonical: URL
  try {
    url = new URL(request.url)
    canonical = new URL(env.SITE_URL ?? '')
  } catch {
    return null
  }
  const host = normalizeHost(url.host)
  const canonicalHost = normalizeHost(canonical.host)
  if (host === canonicalHost) return null
  const target = canonical.origin + url.pathname + url.search
  const safe = request.method === 'GET' || request.method === 'HEAD'

  if (host === 'www.' + canonicalHost) {
    return new Response(null, { status: safe ? 301 : 308, headers: { Location: target } })
  }

  if (env.OLD_HOST && host === normalizeHost(env.OLD_HOST)) {
    const after = parseMoveDate(env.MOVE_REDIRECT_AFTER)
    if (after === null || now < after) return null
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const body = { error: 'moved', message: `This address has moved to ${canonicalHost}`, url: canonical.origin }
      return new Response(JSON.stringify(body), {
        status: 410,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }
    // A fragment (#join=CODE) is never sent to the server; the browser re-attaches it to the redirect target on its own.
    if (safe) return new Response(null, { status: 301, headers: { Location: target } })
  }
  return null
}

export const moveNow = (env: Env) => (env.TEST_NOW ?? Date.now)()
