// A tiny registry of functions to run after a successful sync push (e.g. the leaderboard's score recompute).
// Hooks must never fail a push: runAfterPush catches everything and logs one PII-free line.
import type { PageKind } from '../shared'
import type { Db } from './db'
import type { Env } from './env'

export interface AfterPushArgs {
  env: Env
  db: Db
  userId: string
  /** The page kinds whose stored pages changed in this push (each kind once). */
  kinds: PageKind[]
  /** The request time in ms (env.TEST_NOW in tests). */
  now: number
}

export type AfterPushHook = (args: AfterPushArgs) => void | Promise<void>

const hooks: AfterPushHook[] = []

/** Registers a hook; returns a function that removes it again. */
export function registerAfterPush(fn: AfterPushHook): () => void {
  hooks.push(fn)
  return () => {
    const i = hooks.indexOf(fn)
    if (i >= 0) hooks.splice(i, 1)
  }
}

/** Runs every registered hook in order. A throwing or rejecting hook is logged (without any user data) and skipped. */
export async function runAfterPush(args: AfterPushArgs): Promise<void> {
  for (const fn of [...hooks]) {
    try {
      await fn(args)
    } catch {
      console.warn('sync: after-push hook failed')
    }
  }
}

/** Tests only: removes all hooks. */
export function clearAfterPushHooks(): void {
  hooks.length = 0
}
