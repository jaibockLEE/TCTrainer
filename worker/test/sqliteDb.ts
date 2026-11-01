// Test helper: the Db interface on Node's built-in node:sqlite (in-memory), with the real migration files applied.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Db, SqlValue, Stmt } from '../db'

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

/**
 * Applies every migration file, in name order, once each (tracked in `_migrations`, like wrangler's
 * runner), so calling it again on the same database is a no-op.
 */
export function applyMigrations(sqlite: DatabaseSync, dir = MIGRATIONS): string[] {
  sqlite.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)')
  const done = new Set(sqlite.prepare('SELECT name FROM _migrations').all().map((r) => String(r.name)))
  const applied: string[] = []
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue
    sqlite.exec('BEGIN')
    try {
      sqlite.exec(readFileSync(join(dir, file), 'utf8'))
      sqlite.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file)
      sqlite.exec('COMMIT')
    } catch (e) {
      sqlite.exec('ROLLBACK')
      throw e
    }
    applied.push(file)
  }
  return applied
}

export interface TestDb extends Db {
  sqlite: DatabaseSync
}

export function sqliteDb(): TestDb {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  applyMigrations(sqlite)
  const stmt = (sql: string, values: SqlValue[] = []): Stmt => ({
    bind: (...v) => stmt(sql, v),
    first: async <T>() => ((sqlite.prepare(sql).get(...(values as SQLInputValue[])) as T | undefined) ?? null),
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(values as SQLInputValue[])) as T[] }),
    run: async () => ({ changes: Number(sqlite.prepare(sql).run(...(values as SQLInputValue[])).changes) }),
  })
  return {
    sqlite,
    prepare: (sql) => stmt(sql),
    async batch(stmts) {
      sqlite.exec('BEGIN')
      try {
        const out: { changes: number }[] = []
        for (const s of stmts) out.push(await s.run())
        sqlite.exec('COMMIT')
        return out
      } catch (e) {
        sqlite.exec('ROLLBACK')
        throw e
      }
    },
  }
}
