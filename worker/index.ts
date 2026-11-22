// The Worker: a small router. Requests to /api/* come here first (see wrangler.jsonc);
// everything else is static files from app/dist.
//   /api/push/*            opt-in reminder notifications (worker/push.ts)
//   /api/config            which optional features are on
//   /api/translate         machine translation for the Camera and Handwriting tools (worker/translate.ts)
//   /api/feedback          learners' feedback, signed in or not (worker/feedback.ts; needs only D1). The owner reads it
//                          through /api/admin/feedback (an account route, super admin only)
//   /api/super/admin-invites, /api/admin-invites/redeem   one-time admin invite links (worker/routes/adminInvites.ts)
//   /api/{auth,sync,account}/*, /api/board*   accounts, sync, leaderboard: dark unless the
//                          flag is '1' AND the D1 database is bound (otherwise 404)
import type { ConfigResponse } from '../shared'
import { withPendingCookie } from './auth/session'
import { getDb } from './db'
import type { Env } from './env'
import { feedbackAdminRoutes, handleFeedback } from './feedback'
import { csrfCheck, errorResponse, json } from './http'
import { moveNow, moveResponse } from './moveRedirect'
import { handlePush, runScheduled } from './push'
import { accountRoutes } from './routes/account'
import { adminRoutes } from './routes/admin'
import { adminInviteRoutes } from './routes/adminInvites'
import { authRoutes } from './routes/auth'
import { runRetention, RETENTION_CRON } from './retentionJob'
import './board/register'
import { boardRoutes } from './routes/board'
import { syncRoutes } from './routes/sync'
import { teacherRoutes } from './routes/teacher'
import { handleTranslate } from './translate'
import type { RouteHandler } from './routes/types'

export { PushStore } from './push'
export type { Env } from './env'

const hasDb = (env: Env) => !!(env.DB || env.TEST_DB)
export const accountsEnabled = (env: Env) => env.FEATURE_ACCOUNTS === '1' && hasDb(env)
/** The leaderboard needs accounts, so it is off whenever accounts are. */
export const leaderboardEnabled = (env: Env) => accountsEnabled(env) && env.FEATURE_LEADERBOARD === '1'

const ACCOUNT_ROUTES: RouteHandler[] = [authRoutes, syncRoutes, accountRoutes, adminRoutes, teacherRoutes, feedbackAdminRoutes, adminInviteRoutes]
const isAccountPath = (p: string) => /^\/api\/(auth|sync|account|admin|teacher|super|admin-invites)(\/|$)/.test(p)
const isBoardPath = (p: string) => p === '/api/board' || p.startsWith('/api/board/')

/** "Error: D1_ERROR: no such column: last_active" style text for the log: a name and a short message, never an address. */
export function describeFailure(e: unknown): string {
  const name = e instanceof Error ? e.name : typeof e
  const message = e instanceof Error ? e.message : ''
  return `${name}: ${message.replace(/[^\s@<>]*@[^\s@<>]*/g, '[address]').replace(/\s+/g, ' ').slice(0, 200)}`
}

export async function handleRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const moved = moveResponse(request, env, moveNow(env))
  if (moved) return moved
  const path = new URL(request.url).pathname
  if (path.startsWith('/api/push/')) return handlePush(request, env, path)

  if (path === '/api/config') {
    const config: ConfigResponse = { accounts: accountsEnabled(env), leaderboard: leaderboardEnabled(env) }
    return json(config)
  }

  if (path === '/api/translate') return handleTranslate(request, env, ctx)
  if (path === '/api/feedback') return handleFeedback(request, env)

  const account = isAccountPath(path)
  const board = isBoardPath(path)
  if (account || board) {
    const on = board ? leaderboardEnabled(env) : accountsEnabled(env)
    const db = on ? getDb(env) : null
    if (!db) return errorResponse('not_found')
    const blocked = csrfCheck(request)
    if (blocked) return blocked
    const handlers = board ? [boardRoutes] : ACCOUNT_ROUTES
    try {
      for (const h of handlers) {
        const res = await h({ request, env, ctx, db, path })
        if (res) return withPendingCookie(request, res)
      }
    } catch (e) {
      // An unexpected failure (typically the database: a missing table or column, D1 being unavailable) becomes a
      // clean 503 the app understands, and a PII-free log line that names the cause for `wrangler tail`.
      console.error(`api: ${request.method} ${path} failed: ${describeFailure(e)}`)
      return errorResponse('unavailable')
    }
    return errorResponse('not_found')
  }

  return env.ASSETS.fetch(request)
}

export default {
  fetch: handleRequest,
  async scheduled(controller, env, ctx) {
    if (controller.cron === RETENTION_CRON) {
      // Daily retention job: its own cron, so it never slows the 5-minute push tick.
      ctx.waitUntil(runRetention(env).then(() => undefined, (e) => console.log('retention: failed', e instanceof Error ? e.name : 'error')))
      return
    }
    runScheduled(env, ctx)
  },
} satisfies ExportedHandler<Env>
