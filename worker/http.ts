import { CSRF_HEADER, CSRF_HEADER_VALUE, ERROR_STATUS, type ErrorCode } from '../shared'

export const json = (data: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })

export const errorResponse = (code: ErrorCode, message?: string, status = ERROR_STATUS[code]) =>
  json(message ? { error: code, message } : { error: code }, status)

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * CSRF defence for the account routes (on top of SameSite=Strict cookies): every mutating request
 * must come from this site's own origin (when the browser sends Origin) and carry the custom header,
 * which cross-site forms cannot set. Returns an error response, or null when the request may go on.
 */
export function csrfCheck(request: Request): Response | null {
  if (SAFE_METHODS.has(request.method)) return null
  const origin = request.headers.get('Origin')
  if (origin !== null && origin !== new URL(request.url).origin) return errorResponse('forbidden')
  if (request.headers.get(CSRF_HEADER) !== CSRF_HEADER_VALUE) return errorResponse('forbidden')
  return null
}
