import { errorResponse } from '../http'
import type { RouteHandler } from './types'

/** Handles /api/account/*. Filled in by a later work package. */
export const accountRoutes: RouteHandler = async ({ path }) => {
  if (!path.startsWith('/api/account/')) return null
  return errorResponse('not_implemented', 'not implemented')
}
