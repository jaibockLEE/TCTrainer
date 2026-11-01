/** A thin database interface (the part of D1 we use), so tests can run on node:sqlite. */
export type SqlValue = string | number | null

export interface Stmt {
  bind(...values: SqlValue[]): Stmt
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ changes: number }>
}

export interface Db {
  prepare(sql: string): Stmt
  /** Runs the statements in one transaction. */
  batch(stmts: Stmt[]): Promise<{ changes: number }[]>
}

const raw = new WeakMap<Stmt, D1PreparedStatement>()

function wrap(s: D1PreparedStatement): Stmt {
  const w: Stmt = {
    bind: (...v) => wrap(s.bind(...v)),
    first: <T>() => s.first<T>(),
    all: async <T>() => ({ results: (await s.all<T>()).results }),
    run: async () => ({ changes: (await s.run()).meta.changes ?? 0 }),
  }
  raw.set(w, s)
  return w
}

/** D1 implementation. */
export function d1Db(d1: D1Database): Db {
  return {
    prepare: (sql) => wrap(d1.prepare(sql)),
    batch: async (stmts) => {
      const res = await d1.batch(stmts.map((s) => raw.get(s)!))
      return res.map((r) => ({ changes: r.meta.changes ?? 0 }))
    },
  }
}

/** The database for this request, or null when accounts are not set up (no binding). */
export function getDb(env: { DB?: D1Database; TEST_DB?: Db }): Db | null {
  if (env.TEST_DB) return env.TEST_DB
  return env.DB ? d1Db(env.DB) : null
}
