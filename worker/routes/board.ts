import { errorResponse } from '../http'
import type { RouteHandler } from './types'

/** Handles /api/board and /api/board/*. Filled in by a later work package. */
export const boardRoutes: RouteHandler = async ({ path }) => {
  if (path !== '/api/board' && !path.startsWith('/api/board/')) return null
  return errorResponse('not_implemented', 'not implemented')
}
