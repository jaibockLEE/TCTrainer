// A tiny registry of work that runs after a successful sync push (the leaderboard recomputes scores here).
// NOTE: the sync package owns this file; if both versions meet at merge, keep the sync package's.
import type { PageKind } from '../shared'
import type { Db } from './db'
import type { Env } from './env'

export interface AfterPushArgs {
  env: Env
  db: Db
  userId: string
  /** The kinds of the pages that were just written. */
  kinds: PageKind[]
  now: number
}
export type AfterPushHook = (args: AfterPushArgs) => Promise<void> | void

const afterPush: AfterPushHook[] = []

export function registerAfterPush(fn: AfterPushHook): void {
  if (!afterPush.includes(fn)) afterPush.push(fn)
}

/** Runs every hook; one failing hook never fails the push. */
export async function runAfterPush(args: AfterPushArgs): Promise<void> {
  for (const fn of afterPush) {
    try {
      await fn(args)
    } catch {
      // Hooks are best effort and must not log user data.
    }
  }
}
