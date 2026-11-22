// The daily retention job (see retention.ts for the rules). A few D1 queries per run, bounded batches.
import { logEvent, nowMs } from './auth/clock'
import { pruneLessonWeeks, purgeFocusData } from './board/focus'
import { getDb, type Db } from './db'
import { makeSender } from './email'
import { inactivityWarningEmail } from './email/templates'
import type { EmailSender } from './email/types'
import type { Env } from './env'
import { ADMIN_INVITE_KEEP_MS, DEFAULT_BATCH, DELETE_AFTER_MS, FEEDBACK_KEEP_MS, GRACE_MS, WARN_AFTER_MS, planRetention, type RetentionRow } from './retention'

/** Cron expression for the daily run (keep in sync with wrangler.jsonc). */
export const RETENTION_CRON = '17 3 * * *'

interface Raw { id: string; email: string; last_active: number; warned_at: number | null }
const toRow = (r: Raw): RetentionRow => ({ id: r.id, email: r.email, lastActive: r.last_active, warnedAt: r.warned_at })

export interface RetentionResult { warned: number; deleted: number; pruned: number }

/** No-op unless accounts are on and the database is bound. `sender` is for tests; otherwise EMAIL_PROVIDER decides. */
export async function runRetention(env: Env, sender?: EmailSender, batch = DEFAULT_BATCH): Promise<RetentionResult> {
  const out: RetentionResult = { warned: 0, deleted: 0, pruned: 0 }
  const db = env.FEATURE_ACCOUNTS === '1' ? getDb(env) : null
  if (!db) return out
  const now = nowMs(env)
  const exempt = (env.SUPER_ADMIN_EMAIL ?? '').trim().toLowerCase()

  const warnQ = await db
    .prepare(
      'SELECT id, email, last_active, warned_at FROM users WHERE last_active <= ? AND (warned_at IS NULL OR warned_at < last_active) ' +
        'AND lower(email) <> ? ORDER BY last_active LIMIT ?',
    )
    .bind(now - WARN_AFTER_MS, exempt, batch)
    .all<Raw>()
  const delQ = await db
    .prepare(
      'SELECT id, email, last_active, warned_at FROM users WHERE last_active <= ? AND warned_at >= last_active AND warned_at <= ? ' +
        'AND lower(email) <> ? ORDER BY last_active LIMIT ?',
    )
    .bind(now - DELETE_AFTER_MS, now - GRACE_MS, exempt, batch)
    .all<Raw>()
  const plan = planRetention(now, [...warnQ.results, ...delQ.results].map(toRow), { exemptEmail: exempt, batch })

  for (const id of plan.delete) {
    await deleteUser(db, id)
    out.deleted++
    await logEvent('retention-delete', 'ok', id)
  }

  if (plan.warn.length) {
    let mail: EmailSender | null = sender ?? null
    if (!mail) {
      try {
        mail = makeSender(env)
      } catch {
        await logEvent('retention-warn', 'no-sender')
      }
    }
    if (mail) {
      for (const w of plan.warn) {
        const res = await mail.send(inactivityWarningEmail(w.email, w.deleteOn, env.SITE_URL))
        if (!res.ok) {
          await logEvent('retention-warn', 'send-failed', w.id) // warned_at stays unset: retried on the next run
          continue
        }
        // Only mark warned if the learner has not become active in the meantime.
        await db.prepare('UPDATE users SET warned_at = ? WHERE id = ? AND last_active <= ?').bind(now, w.id, now - WARN_AFTER_MS).run()
        out.warned++
      }
    }
  }

  out.pruned = (await db.prepare('DELETE FROM weekly_scores WHERE updated < ?').bind(plan.pruneScoresBefore).run()).changes
  await pruneLessonWeeks(db, plan.pruneScoresBefore)
  try {
    await db.prepare('DELETE FROM feedback WHERE created_at < ?').bind(now - FEEDBACK_KEEP_MS).run()
  } catch (e) {
    // The feedback table may not exist yet (migration 0009): never let that stop the rest of the job.
    await logEvent('retention-feedback', e instanceof Error ? e.name : 'error')
  }
  try {
    await db.prepare('DELETE FROM admin_invites WHERE expires_at < ?').bind(now - ADMIN_INVITE_KEEP_MS).run()
  } catch (e) {
    // Migration 0010 may not be applied yet: same as above.
    await logEvent('retention-admin-invites', e instanceof Error ? e.name : 'error')
  }
  return out
}

/** Same deletes as the learner-requested deletion, plus reports. */
async function deleteUser(db: Db, id: string): Promise<void> {
  await purgeFocusData(db, id)
  await db.batch([
    db.prepare('DELETE FROM reports WHERE reporter_id = ? OR target_id = ? OR group_id IN (SELECT id FROM groups WHERE owner_id = ?)').bind(id, id, id),
    db.prepare('DELETE FROM weekly_scores WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM memberships WHERE user_id = ? OR group_id IN (SELECT id FROM groups WHERE owner_id = ?)').bind(id, id),
    db.prepare('DELETE FROM groups WHERE owner_id = ?').bind(id),
    db.prepare('DELETE FROM profiles WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM pages WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    db.prepare("DELETE FROM otp WHERE email IN (SELECT email FROM users WHERE id = ?) OR email IN (SELECT 'del:' || email FROM users WHERE id = ?)").bind(id, id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ])
}
