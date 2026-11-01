import type { Db } from '../db'
import type { Env } from '../env'

/** What a route module gets: the request, the environment, its database and the full request path. */
export interface RouteContext {
  request: Request
  env: Env
  ctx: ExecutionContext
  db: Db
  path: string
}

/** Returns a response, or null when the path is not one of this module's routes. */
export type RouteHandler = (c: RouteContext) => Promise<Response | null>
