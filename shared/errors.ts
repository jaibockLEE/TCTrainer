import type { ErrorCode } from './types'

/** HTTP status for each error code. */
export const ERROR_STATUS: Record<ErrorCode, number> = {
  not_found: 404,
  not_implemented: 501,
  bad_request: 400,
  forbidden: 403,
  unauthorized: 401,
  too_large: 413,
  rate_limited: 429,
  bad_code: 400,
  too_many_attempts: 429,
  conflict: 409,
  upgrade_required: 426,
  unavailable: 503,
  age_required: 400,
}
