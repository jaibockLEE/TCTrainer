import { errorResponse } from '../http'
import type { RouteHandler } from './types'

/** Handles /api/sync/*. Filled in by a later work package. */
export const syncRoutes: RouteHandler = async ({ path }) => {
  if (!path.startsWith('/api/sync/')) return null
  return errorResponse('not_implemented', 'not implemented')
}
