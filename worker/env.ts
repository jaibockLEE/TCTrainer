import type { Db } from './db'
import type { PushStore } from './push'

export interface Env {
  ASSETS: Fetcher
  PUSH: DurableObjectNamespace<PushStore>
  /** The site's address, used as the VAPID contact. */
  SITE_URL: string
  /** The old host (e.g. tctrainer.jaibock.workers.dev) that keeps serving until MOVE_REDIRECT_AFTER, then redirects to SITE_URL. */
  OLD_HOST?: string
  /** ISO date (UTC, e.g. 2027-01-04) from which OLD_HOST redirects. Missing or invalid = never redirect. */
  MOVE_REDIRECT_AFTER?: string
  /** Local testing only: an extra push endpoint origin to accept (e.g. http://127.0.0.1:9911). */
  PUSH_TEST_ORIGIN?: string

  /** D1 database. Absent until the owner creates it and adds the binding (see wrangler.accounts.example.jsonc). */
  DB?: D1Database
  /** '1' turns accounts and sync on (only effective when DB exists). */
  FEATURE_ACCOUNTS?: string
  /** '1' turns the leaderboard on (only effective when DB exists). */
  FEATURE_LEADERBOARD?: string
  /** 'dev' | 'resend' | 'brevo' | 'cloudflare'. */
  EMAIL_PROVIDER?: string
  /** From address, e.g. "TC Trainer <login@mail.example.org>". */
  EMAIL_FROM?: string
  /** Secret: the email provider's API key. */
  EMAIL_API_KEY?: string
  /** Secret: HMAC key for sign-in codes. */
  AUTH_SECRET?: string
  /** 'production' | 'dev'. The dev email provider refuses to run in production. */
  ENVIRONMENT?: string
  /** Comma-separated emails allowed to sign in during the owner-only rollout (empty = everyone). */
  ALLOWLIST_EMAILS?: string
  /** The owner's email (compared case-insensitively): the super admin, who alone can grant or revoke the admin role. Also never warned or auto-deleted by the retention job. */
  SUPER_ADMIN_EMAIL?: string
  /** Secret: bearer token for owner/admin routes. */
  ADMIN_TOKEN?: string
  /** Global ceiling on sign-in emails per UTC day (default 80): a circuit breaker against abuse and quota burn. */
  DAILY_SEND_LIMIT?: string
  /** '1' lets learners choose a custom leaderboard nickname (validated, blocklisted); otherwise nicknames are generated. */
  ALLOW_CUSTOM_NAMES?: string
  /** Workers AI: runs the translation model for /api/translate (worker/translate.ts). Absent = translation answers 503. */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> }
  /** Rate limit for /api/translate, keyed by the caller's address (wrangler.jsonc ratelimits). Absent = no per-address limit. */
  TRANSLATE_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> }
  /** Rate limit for POST /api/feedback, keyed by the caller's address (wrangler.jsonc ratelimits). Absent = only the daily caps in D1. */
  FEEDBACK_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> }
  /** Tests only: a controllable clock (ms). */
  TEST_NOW?: () => number
  /** Tests only: an injected database used in place of DB. */
  TEST_DB?: Db
}
