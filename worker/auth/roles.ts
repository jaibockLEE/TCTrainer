// Roles: 'super' (the owner, from SUPER_ADMIN_EMAIL), 'admin' (granted by the super admin, stored in admin_grants by
// email) and 'user'. The role is derived at request time from the environment and the database, never cached in a session.
import type { Db } from '../db'
import type { Env } from '../env'

export type Role = 'user' | 'admin' | 'super'

/** The super admin's address (lower-cased), or null when the variable is unset. */
export function superAdminEmail(env: Pick<Env, 'SUPER_ADMIN_EMAIL'>): string | null {
  const e = (env.SUPER_ADMIN_EMAIL ?? '').trim().toLowerCase()
  return e || null
}

export async function roleOfEmail(env: Pick<Env, 'SUPER_ADMIN_EMAIL'>, db: Db, email: string): Promise<Role> {
  const e = email.trim().toLowerCase()
  if (e === superAdminEmail(env)) return 'super'
  try {
    const row = await db.prepare('SELECT 1 AS x FROM admin_grants WHERE email = ?').bind(e).first<{ x: number }>()
    return row ? 'admin' : 'user'
  } catch {
    // The roles migration is missing: everyone but the super admin is a plain user, and /me keeps working.
    console.error('auth: admin_grants unreadable (is migration 0004 applied?)')
    return 'user'
  }
}

export async function roleOfUser(env: Pick<Env, 'SUPER_ADMIN_EMAIL'>, db: Db, userId: string): Promise<Role> {
  const u = await db.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first<{ email: string }>()
  return u ? roleOfEmail(env, db, u.email) : 'user'
}

export const canCreateGroups = (role: Role) => role === 'admin' || role === 'super'
