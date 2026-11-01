import { errorResponse } from '../http'
import type { RouteHandler } from './types'

/** Handles /api/auth/*. Filled in by a later work package. */
export const authRoutes: RouteHandler = async ({ path }) => {
  if (!path.startsWith('/api/auth/')) return null
  return errorResponse('not_implemented', 'not implemented')
}
